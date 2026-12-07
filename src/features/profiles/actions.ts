'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import type { z } from 'zod';
import { getPublicEnv } from '@/env';
import {
  createAdminReviewVerificationSchema,
  createUpdateCompanyProfileSchema,
  createUpdateHostProfileSchema,
  createUpdateVendorProfileSchema,
  getAllowedDocumentTypesForRole,
  getPrivateDocumentSignedUrlSchema,
  submitVerificationDocumentSchema,
  type ProfileValidationMessages,
} from '@/features/profiles/schemas';
import type { DocumentType, UserRole } from '@/lib/supabase/database.types';
import { createServerSupabase } from '@/lib/supabase/server';
import { scheduleEmailDispatch } from '@/lib/email/dispatcher';
import {
  actionError,
  actionSuccess,
  type ActionResult,
} from '@/lib/utils/action-result';
import { enforceUserRateLimit } from '@/lib/utils/rate-limit';
import {
  extractOwnedPublicStorageObject,
  parseEventAttachmentPath,
  parseSafeStorageObjectPath,
  validateVerificationFileMetadata,
  type S2PublicImageBucket,
} from '@/lib/utils/storage-safety';

const DEFAULT_COMPANY_FREE_MAX_PORTFOLIO = 6;
const UPLOAD_RATE_LIMIT_MAX = 20;
const UPLOAD_RATE_LIMIT_WINDOW_SEC = 3600;
const ADMIN_SIGNED_URL_RATE_LIMIT_MAX = 150;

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

async function loadValidationMessages(): Promise<ProfileValidationMessages> {
  const t = await getTranslations('profiles.validation');
  return {
    fullNameMin: t('fullNameMin'),
    fullNameMax: t('fullNameMax'),
    phoneInvalid: t('phoneInvalid'),
    divisionRequired: t('divisionRequired'),
    districtRequired: t('districtRequired'),
    districtMismatch: t('districtMismatch'),
    companyNameMin: t('companyNameMin'),
    companyNameMax: t('companyNameMax'),
    businessNameMin: t('businessNameMin'),
    businessNameMax: t('businessNameMax'),
    slugMin: t('slugMin'),
    slugMax: t('slugMax'),
    slugFormat: t('slugFormat'),
    slugReserved: t('slugReserved'),
    categoryRequired: t('categoryRequired'),
    taglineMax: t('taglineMax'),
    descriptionMax: t('descriptionMax'),
    addressMax: t('addressMax'),
    establishedYearRange: t('establishedYearRange'),
    teamSizeRange: t('teamSizeRange'),
    serviceAreasMin: t('serviceAreasMin'),
    serviceAreasInvalid: t('serviceAreasInvalid'),
    licenseMax: t('licenseMax'),
    tinMax: t('tinMax'),
    imageUrlInvalid: t('imageUrlInvalid'),
    rejectReasonRequired: t('rejectReasonRequired'),
    rejectReasonMax: t('rejectReasonMax'),
  };
}

async function getAuthenticatedActiveCaller(): Promise<
  | {
      ok: true;
      userId: string;
      role: UserRole;
      avatarUrl: string | null;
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

  // Always read role from public.profiles — never from user_metadata (ADR-021)
  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role, avatar_url, is_active, deleted_at')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || !profile.is_active || profile.deleted_at !== null) {
    return { ok: false, code: 'FORBIDDEN' };
  }

  return {
    ok: true,
    userId: profile.id,
    role: profile.role,
    avatarUrl: profile.avatar_url,
    supabase,
  };
}

