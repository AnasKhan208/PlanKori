'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import type { z } from 'zod';
import {
  acceptQuotationSchema,
  createCancelRfqSchema,
  createCounterQuotationSchema,
  createDeclineRfqSchema,
  createReviseQuotationSchema,
  createSendRfqSchema,
  createSubmitQuotationSchema,
  createWithdrawQuotationSchema,
  type RfqValidationMessages,
} from '@/features/rfq/schemas';
import {
  searchPublicVendors,
  type PublicVendorAvailabilityItem,
  type PublicVendorDirectoryResult,
  type VendorServiceItem,
} from '@/features/vendors/queries';
import type { RawVendorDirectorySearchParams } from '@/features/vendors/schemas';
import type {
  Json,
  QuotationStatus,
  RfqStatus,
  UserRole,
} from '@/lib/supabase/database.types';
import { createServerSupabase } from '@/lib/supabase/server';
import {
  actionError,
  actionSuccess,
  type ActionResult,
} from '@/lib/utils/action-result';
import {
  AVAILABILITY_MAX_WINDOW_DAYS,
  getDhakaDateWindow,
} from '@/lib/utils/date';
import { enforceUserRateLimit } from '@/lib/utils/rate-limit';

const SEND_RFQ_RATE_LIMIT_MAX = 20;
const SUBMIT_QUOTATION_RATE_LIMIT_MAX = 20;
const NEGOTIATE_RATE_LIMIT_MAX = 30;
const MANAGE_RFQ_RATE_LIMIT_MAX = 30;
const ACCEPT_QUOTATION_RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_SEC = 3600;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

async function loadRfqValidationMessages(): Promise<RfqValidationMessages> {
  const t = await getTranslations('rfq.validation');
  return {
    eventRequired: t('eventRequired'),
    vendorRequired: t('vendorRequired'),
    categoryRequired: t('categoryRequired'),
    titleMin: t('titleMin'),
    titleMax: t('titleMax'),
    requirementsMin: t('requirementsMin'),
    requirementsMax: t('requirementsMax'),
    serviceDateInvalid: t('serviceDateInvalid'),
    guestCountInvalid: t('guestCountInvalid'),
    targetBudgetInvalid: t('targetBudgetInvalid'),
    targetBudgetDecimals: t('targetBudgetDecimals'),
    deliveryLocationMin: t('deliveryLocationMin'),
    deliveryLocationMax: t('deliveryLocationMax'),
    responseDeadlineInvalid: t('responseDeadlineInvalid'),
    responseDeadlineBounds: t('responseDeadlineBounds'),
    noteMax300: t('noteMax300'),
    noteMax1000: t('noteMax1000'),
    quotedAmountInvalid: t('quotedAmountInvalid'),
    quotedAmountDecimals: t('quotedAmountDecimals'),
    quotedAmountMismatch: t('quotedAmountMismatch'),
    lineItemsMin: t('lineItemsMin'),
    lineItemsMax: t('lineItemsMax'),
    lineItemsSizeExceeded: t('lineItemsSizeExceeded'),
    lineItemTitleMin: t('lineItemTitleMin'),
    lineItemTitleMax: t('lineItemTitleMax'),
    lineItemDescMax: t('lineItemDescMax'),
    lineItemQtyInvalid: t('lineItemQtyInvalid'),
    lineItemUnitPriceInvalid: t('lineItemUnitPriceInvalid'),
    lineItemUnitPriceDecimals: t('lineItemUnitPriceDecimals'),
    inclusionsMax: t('inclusionsMax'),
    exclusionsMax: t('exclusionsMax'),
    termsMax: t('termsMax'),
    validUntilInvalid: t('validUntilInvalid'),
    validUntilBounds: t('validUntilBounds'),
    counterAmountInvalid: t('counterAmountInvalid'),
    counterAmountDecimals: t('counterAmountDecimals'),
  };
}

async function getAuthenticatedActiveRoleCaller(expectedRole: 'company' | 'vendor'): Promise<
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

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role, is_active, deleted_at')
    .eq('id', user.id)
    .maybeSingle();

  if (
    !profile ||
    !profile.is_active ||
    profile.deleted_at !== null ||
    profile.role !== expectedRole
  ) {
    return { ok: false, code: 'FORBIDDEN' };
  }

  return {
    ok: true,
    userId: profile.id,
    role: profile.role,
    supabase,
  };
}

