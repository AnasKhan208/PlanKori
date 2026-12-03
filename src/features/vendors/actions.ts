'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import type { z } from 'zod';
import { getPublicEnv } from '@/env';
import {
  archiveVendorServiceSchema,
  createSetVendorAvailabilitySchema,
  createUpsertVendorServiceSchema,
  setVendorServiceActiveSchema,
  type VendorValidationMessages,
} from '@/features/vendors/schemas';
import type { UserRole } from '@/lib/supabase/database.types';
import { createServerSupabase } from '@/lib/supabase/server';
import {
  actionError,
  actionSuccess,
  type ActionResult,
} from '@/lib/utils/action-result';
import { enforceUserRateLimit } from '@/lib/utils/rate-limit';
import {
  extractOwnedPublicStorageObject,
  validatePortfolioImageMetadata,
} from '@/lib/utils/storage-safety';

const VENDOR_SERVICE_RATE_LIMIT_MAX = 60;
const VENDOR_STATUS_RATE_LIMIT_MAX = 60;
const VENDOR_AVAILABILITY_RATE_LIMIT_MAX = 60;
const UPLOAD_RATE_LIMIT_MAX = 20;
const RATE_LIMIT_WINDOW_SEC = 3600;
const DEFAULT_VENDOR_FREE_MAX_IMAGES = 4;

function extractFieldErrors(
  issues: z.core.$ZodIssue[]
): Record<string, string[]> {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of issues) {
    const key = issue.path.map(String).join('.') || 'form';
    const existing = fieldErrors[key];
    if (existing) {
      existing.push(issue.message);
    } else {
      fieldErrors[key] = [issue.message];
    }
  }
  return fieldErrors;
}

async function loadVendorValidationMessages(): Promise<VendorValidationMessages> {
  const t = await getTranslations('vendors.validation');
  return {
    categoryRequired: t('categoryRequired'),
    titleMin: t('titleMin'),
    titleMax: t('titleMax'),
    descriptionMin: t('descriptionMin'),
    descriptionMax: t('descriptionMax'),
    pricingUnitInvalid: t('pricingUnitInvalid'),
    basePriceInvalid: t('basePriceInvalid'),
    basePriceDecimals: t('basePriceDecimals'),
    minOrderQtyInvalid: t('minOrderQtyInvalid'),
    maxCapacityInvalid: t('maxCapacityInvalid'),
    maxCapacityOrder: t('maxCapacityOrder'),
    inclusionsMax: t('inclusionsMax'),
    inclusionItemLength: t('inclusionItemLength'),
    imageUrlInvalid: t('imageUrlInvalid'),
    availabilityDatesMin: t('availabilityDatesMin'),
    availabilityDatesMax: t('availabilityDatesMax'),
    availabilityDateWindow: t('availabilityDateWindow'),
    availabilityStatusInvalid: t('availabilityStatusInvalid'),
    availabilityNoteMax: t('availabilityNoteMax'),
  };
}

async function getAuthenticatedActiveVendor(): Promise<
  | {
      ok: true;
      userId: string;
      role: UserRole;
      supabase: Awaited<ReturnType<typeof createServerSupabase>>;
    }
  | { ok: false; code: 'UNAUTHENTICATED' | 'FORBIDDEN' }
> {
  const supabase = await createServerSupabase();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return { ok: false, code: 'UNAUTHENTICATED' };
  }

  // Always read role & active state from public.profiles (ADR-021)
  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role, is_active, deleted_at')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || !profile.is_active || profile.deleted_at !== null) {
    return { ok: false, code: 'FORBIDDEN' };
  }

  if (profile.role !== 'vendor') {
    return { ok: false, code: 'FORBIDDEN' };
  }

  return {
    ok: true,
    userId: profile.id,
    role: profile.role,
    supabase,
  };
}