async function deleteObsoletePublicObjects(
  supabase: Awaited<ReturnType<typeof createServerSupabase>>,
  options: {
    supabaseUrl: string;
    userId: string;
    allowedBuckets: readonly S2PublicImageBucket[];
    previousUrls: (string | null | undefined)[];
    retainedUrls: (string | null | undefined)[];
  }
): Promise<void> {
  const retainedCanonical = new Set<string>();
  for (const url of options.retainedUrls) {
    if (!url) continue;
    const parsed = extractOwnedPublicStorageObject(url, {
      supabaseUrl: options.supabaseUrl,
      allowedBuckets: options.allowedBuckets,
      userId: options.userId,
    });
    if (parsed) {
      retainedCanonical.add(`${parsed.bucket}:${parsed.objectPath}`);
    }
  }

  const removalsByBucket: Record<S2PublicImageBucket, string[]> = {
    avatars: [],
    'portfolio-media': [],
  };

  for (const oldUrl of options.previousUrls) {
    if (!oldUrl) continue;
    const parsed = extractOwnedPublicStorageObject(oldUrl, {
      supabaseUrl: options.supabaseUrl,
      allowedBuckets: options.allowedBuckets,
      userId: options.userId,
    });
    if (
      parsed &&
      !retainedCanonical.has(`${parsed.bucket}:${parsed.objectPath}`)
    ) {
      removalsByBucket[parsed.bucket].push(parsed.objectPath);
    }
  }

  for (const bucket of options.allowedBuckets) {
    const paths = Array.from(new Set(removalsByBucket[bucket]));
    if (paths.length > 0) {
      await supabase.storage.from(bucket).remove(paths);
    }
  }
}