function mapRfqRpcError<T>(
  errorMessage: string,
  tErr: Awaited<ReturnType<typeof getTranslations<'rfq.errors'>>>
): ActionResult<T> {
  if (errorMessage.includes('SUBSCRIPTION_REQUIRED')) {
    return actionError('SUBSCRIPTION_REQUIRED', tErr('subscriptionRequired'));
  }
  if (errorMessage.includes('VENDOR_NOT_ACCEPTING_RFQS')) {
    return actionError(
      'VENDOR_NOT_ACCEPTING_RFQS',
      tErr('vendorNotAcceptingRfqs')
    );
  }
  if (errorMessage.includes('VERIFICATION_REQUIRED')) {
    return actionError('VERIFICATION_REQUIRED', tErr('verificationRequired'));
  }
  if (errorMessage.includes('QUOTA_EXCEEDED')) {
    return actionError('QUOTA_EXCEEDED', tErr('quotaExceeded'));
  }
  if (errorMessage.includes('DATE_UNAVAILABLE')) {
    return actionError('DATE_UNAVAILABLE', tErr('dateUnavailable'));
  }
  if (errorMessage.includes('DUPLICATE_RFQ')) {
    return actionError('DUPLICATE_RFQ', tErr('duplicateRfq'));
  }
  if (errorMessage.includes('UNAUTHENTICATED')) {
    return actionError('UNAUTHENTICATED', tErr('unauthenticated'));
  }
  if (errorMessage.includes('NOT_FOUND')) {
    return actionError('NOT_FOUND', tErr('notFound'));
  }
  if (errorMessage.includes('FORBIDDEN')) {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }
  if (errorMessage.includes('INVALID_STATE_TRANSITION')) {
    const lower = errorMessage.toLowerCase();
    if (lower.includes('rfq expired')) {
      return actionError('INVALID_STATE_TRANSITION', tErr('rfqExpired'));
    }
    if (lower.includes('validity has expired')) {
      return actionError('INVALID_STATE_TRANSITION', tErr('quotationExpired'));
    }
    if (lower.includes('maximum of 5')) {
      return actionError('INVALID_STATE_TRANSITION', tErr('roundLimitReached'));
    }
    return actionError(
      'INVALID_STATE_TRANSITION',
      tErr('invalidStateTransition')
    );
  }
  if (errorMessage.includes('VALIDATION_ERROR')) {
    const lower = errorMessage.toLowerCase();
    if (lower.includes('response deadline')) {
      return actionError('VALIDATION_ERROR', tErr('responseDeadlineBounds'));
    }
    if (lower.includes('service date')) {
      return actionError('VALIDATION_ERROR', tErr('serviceDateBounds'));
    }
    if (lower.includes('must equal line items total')) {
      return actionError('VALIDATION_ERROR', tErr('quotedAmountMismatch'));
    }
    if (lower.includes('30 active rfqs')) {
      return actionError('VALIDATION_ERROR', tErr('eventRfqCapReached'));
    }
    if (lower.includes('valid_until')) {
      return actionError('VALIDATION_ERROR', tErr('validUntilBounds'));
    }
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }
  return actionError('INTERNAL_ERROR', tErr('internalError'));
}

function revalidateS7Paths(params?: { eventId?: string; rfqId?: string }): void {
  revalidatePath('/company/dashboard');
  revalidatePath('/company/events');
  revalidatePath('/company/events/[id]', 'page');
  revalidatePath('/company/rfqs');
  revalidatePath('/company/rfqs/[id]', 'page');
  revalidatePath('/vendor/dashboard');
  revalidatePath('/vendor/rfqs');
  revalidatePath('/vendor/rfqs/[id]', 'page');
  if (params?.eventId) {
    revalidatePath(`/company/events/${params.eventId}`);
  }
  if (params?.rfqId) {
    revalidatePath(`/company/rfqs/${params.rfqId}`);
    revalidatePath(`/vendor/rfqs/${params.rfqId}`);
  }
}