async function fetchRealPortfolioImageMetadata(
  supabase: Awaited<ReturnType<typeof createServerSupabase>>,
  userId: string,
  objectPath: string
): Promise<{ sizeBytes: number; mimeType: string } | null> {
  const { data: infoData, error: infoError } = await supabase.storage
    .from('portfolio-media')
    .info(objectPath);

  if (!infoError && infoData) {
    const infoSize =
      typeof infoData.size === 'number'
        ? infoData.size
        : typeof infoData.metadata?.size === 'number'
          ? infoData.metadata.size
          : undefined;
    const infoMime =
      typeof infoData.contentType === 'string' && infoData.contentType
        ? infoData.contentType
        : typeof infoData.metadata?.mimetype === 'string'
          ? infoData.metadata.mimetype
          : undefined;

    if (typeof infoSize === 'number' && typeof infoMime === 'string') {
      return { sizeBytes: infoSize, mimeType: infoMime };
    }
  }

  const slashIdx = objectPath.indexOf('/');
  const fileName = slashIdx >= 0 ? objectPath.slice(slashIdx + 1) : objectPath;
  const folder = userId.toLowerCase();

  const { data: listed, error: listError } = await supabase.storage
    .from('portfolio-media')
    .list(folder, { limit: 50, search: fileName });

  if (listError || !listed) {
    return null;
  }

  const exactFile = listed.find(
    (entry) => entry.id !== null && entry.name === fileName
  );
  if (
    !exactFile ||
    !exactFile.metadata ||
    typeof exactFile.metadata.size !== 'number' ||
    typeof exactFile.metadata.mimetype !== 'string'
  ) {
    return null;
  }

  return {
    sizeBytes: exactFile.metadata.size,
    mimeType: exactFile.metadata.mimetype,
  };
}

function mapVendorRpcError<T>(
  rawMessage: string,
  tErr: (key: string) => string,
  subCode?: string
): ActionResult<T> {
  if (rawMessage.includes('SERVICE_LIMIT_REACHED')) {
    return actionError(
      'SERVICE_LIMIT_REACHED',
      subCode === 'SAVED_AS_INACTIVE'
        ? tErr('serviceLimitReachedSavedInactive')
        : tErr('serviceLimitReached'),
      undefined,
      subCode
    );
  }
  if (rawMessage.includes('DATE_UNAVAILABLE')) {
    return actionError('DATE_UNAVAILABLE', tErr('dateUnavailable'));
  }
  if (rawMessage.includes('QUOTA_EXCEEDED')) {
    return actionError('QUOTA_EXCEEDED', tErr('imageLimitExceeded'));
  }
  if (rawMessage.includes('UNAUTHENTICATED')) {
    return actionError('UNAUTHENTICATED', tErr('unauthenticated'));
  }
  if (rawMessage.includes('FORBIDDEN')) {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }
  if (rawMessage.includes('NOT_FOUND')) {
    return actionError('NOT_FOUND', tErr('serviceNotFound'));
  }
  if (rawMessage.includes('VALIDATION_ERROR')) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }
  return actionError('INTERNAL_ERROR', tErr('internalError'));
}

function revalidateVendorAndPublicPaths(vendorSlug?: string | null) {
  revalidatePath('/vendor/services');
  revalidatePath('/vendor/availability');
  revalidatePath('/vendor/dashboard');
  revalidatePath('/vendors');
  if (vendorSlug) {
    revalidatePath(`/vendors/${vendorSlug}`);
  }
}