export async function updateHostProfile(
  rawInput: unknown
): Promise<ActionResult<{ profileId: string }>> {
  const tErr = await getTranslations('profiles.errors');
  const validationMsgs = await loadValidationMessages();

  const caller = await getAuthenticatedActiveCaller();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  if (caller.role !== 'host') {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }

  const parsed = createUpdateHostProfileSchema(validationMsgs).safeParse(
    rawInput
  );
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const env = getPublicEnv();
  let canonicalAvatarUrl: string | null = null;
  if (parsed.data.avatarUrl) {
    const ownedAvatar = extractOwnedPublicStorageObject(parsed.data.avatarUrl, {
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      allowedBuckets: ['avatars'],
      userId: caller.userId,
    });
    if (!ownedAvatar) {
      return actionError('VALIDATION_ERROR', tErr('invalidStorageUrl'), {
        avatarUrl: [tErr('invalidStorageUrl')],
      });
    }
    canonicalAvatarUrl = ownedAvatar.canonicalUrl;
  }

  try {
    const { error: updateError } = await caller.supabase
      .from('profiles')
      .update({
        full_name: parsed.data.fullName,
        phone: parsed.data.phone,
        division: parsed.data.division,
        district: parsed.data.district,
        avatar_url: canonicalAvatarUrl,
      })
      .eq('id', caller.userId);

    if (updateError) {
      return actionError('INTERNAL_ERROR', tErr('internalError'));
    }

    await deleteObsoletePublicObjects(caller.supabase, {
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      userId: caller.userId,
      allowedBuckets: ['avatars'],
      previousUrls: [caller.avatarUrl],
      retainedUrls: [canonicalAvatarUrl],
    });

    revalidatePath('/settings/profile');
    revalidatePath('/host/dashboard');
    revalidatePath('/', 'layout');

    return actionSuccess({ profileId: caller.userId });
  } catch (err) {
    console.error('[profiles:updateHostProfile] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function updateCompanyProfile(
  rawInput: unknown
): Promise<ActionResult<{ companyId: string }>> {
  const tErr = await getTranslations('profiles.errors');
  const validationMsgs = await loadValidationMessages();

  const caller = await getAuthenticatedActiveCaller();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  if (caller.role !== 'company') {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }

  const parsed = createUpdateCompanyProfileSchema(validationMsgs).safeParse(
    rawInput
  );
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const env = getPublicEnv();

  // Decision D7: verify logoUrl, coverUrl, and every portfolioImages item belong to caller in allowed buckets
  let canonicalLogoUrl: string | null = null;
  if (parsed.data.logoUrl) {
    const ownedLogo = extractOwnedPublicStorageObject(parsed.data.logoUrl, {
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      allowedBuckets: ['avatars', 'portfolio-media'],
      userId: caller.userId,
    });
    if (!ownedLogo) {
      return actionError('VALIDATION_ERROR', tErr('invalidStorageUrl'), {
        logoUrl: [tErr('invalidStorageUrl')],
      });
    }
    canonicalLogoUrl = ownedLogo.canonicalUrl;
  }

  let canonicalCoverUrl: string | null = null;
  if (parsed.data.coverUrl) {
    const ownedCover = extractOwnedPublicStorageObject(parsed.data.coverUrl, {
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      allowedBuckets: ['portfolio-media'],
      userId: caller.userId,
    });
    if (!ownedCover) {
      return actionError('VALIDATION_ERROR', tErr('invalidStorageUrl'), {
        coverUrl: [tErr('invalidStorageUrl')],
      });
    }
    canonicalCoverUrl = ownedCover.canonicalUrl;
  }

  const canonicalPortfolioImages: string[] = [];
  for (const imgUrl of parsed.data.portfolioImages) {
    const ownedImg = extractOwnedPublicStorageObject(imgUrl, {
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      allowedBuckets: ['portfolio-media'],
      userId: caller.userId,
    });
    if (!ownedImg) {
      return actionError('VALIDATION_ERROR', tErr('invalidStorageUrl'), {
        portfolioImages: [tErr('invalidStorageUrl')],
      });
    }
    canonicalPortfolioImages.push(ownedImg.canonicalUrl);
  }

  try {
    const [companyRes, subRes] = await Promise.all([
      caller.supabase
        .from('companies')
        .select('id, slug, logo_url, cover_url, portfolio_images')
        .eq('owner_id', caller.userId)
        .is('deleted_at', null)
        .maybeSingle(),
      caller.supabase
        .from('subscriptions')
        .select('subscription_plans!subscriptions_plan_id_fkey ( max_portfolio_images )')
        .eq('subscriber_id', caller.userId)
        .in('status', ['trialing', 'active', 'past_due'])
        .maybeSingle(),
    ]);

    const existingCompany = companyRes.data;
    if (!existingCompany) {
      return actionError('NOT_FOUND', tErr('profileNotFound'));
    }

    const rawPlan = subRes.data?.subscription_plans;
    const planObj = Array.isArray(rawPlan) ? rawPlan[0] : rawPlan;
    const maxPortfolioImages =
      planObj?.max_portfolio_images ?? DEFAULT_COMPANY_FREE_MAX_PORTFOLIO;

    if (canonicalPortfolioImages.length > maxPortfolioImages) {
      return actionError(
        'QUOTA_EXCEEDED',
        tErr('portfolioQuotaExceeded', { max: maxPortfolioImages }),
        {
          portfolioImages: [
            tErr('portfolioQuotaExceeded', { max: maxPortfolioImages }),
          ],
        }
      );
    }

    const { error: updateError } = await caller.supabase
      .from('companies')
      .update({
        company_name: parsed.data.companyName,
        slug: parsed.data.slug,
        tagline: parsed.data.tagline,
        description: parsed.data.description,
        established_year: parsed.data.establishedYear,
        team_size: parsed.data.teamSize,
        division: parsed.data.division,
        district: parsed.data.district,
        address: parsed.data.address,
        service_areas: parsed.data.serviceAreas,
        trade_license_no: parsed.data.tradeLicenseNo,
        tin_no: parsed.data.tinNo,
        logo_url: canonicalLogoUrl,
        cover_url: canonicalCoverUrl,
        portfolio_images: canonicalPortfolioImages,
      })
      .eq('id', existingCompany.id)
      .eq('owner_id', caller.userId);

    if (updateError) {
      if (updateError.code === '23505') {
        return actionError('VALIDATION_ERROR', tErr('slugTaken'), {
          slug: [tErr('slugTaken')],
        });
      }
      return actionError('INTERNAL_ERROR', tErr('internalError'));
    }

    await deleteObsoletePublicObjects(caller.supabase, {
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      userId: caller.userId,
      allowedBuckets: ['avatars', 'portfolio-media'],
      previousUrls: [
        existingCompany.logo_url,
        existingCompany.cover_url,
        ...existingCompany.portfolio_images,
      ],
      retainedUrls: [
        canonicalLogoUrl,
        canonicalCoverUrl,
        ...canonicalPortfolioImages,
      ],
    });

    revalidatePath('/company/profile');
    revalidatePath('/company/dashboard');
    revalidatePath('/companies');
    revalidatePath(`/companies/${existingCompany.slug}`);
    revalidatePath(`/companies/${parsed.data.slug}`);

    return actionSuccess({ companyId: existingCompany.id });
  } catch (err) {
    console.error('[profiles:updateCompanyProfile] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function updateVendorProfile(
  rawInput: unknown
): Promise<ActionResult<{ vendorId: string }>> {
  const tErr = await getTranslations('profiles.errors');
  const validationMsgs = await loadValidationMessages();

  const caller = await getAuthenticatedActiveCaller();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  if (caller.role !== 'vendor') {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }

  const parsed = createUpdateVendorProfileSchema(validationMsgs).safeParse(
    rawInput
  );
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const env = getPublicEnv();

  let canonicalLogoUrl: string | null = null;
  if (parsed.data.logoUrl) {
    const ownedLogo = extractOwnedPublicStorageObject(parsed.data.logoUrl, {
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      allowedBuckets: ['avatars', 'portfolio-media'],
      userId: caller.userId,
    });
    if (!ownedLogo) {
      return actionError('VALIDATION_ERROR', tErr('invalidStorageUrl'), {
        logoUrl: [tErr('invalidStorageUrl')],
      });
    }
    canonicalLogoUrl = ownedLogo.canonicalUrl;
  }

  let canonicalCoverUrl: string | null = null;
  if (parsed.data.coverUrl) {
    const ownedCover = extractOwnedPublicStorageObject(parsed.data.coverUrl, {
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      allowedBuckets: ['portfolio-media'],
      userId: caller.userId,
    });
    if (!ownedCover) {
      return actionError('VALIDATION_ERROR', tErr('invalidStorageUrl'), {
        coverUrl: [tErr('invalidStorageUrl')],
      });
    }
    canonicalCoverUrl = ownedCover.canonicalUrl;
  }

  try {
    const [vendorRes, categoryRes] = await Promise.all([
      caller.supabase
        .from('vendors')
        .select('id, slug, logo_url, cover_url')
        .eq('owner_id', caller.userId)
        .is('deleted_at', null)
        .maybeSingle(),
      caller.supabase
        .from('vendor_categories')
        .select('id')
        .eq('id', parsed.data.primaryCategoryId)
        .eq('is_active', true)
        .maybeSingle(),
    ]);

    const existingVendor = vendorRes.data;
    if (!existingVendor) {
      return actionError('NOT_FOUND', tErr('profileNotFound'));
    }

    if (!categoryRes.data) {
      return actionError(
        'VALIDATION_ERROR',
        validationMsgs.categoryRequired,
        { primaryCategoryId: [validationMsgs.categoryRequired] }
      );
    }

    const { error: updateError } = await caller.supabase
      .from('vendors')
      .update({
        business_name: parsed.data.businessName,
        slug: parsed.data.slug,
        primary_category_id: parsed.data.primaryCategoryId,
        tagline: parsed.data.tagline,
        description: parsed.data.description,
        division: parsed.data.division,
        district: parsed.data.district,
        address: parsed.data.address,
        service_areas: parsed.data.serviceAreas,
        nid_or_trade_license_no: parsed.data.nidOrTradeLicenseNo,
        tin_no: parsed.data.tinNo,
        logo_url: canonicalLogoUrl,
        cover_url: canonicalCoverUrl,
      })
      .eq('id', existingVendor.id)
      .eq('owner_id', caller.userId);

    if (updateError) {
      if (updateError.code === '23505') {
        return actionError('VALIDATION_ERROR', tErr('slugTaken'), {
          slug: [tErr('slugTaken')],
        });
      }
      return actionError('INTERNAL_ERROR', tErr('internalError'));
    }

    await deleteObsoletePublicObjects(caller.supabase, {
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      userId: caller.userId,
      allowedBuckets: ['avatars', 'portfolio-media'],
      previousUrls: [existingVendor.logo_url, existingVendor.cover_url],
      retainedUrls: [canonicalLogoUrl, canonicalCoverUrl],
    });

    revalidatePath('/vendor/profile');
    revalidatePath('/vendor/dashboard');

    return actionSuccess({ vendorId: existingVendor.id });
  } catch (err) {
    console.error('[profiles:updateVendorProfile] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

async function fetchRealVerificationObjectMetadata(
  supabase: Awaited<ReturnType<typeof createServerSupabase>>,
  userId: string,
  fileName: string,
  normalizedPath: string
): Promise<{ sizeBytes: number; mimeType: string } | null> {
  // Primary: Storage V2 info endpoint
  const { data: infoData, error: infoError } = await supabase.storage
    .from('verification-docs')
    .info(normalizedPath);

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

  // Fallback: Storage list() inside caller's own {userId}/ folder under RLS
  const { data: listed, error: listError } = await supabase.storage
    .from('verification-docs')
    .list(userId, {
      limit: 25,
      search: fileName,
    });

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

/**
 * Records an uploaded KYC document after verifying folder ownership AND reading
 * real size & MIME type directly from Supabase Storage metadata (Decisions D2 & D7).
 * Does NOT transition parent verification_status (handled by `submitVerificationForReview`).
 */
export async function submitVerificationDocument(
  rawInput: unknown
): Promise<ActionResult<{ documentId: string; status: 'pending' }>> {
  const tErr = await getTranslations('profiles.errors');

  const caller = await getAuthenticatedActiveCaller();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  if (caller.role !== 'company' && caller.role !== 'vendor') {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }

  const parsed = submitVerificationDocumentSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const allowedTypes = getAllowedDocumentTypesForRole(caller.role);
  if (!allowedTypes.includes(parsed.data.docType as DocumentType)) {
    return actionError('VALIDATION_ERROR', tErr('invalidDocType'));
  }

  const parsedPath = parseSafeStorageObjectPath(parsed.data.filePath);
  if (!parsedPath || parsedPath.ownerId !== caller.userId.toLowerCase()) {
    return actionError('FORBIDDEN', tErr('invalidStoragePath'));
  }

  const withinLimit = await enforceUserRateLimit({
    scope: 'upload',
    userId: caller.userId,
    maxRequests: UPLOAD_RATE_LIMIT_MAX,
    windowSeconds: UPLOAD_RATE_LIMIT_WINDOW_SEC,
  });

  if (!withinLimit) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    let companyId: string | null = null;
    let vendorId: string | null = null;
    let currentStatus: string;

    if (caller.role === 'company') {
      const { data: comp } = await caller.supabase
        .from('companies')
        .select('id, verification_status')
        .eq('owner_id', caller.userId)
        .is('deleted_at', null)
        .maybeSingle();

      if (!comp) {
        return actionError('NOT_FOUND', tErr('profileNotFound'));
      }
      companyId = comp.id;
      currentStatus = comp.verification_status;
    } else {
      const { data: vend } = await caller.supabase
        .from('vendors')
        .select('id, verification_status')
        .eq('owner_id', caller.userId)
        .is('deleted_at', null)
        .maybeSingle();

      if (!vend) {
        return actionError('NOT_FOUND', tErr('profileNotFound'));
      }
      vendorId = vend.id;
      currentStatus = vend.verification_status;
    }

    if (currentStatus !== 'unsubmitted' && currentStatus !== 'rejected') {
      return actionError(
        'INVALID_STATE_TRANSITION',
        tErr('cannotUploadInCurrentState')
      );
    }

    // Decision D7: read real size and MIME type from storage metadata — never trust client values
    const storageMeta = await fetchRealVerificationObjectMetadata(
      caller.supabase,
      caller.userId,
      parsedPath.fileName,
      parsedPath.normalizedPath
    );

    if (!storageMeta) {
      return actionError('NOT_FOUND', tErr('uploadedObjectNotFound'));
    }

    const checkedMeta = validateVerificationFileMetadata(storageMeta);
    if (!checkedMeta.valid || !checkedMeta.sizeBytes || !checkedMeta.mimeType) {
      if (checkedMeta.reason === 'FILE_TOO_LARGE') {
        return actionError('VALIDATION_ERROR', tErr('kycFileTooLarge'));
      }
      return actionError('VALIDATION_ERROR', tErr('kycInvalidMimeType'));
    }

    const { data: insertedDoc, error: insertError } = await caller.supabase
      .from('verification_documents')
      .insert({
        owner_id: caller.userId,
        company_id: companyId,
        vendor_id: vendorId,
        doc_type: parsed.data.docType,
        file_path: parsedPath.normalizedPath,
        file_name: parsed.data.fileName,
        mime_type: checkedMeta.mimeType,
        file_size_bytes: checkedMeta.sizeBytes,
        status: 'pending',
      })
      .select('id')
      .single();

    if (insertError || !insertedDoc) {
      return actionError('INTERNAL_ERROR', tErr('internalError'));
    }

    revalidatePath(
      caller.role === 'company'
        ? '/company/verification'
        : '/vendor/verification'
    );

    return actionSuccess({ documentId: insertedDoc.id, status: 'pending' });
  } catch (err) {
    console.error('[profiles:submitVerificationDocument] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

/**
 * Transitions caller's company or vendor `verification_status` from
 * `unsubmitted` / `rejected` to `pending` via `submit_verification_for_review()` RPC (Decision D2).
 */
export async function submitVerificationForReview(): Promise<
  ActionResult<{ status: 'pending' }>
> {
  const tErr = await getTranslations('profiles.errors');

  const caller = await getAuthenticatedActiveCaller();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  if (caller.role !== 'company' && caller.role !== 'vendor') {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }

  try {
    const { error } = await caller.supabase.rpc(
      'submit_verification_for_review'
    );

    if (error) {
      const msg = error.message || '';
      if (msg.includes('VALIDATION_ERROR')) {
        return actionError('VALIDATION_ERROR', tErr('missingRequiredDocs'));
      }
      if (msg.includes('INVALID_STATE_TRANSITION')) {
        return actionError(
          'INVALID_STATE_TRANSITION',
          tErr('invalidVerificationTransition')
        );
      }
      if (msg.includes('NOT_FOUND')) {
        return actionError('NOT_FOUND', tErr('profileNotFound'));
      }
      if (msg.includes('FORBIDDEN')) {
        return actionError('FORBIDDEN', tErr('forbidden'));
      }
      return actionError('INTERNAL_ERROR', tErr('internalError'));
    }

    revalidatePath('/company/verification');
    revalidatePath('/company/dashboard');
    revalidatePath('/vendor/verification');
    revalidatePath('/vendor/dashboard');
    revalidatePath('/admin/verifications');
    revalidatePath('/admin/dashboard');

    return actionSuccess({ status: 'pending' });
  } catch (err) {
    console.error('[profiles:submitVerificationForReview] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

/**
 * Generates a 60-second signed URL for `verification-docs` or `event-attachments`
 * strictly for the owning user or an active `admin` (S2 D7 / S3 D7).
 * Never logs the URL or file path.
 */
export async function getPrivateDocumentSignedUrl(
  rawInput: unknown
): Promise<ActionResult<{ signedUrl: string }>> {
  const tErr = await getTranslations('profiles.errors');

  const caller = await getAuthenticatedActiveCaller();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = getPrivateDocumentSignedUrlSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  const isAdminCaller = caller.role === 'admin';
  let normalizedPath = '';
  let eventIdFromPath: string | null = null;

  if (parsed.data.bucket === 'verification-docs') {
    const parsedPath = parseSafeStorageObjectPath(parsed.data.filePath);
    if (!parsedPath) {
      return actionError('FORBIDDEN', tErr('invalidStoragePath'));
    }
    if (!isAdminCaller && parsedPath.ownerId !== caller.userId.toLowerCase()) {
      return actionError('FORBIDDEN', tErr('forbidden'));
    }
    normalizedPath = parsedPath.normalizedPath;
  } else {
    const parsedEventPath = parseEventAttachmentPath(parsed.data.filePath);
    if (!parsedEventPath) {
      return actionError('FORBIDDEN', tErr('invalidStoragePath'));
    }
    if (
      !isAdminCaller &&
      parsedEventPath.hostId !== caller.userId.toLowerCase()
    ) {
      return actionError('FORBIDDEN', tErr('forbidden'));
    }
    normalizedPath = parsedEventPath.normalizedPath;
    eventIdFromPath = parsedEventPath.eventId;
  }

  const withinLimit = await enforceUserRateLimit({
    scope: isAdminCaller ? 'upload:admin' : 'upload',
    userId: caller.userId,
    maxRequests: isAdminCaller
      ? ADMIN_SIGNED_URL_RATE_LIMIT_MAX
      : UPLOAD_RATE_LIMIT_MAX,
    windowSeconds: UPLOAD_RATE_LIMIT_WINDOW_SEC,
  });

  if (!withinLimit) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    if (!isAdminCaller) {
      if (parsed.data.bucket === 'verification-docs') {
        const { data: docRow } = await caller.supabase
          .from('verification_documents')
          .select('id')
          .eq('owner_id', caller.userId)
          .eq('file_path', normalizedPath)
          .maybeSingle();

        if (!docRow) {
          return actionError('NOT_FOUND', tErr('documentNotFound'));
        }
      } else if (eventIdFromPath) {
        const { data: attRow } = await caller.supabase
          .from('event_attachments')
          .select('id')
          .eq('event_id', eventIdFromPath)
          .eq('uploaded_by', caller.userId)
          .eq('file_path', normalizedPath)
          .maybeSingle();

        if (!attRow) {
          return actionError('NOT_FOUND', tErr('documentNotFound'));
        }
      }
    }

    const { data, error } = await caller.supabase.storage
      .from(parsed.data.bucket)
      .createSignedUrl(normalizedPath, 60);

    if (error || !data?.signedUrl) {
      return actionError('NOT_FOUND', tErr('documentNotFound'));
    }

    return actionSuccess({ signedUrl: data.signedUrl });
  } catch (err) {
    console.error('[profiles:getPrivateDocumentSignedUrl] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

/**
 * Admin KYC review Server Action calling `admin_review_verification` RPC
 * via the normal authenticated server client — never service_role (Decision D3).
 */
export async function adminReviewVerification(
  rawInput: unknown
): Promise<ActionResult<{ status: 'verified' | 'rejected' }>> {
  const tErr = await getTranslations('profiles.errors');
  const validationMsgs = await loadValidationMessages();

  const caller = await getAuthenticatedActiveCaller();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  if (caller.role !== 'admin') {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }

  const parsed = createAdminReviewVerificationSchema(validationMsgs).safeParse(
    rawInput
  );
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  try {
    const { error } = await caller.supabase.rpc('admin_review_verification', {
      p_target_type: parsed.data.entityType,
      p_target_id: parsed.data.entityId,
      p_decision: parsed.data.decision,
      p_reason: parsed.data.reason,
    });

    if (error) {
      const msg = error.message || '';
      if (msg.includes('FORBIDDEN')) {
        return actionError('FORBIDDEN', tErr('forbidden'));
      }
      if (msg.includes('NOT_FOUND')) {
        return actionError('NOT_FOUND', tErr('profileNotFound'));
      }
      if (msg.includes('INVALID_STATE_TRANSITION')) {
        return actionError(
          'INVALID_STATE_TRANSITION',
          tErr('invalidVerificationTransition')
        );
      }
      if (msg.includes('VALIDATION_ERROR')) {
        return actionError(
          'VALIDATION_ERROR',
          validationMsgs.rejectReasonRequired,
          { reason: [validationMsgs.rejectReasonRequired] }
        );
      }
      return actionError('INTERNAL_ERROR', tErr('internalError'));
    }

    revalidatePath('/admin/verifications');
    revalidatePath('/admin/dashboard');
    revalidatePath('/companies');
    revalidatePath('/company/dashboard');
    revalidatePath('/company/verification');
    revalidatePath('/vendor/dashboard');
    revalidatePath('/vendor/verification');
    scheduleEmailDispatch();

    return actionSuccess({ status: parsed.data.decision });
  } catch (err) {
    console.error('[profiles:adminReviewVerification] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}