export async function sendRfq(
  rawInput: unknown
): Promise<ActionResult<{ rfqId: string }>> {
  const [tErr, msgs] = await Promise.all([
    getTranslations('rfq.errors'),
    loadRfqValidationMessages(),
  ]);

  const caller = await getAuthenticatedActiveRoleCaller('company');
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = createSendRfqSchema(msgs).safeParse(rawInput);
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const allowed = await enforceUserRateLimit({
    scope: 'rfq',
    userId: caller.userId,
    maxRequests: SEND_RFQ_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { data, error } = await caller.supabase.rpc('send_rfq', {
      p_event_id: parsed.data.eventId,
      p_vendor_id: parsed.data.vendorId,
      p_vendor_service_id: parsed.data.vendorServiceId,
      p_category_id: parsed.data.categoryId,
      p_title: parsed.data.title,
      p_requirements: parsed.data.requirementsDescription,
      p_service_date: parsed.data.serviceDate,
      p_guest_or_unit_count: parsed.data.guestOrUnitCount,
      p_target_budget: parsed.data.targetBudget,
      p_delivery_location: parsed.data.deliveryLocation,
      p_response_deadline: parsed.data.responseDeadline,
    });

    if (error || !data) {
      return mapRfqRpcError(error?.message ?? '', tErr);
    }

    revalidateS7Paths({ eventId: parsed.data.eventId, rfqId: data });
    return actionSuccess({ rfqId: data });
  } catch (err) {
    console.error('[rfq:sendRfq] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function cancelRfq(
  rawInput: unknown
): Promise<ActionResult<{ rfqId: string; status: RfqStatus }>> {
  const [tErr, msgs] = await Promise.all([
    getTranslations('rfq.errors'),
    loadRfqValidationMessages(),
  ]);

  const caller = await getAuthenticatedActiveRoleCaller('company');
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = createCancelRfqSchema(msgs).safeParse(rawInput);
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const allowed = await enforceUserRateLimit({
    scope: 'rfq-manage',
    userId: caller.userId,
    maxRequests: MANAGE_RFQ_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { data, error } = await caller.supabase.rpc('cancel_rfq', {
      p_rfq_id: parsed.data.rfqId,
      p_note: parsed.data.note,
    });

    if (error || !data) {
      return mapRfqRpcError(error?.message ?? '', tErr);
    }

    revalidateS7Paths({ rfqId: parsed.data.rfqId });
    return actionSuccess({ rfqId: parsed.data.rfqId, status: data });
  } catch (err) {
    console.error('[rfq:cancelRfq] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function declineRfq(
  rawInput: unknown
): Promise<ActionResult<{ rfqId: string; status: RfqStatus }>> {
  const [tErr, msgs] = await Promise.all([
    getTranslations('rfq.errors'),
    loadRfqValidationMessages(),
  ]);

  const caller = await getAuthenticatedActiveRoleCaller('vendor');
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = createDeclineRfqSchema(msgs).safeParse(rawInput);
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const allowed = await enforceUserRateLimit({
    scope: 'rfq-manage',
    userId: caller.userId,
    maxRequests: MANAGE_RFQ_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { data, error } = await caller.supabase.rpc('decline_rfq', {
      p_rfq_id: parsed.data.rfqId,
      p_reason: parsed.data.reason,
    });

    if (error || !data) {
      return mapRfqRpcError(error?.message ?? '', tErr);
    }

    revalidateS7Paths({ rfqId: parsed.data.rfqId });
    return actionSuccess({ rfqId: parsed.data.rfqId, status: data });
  } catch (err) {
    console.error('[rfq:declineRfq] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function submitQuotation(
  rawInput: unknown
): Promise<ActionResult<{ quotationId: string }>> {
  const [tErr, msgs] = await Promise.all([
    getTranslations('rfq.errors'),
    loadRfqValidationMessages(),
  ]);

  const caller = await getAuthenticatedActiveRoleCaller('vendor');
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = createSubmitQuotationSchema(msgs).safeParse(rawInput);
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const allowed = await enforceUserRateLimit({
    scope: 'quotation-submit',
    userId: caller.userId,
    maxRequests: SUBMIT_QUOTATION_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { data, error } = await caller.supabase.rpc('submit_quotation', {
      p_rfq_id: parsed.data.rfqId,
      p_quoted_amount: parsed.data.quotedAmount,
      p_line_items: parsed.data.lineItems as unknown as Json,
      p_inclusions: parsed.data.inclusions,
      p_exclusions: parsed.data.exclusions,
      p_terms: parsed.data.termsAndConditions,
      p_valid_until: parsed.data.validUntil,
    });

    if (error || !data) {
      return mapRfqRpcError(error?.message ?? '', tErr);
    }

    revalidateS7Paths({ rfqId: parsed.data.rfqId });
    return actionSuccess({ quotationId: data });
  } catch (err) {
    console.error('[rfq:submitQuotation] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function counterQuotation(
  rawInput: unknown
): Promise<ActionResult<{ quotationId: string; status: QuotationStatus }>> {
  const [tErr, msgs] = await Promise.all([
    getTranslations('rfq.errors'),
    loadRfqValidationMessages(),
  ]);

  const caller = await getAuthenticatedActiveRoleCaller('company');
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = createCounterQuotationSchema(msgs).safeParse(rawInput);
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const allowed = await enforceUserRateLimit({
    scope: 'quotation-negotiate',
    userId: caller.userId,
    maxRequests: NEGOTIATE_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { data, error } = await caller.supabase.rpc('counter_quotation', {
      p_quotation_id: parsed.data.quotationId,
      p_counter_amount: parsed.data.counterAmount,
      p_note: parsed.data.note,
    });

    if (error || !data) {
      return mapRfqRpcError(error?.message ?? '', tErr);
    }

    revalidateS7Paths();
    return actionSuccess({ quotationId: parsed.data.quotationId, status: data });
  } catch (err) {
    console.error('[rfq:counterQuotation] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function reviseQuotation(
  rawInput: unknown
): Promise<ActionResult<{ quotationId: string; revisionNumber: number }>> {
  const [tErr, msgs] = await Promise.all([
    getTranslations('rfq.errors'),
    loadRfqValidationMessages(),
  ]);

  const caller = await getAuthenticatedActiveRoleCaller('vendor');
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = createReviseQuotationSchema(msgs).safeParse(rawInput);
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const allowed = await enforceUserRateLimit({
    scope: 'quotation-negotiate',
    userId: caller.userId,
    maxRequests: NEGOTIATE_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { data, error } = await caller.supabase.rpc('revise_quotation', {
      p_quotation_id: parsed.data.quotationId,
      p_revised_amount: parsed.data.revisedAmount,
      p_line_items: parsed.data.lineItems as unknown as Json,
      p_note: parsed.data.note,
      p_valid_until: parsed.data.validUntil,
    });

    if (error || typeof data !== 'number') {
      return mapRfqRpcError(error?.message ?? '', tErr);
    }

    revalidateS7Paths();
    return actionSuccess({
      quotationId: parsed.data.quotationId,
      revisionNumber: data,
    });
  } catch (err) {
    console.error('[rfq:reviseQuotation] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function withdrawQuotation(
  rawInput: unknown
): Promise<ActionResult<{ quotationId: string; status: QuotationStatus }>> {
  const [tErr, msgs] = await Promise.all([
    getTranslations('rfq.errors'),
    loadRfqValidationMessages(),
  ]);

  const caller = await getAuthenticatedActiveRoleCaller('vendor');
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = createWithdrawQuotationSchema(msgs).safeParse(rawInput);
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const allowed = await enforceUserRateLimit({
    scope: 'rfq-manage',
    userId: caller.userId,
    maxRequests: MANAGE_RFQ_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { data, error } = await caller.supabase.rpc('withdraw_quotation', {
      p_quotation_id: parsed.data.quotationId,
      p_note: parsed.data.note,
    });

    if (error || !data) {
      return mapRfqRpcError(error?.message ?? '', tErr);
    }

    revalidateS7Paths();
    return actionSuccess({ quotationId: parsed.data.quotationId, status: data });
  } catch (err) {
    console.error('[rfq:withdrawQuotation] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function acceptQuotation(
  rawInput: unknown
): Promise<
  ActionResult<{
    bookingId: string;
    bookingReference: string;
    agreedAmount: number;
    commissionRatePct: number;
  }>
> {
  const tErr = await getTranslations('rfq.errors');

  const caller = await getAuthenticatedActiveRoleCaller('company');
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = acceptQuotationSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  const allowed = await enforceUserRateLimit({
    scope: 'quotation-accept',
    userId: caller.userId,
    maxRequests: ACCEPT_QUOTATION_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { data, error } = await caller.supabase.rpc('accept_quotation', {
      p_quotation_id: parsed.data.quotationId,
    });

    if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
      return mapRfqRpcError(error?.message ?? '', tErr);
    }

    const payload = data as Record<string, unknown>;
    const bookingId =
      typeof payload.booking_id === 'string' ? payload.booking_id : '';
    const bookingReference =
      typeof payload.booking_reference === 'string'
        ? payload.booking_reference
        : '';
    const agreedAmount = Number(payload.agreed_amount ?? 0);
    const commissionRatePct = Number(payload.commission_rate_pct ?? 3);

    revalidateS7Paths();
    return actionSuccess({
      bookingId,
      bookingReference,
      agreedAmount,
      commissionRatePct,
    });
  } catch (err) {
    console.error('[rfq:acceptQuotation] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function searchVendorsForRfqAction(
  rawFilters: RawVendorDirectorySearchParams
): Promise<ActionResult<PublicVendorDirectoryResult>> {
  const tErr = await getTranslations('rfq.errors');
  const caller = await getAuthenticatedActiveRoleCaller('company');
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  try {
    const result = await searchPublicVendors(rawFilters);
    return actionSuccess(result);
  } catch {
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function getVendorRfqTargetDetailsAction(vendorId: string): Promise<
  ActionResult<{
    services: VendorServiceItem[];
    availability: PublicVendorAvailabilityItem[];
  }>
> {
  const tErr = await getTranslations('rfq.errors');
  const caller = await getAuthenticatedActiveRoleCaller('company');
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  if (!UUID_REGEX.test(vendorId)) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  try {
    const window = getDhakaDateWindow(AVAILABILITY_MAX_WINDOW_DAYS);
    const [categoriesRes, servicesRes, availRes] = await Promise.all([
      caller.supabase
        .from('vendor_categories')
        .select('id, slug, name_en, name_bn')
        .eq('is_active', true),
      caller.supabase
        .from('vendor_services')
        .select(
          'id, vendor_id, category_id, title, description, pricing_unit, base_price, min_order_qty, max_capacity, inclusions, portfolio_images, is_active, created_at, updated_at'
        )
        .eq('vendor_id', vendorId)
        .eq('is_active', true)
        .is('deleted_at', null)
        .order('base_price', { ascending: true }),
      caller.supabase
        .from('public_vendor_availability')
        .select('available_date, status')
        .eq('vendor_id', vendorId)
        .gte('available_date', window.start)
        .lte('available_date', window.end)
        .order('available_date', { ascending: true }),
    ]);

    const catMap = new Map(
      (categoriesRes.data ?? []).map((c) => [c.id, c])
    );

    const services: VendorServiceItem[] = (servicesRes.data ?? []).map((row) => {
      const cat = catMap.get(row.category_id);
      return {
        id: row.id,
        vendorId: row.vendor_id,
        categoryId: row.category_id,
        categoryNameEn: cat?.name_en ?? 'Service',
        categoryNameBn: cat?.name_bn ?? 'সার্ভিস',
        categorySlug: cat?.slug ?? '',
        title: row.title,
        description: row.description,
        pricingUnit: row.pricing_unit,
        basePrice: Number(row.base_price),
        minOrderQty: row.min_order_qty,
        maxCapacity: row.max_capacity,
        inclusions: row.inclusions ?? [],
        portfolioImages: row.portfolio_images ?? [],
        isActive: row.is_active,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    });

    const availability: PublicVendorAvailabilityItem[] = (
      availRes.data ?? []
    ).map((row) => ({
      availableDate: row.available_date,
      status: row.status,
    }));

    return actionSuccess({ services, availability });
  } catch {
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}