export async function upsertVendorService(
  rawInput: unknown
): Promise<ActionResult<{ serviceId: string }>> {
  const tErr = await getTranslations('vendors.errors');
  const validationMsgs = await loadVendorValidationMessages();

  const caller = await getAuthenticatedActiveVendor();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = createUpsertVendorServiceSchema(validationMsgs).safeParse(
    rawInput
  );
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const withinLimit = await enforceUserRateLimit({
    scope: 'vendor-service',
    userId: caller.userId,
    maxRequests: VENDOR_SERVICE_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });

  if (!withinLimit) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  const env = getPublicEnv();

  // Validate every portfolio image URL points strictly into caller's portfolio-media/{userId}/ folder
  const canonicalUrls: string[] = [];
  const parsedImages: Array<{ canonicalUrl: string; objectPath: string }> = [];
  const seenUrls = new Set<string>();

  for (const imgUrl of parsed.data.portfolioImages) {
    const owned = extractOwnedPublicStorageObject(imgUrl, {
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      allowedBuckets: ['portfolio-media'],
      userId: caller.userId,
    });
    if (!owned) {
      return actionError('VALIDATION_ERROR', tErr('invalidStorageUrl'), {
        portfolioImages: [tErr('invalidStorageUrl')],
      });
    }
    if (!seenUrls.has(owned.canonicalUrl)) {
      seenUrls.add(owned.canonicalUrl);
      canonicalUrls.push(owned.canonicalUrl);
      parsedImages.push({
        canonicalUrl: owned.canonicalUrl,
        objectPath: owned.objectPath,
      });
    }
  }

  try {
    const [vendorRes, categoryRes, subRes] = await Promise.all([
      caller.supabase
        .from('vendors')
        .select('id, slug, verification_status, logo_url, cover_url')
        .eq('owner_id', caller.userId)
        .is('deleted_at', null)
        .maybeSingle(),
      caller.supabase
        .from('vendor_categories')
        .select('id')
        .eq('id', parsed.data.categoryId)
        .eq('is_active', true)
        .maybeSingle(),
      caller.supabase
        .from('subscriptions')
        .select(
          'subscription_plans!subscriptions_plan_id_fkey ( max_portfolio_images )'
        )
        .eq('subscriber_id', caller.userId)
        .in('status', ['trialing', 'active', 'past_due'])
        .maybeSingle(),
    ]);

    const vendor = vendorRes.data;
    if (!vendor) {
      return actionError('NOT_FOUND', tErr('vendorProfileNotFound'));
    }

    if (vendor.verification_status === 'suspended') {
      return actionError('FORBIDDEN', tErr('suspendedCannotWrite'));
    }

    if (!categoryRes.data) {
      return actionError(
        'VALIDATION_ERROR',
        validationMsgs.categoryRequired,
        { categoryId: [validationMsgs.categoryRequired] }
      );
    }

    const rawPlan = subRes.data?.subscription_plans;
    const planObj = Array.isArray(rawPlan) ? rawPlan[0] : rawPlan;
    const maxPortfolioImages =
      planObj?.max_portfolio_images ?? DEFAULT_VENDOR_FREE_MAX_IMAGES;

    if (canonicalUrls.length > maxPortfolioImages) {
      return actionError(
        'QUOTA_EXCEEDED',
        tErr('imageLimitExceeded'),
        {
          portfolioImages: [tErr('imageLimitExceeded')],
        }
      );
    }

    let existingService: {
      id: string;
      is_active: boolean;
      portfolio_images: string[];
    } | null = null;

    if (parsed.data.serviceId) {
      const { data: existingRow } = await caller.supabase
        .from('vendor_services')
        .select('id, is_active, portfolio_images')
        .eq('id', parsed.data.serviceId)
        .eq('vendor_id', vendor.id)
        .is('deleted_at', null)
        .maybeSingle();

      if (!existingRow) {
        return actionError('NOT_FOUND', tErr('serviceNotFound'));
      }
      existingService = existingRow;
    }

    const existingUrlSet = new Set(existingService?.portfolio_images ?? []);
    const hasNewImages = parsedImages.some(
      (img) => !existingUrlSet.has(img.canonicalUrl)
    );

    if (hasNewImages) {
      const uploadAllowed = await enforceUserRateLimit({
        scope: 'upload',
        userId: caller.userId,
        maxRequests: UPLOAD_RATE_LIMIT_MAX,
        windowSeconds: RATE_LIMIT_WINDOW_SEC,
      });

      if (!uploadAllowed) {
        return actionError('RATE_LIMITED', tErr('rateLimited'));
      }
    }

    // Verify every referenced portfolio image exists in storage and meets <= 2 MB + image MIME
    for (const img of parsedImages) {
      const meta = await fetchRealPortfolioImageMetadata(
        caller.supabase,
        caller.userId,
        img.objectPath
      );
      if (!meta) {
        return actionError('VALIDATION_ERROR', tErr('uploadedImageNotFound'), {
          portfolioImages: [tErr('uploadedImageNotFound')],
        });
      }
      const checked = validatePortfolioImageMetadata(meta);
      if (!checked.valid) {
        return actionError(
          'VALIDATION_ERROR',
          checked.reason === 'FILE_TOO_LARGE'
            ? tErr('imageTooLarge')
            : tErr('invalidImageType'),
          {
            portfolioImages: [
              checked.reason === 'FILE_TOO_LARGE'
                ? tErr('imageTooLarge')
                : tErr('invalidImageType'),
            ],
          }
        );
      }
    }

    let serviceId: string;

    if (existingService) {
      const { error: updateErr } = await caller.supabase
        .from('vendor_services')
        .update({
          category_id: parsed.data.categoryId,
          title: parsed.data.title,
          description: parsed.data.description,
          pricing_unit: parsed.data.pricingUnit,
          base_price: parsed.data.basePrice,
          min_order_qty: parsed.data.minOrderQty,
          max_capacity: parsed.data.maxCapacity,
          inclusions: parsed.data.inclusions,
          portfolio_images: canonicalUrls,
        })
        .eq('id', existingService.id)
        .eq('vendor_id', vendor.id);

      if (updateErr) {
        return mapVendorRpcError(updateErr.message, tErr);
      }
      serviceId = existingService.id;
    } else {
      const { data: inserted, error: insertErr } = await caller.supabase
        .from('vendor_services')
        .insert({
          vendor_id: vendor.id,
          category_id: parsed.data.categoryId,
          title: parsed.data.title,
          description: parsed.data.description,
          pricing_unit: parsed.data.pricingUnit,
          base_price: parsed.data.basePrice,
          min_order_qty: parsed.data.minOrderQty,
          max_capacity: parsed.data.maxCapacity,
          inclusions: parsed.data.inclusions,
          portfolio_images: canonicalUrls,
        })
        .select('id')
        .single();

      if (insertErr || !inserted) {
        return mapVendorRpcError(insertErr?.message ?? '', tErr);
      }
      serviceId = inserted.id;
    }

    // Delete removed storage objects only if unreferenced by profile or other active/draft services
    if (existingService) {
      const retainedSet = new Set(canonicalUrls);
      const candidateRemoved = existingService.portfolio_images.filter(
        (oldUrl) => !retainedSet.has(oldUrl)
      );

      if (candidateRemoved.length > 0) {
        const { data: otherServices } = await caller.supabase
          .from('vendor_services')
          .select('id, portfolio_images')
          .eq('vendor_id', vendor.id)
          .is('deleted_at', null)
          .neq('id', serviceId);

        const stillReferencedUrls = new Set<string>();
        if (vendor.logo_url) stillReferencedUrls.add(vendor.logo_url);
        if (vendor.cover_url) stillReferencedUrls.add(vendor.cover_url);
        for (const other of otherServices ?? []) {
          for (const url of other.portfolio_images ?? []) {
            stillReferencedUrls.add(url);
          }
        }

        const pathsToDelete: string[] = [];
        for (const oldUrl of candidateRemoved) {
          if (stillReferencedUrls.has(oldUrl)) continue;
          const owned = extractOwnedPublicStorageObject(oldUrl, {
            supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
            allowedBuckets: ['portfolio-media'],
            userId: caller.userId,
          });
          if (owned) {
            pathsToDelete.push(owned.objectPath);
          }
        }

        if (pathsToDelete.length > 0) {
          await caller.supabase.storage
            .from('portfolio-media')
            .remove(Array.from(new Set(pathsToDelete)));
        }
      }
    }

    // Activation change via SECURITY DEFINER RPC (D1): content stays saved if cap reached
    const currentActive = existingService ? existingService.is_active : false;
    if (parsed.data.isActive !== currentActive) {
      const { error: activeErr } = await caller.supabase.rpc(
        'set_vendor_service_active',
        {
          p_service_id: serviceId,
          p_active: parsed.data.isActive,
        }
      );

      if (activeErr) {
        revalidateVendorAndPublicPaths(vendor.slug);
        return mapVendorRpcError(
          activeErr.message,
          tErr,
          activeErr.message.includes('SERVICE_LIMIT_REACHED')
            ? 'SAVED_AS_INACTIVE'
            : undefined
        );
      }
    }

    revalidateVendorAndPublicPaths(vendor.slug);
    return actionSuccess({ serviceId });
  } catch (err) {
    console.error('[vendors:upsertVendorService] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function setVendorServiceActive(
  rawInput: unknown
): Promise<ActionResult<{ serviceId: string; isActive: boolean }>> {
  const tErr = await getTranslations('vendors.errors');

  const caller = await getAuthenticatedActiveVendor();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = setVendorServiceActiveSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  const withinLimit = await enforceUserRateLimit({
    scope: 'vendor-service-status',
    userId: caller.userId,
    maxRequests: VENDOR_STATUS_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });

  if (!withinLimit) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { data, error } = await caller.supabase.rpc(
      'set_vendor_service_active',
      {
        p_service_id: parsed.data.serviceId,
        p_active: parsed.data.isActive,
      }
    );

    if (error) {
      return mapVendorRpcError(error.message, tErr);
    }

    const { data: vendor } = await caller.supabase
      .from('vendors')
      .select('slug')
      .eq('owner_id', caller.userId)
      .is('deleted_at', null)
      .maybeSingle();

    revalidateVendorAndPublicPaths(vendor?.slug);
    return actionSuccess({
      serviceId: parsed.data.serviceId,
      isActive: Boolean(data),
    });
  } catch (err) {
    console.error('[vendors:setVendorServiceActive] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function archiveVendorService(
  rawInput: unknown
): Promise<ActionResult<{ serviceId: string }>> {
  const tErr = await getTranslations('vendors.errors');

  const caller = await getAuthenticatedActiveVendor();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = archiveVendorServiceSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  const withinLimit = await enforceUserRateLimit({
    scope: 'vendor-service-status',
    userId: caller.userId,
    maxRequests: VENDOR_STATUS_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });

  if (!withinLimit) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { error } = await caller.supabase.rpc('archive_vendor_service', {
      p_service_id: parsed.data.serviceId,
    });

    if (error) {
      return mapVendorRpcError(error.message, tErr);
    }

    const { data: vendor } = await caller.supabase
      .from('vendors')
      .select('slug')
      .eq('owner_id', caller.userId)
      .is('deleted_at', null)
      .maybeSingle();

    revalidateVendorAndPublicPaths(vendor?.slug);
    return actionSuccess({ serviceId: parsed.data.serviceId });
  } catch (err) {
    console.error('[vendors:archiveVendorService] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function setVendorAvailability(
  rawInput: unknown
): Promise<ActionResult<{ updatedCount: number }>> {
  const tErr = await getTranslations('vendors.errors');
  const validationMsgs = await loadVendorValidationMessages();

  const caller = await getAuthenticatedActiveVendor();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = createSetVendorAvailabilitySchema(validationMsgs).safeParse(
    rawInput
  );
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const withinLimit = await enforceUserRateLimit({
    scope: 'vendor-availability',
    userId: caller.userId,
    maxRequests: VENDOR_AVAILABILITY_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });

  if (!withinLimit) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { data, error } = await caller.supabase.rpc(
      'set_vendor_availability',
      {
        p_dates: parsed.data.dates,
        p_status: parsed.data.status,
        p_note: parsed.data.note,
      }
    );

    if (error) {
      return mapVendorRpcError(error.message, tErr);
    }

    const { data: vendor } = await caller.supabase
      .from('vendors')
      .select('slug')
      .eq('owner_id', caller.userId)
      .is('deleted_at', null)
      .maybeSingle();

    revalidateVendorAndPublicPaths(vendor?.slug);
    return actionSuccess({
      updatedCount: typeof data === 'number' ? data : parsed.data.dates.length,
    });
  } catch (err) {
    console.error('[vendors:setVendorAvailability] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}
