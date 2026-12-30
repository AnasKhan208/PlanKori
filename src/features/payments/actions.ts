'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { getServerEnv } from '@/env';
import {
  getAvailableGatewaysFromEnv,
  type AvailableGateways,
  type CancellationBlockReason,
  type CancellationTargetType,
  type PayoutMode,
  type RefundMode,
} from '@/lib/payments/helpers';
import { scheduleEmailDispatch } from '@/lib/email/dispatcher';
import { createBkashPayment } from '@/lib/payments/bkash';
import { createSslcommerzSession } from '@/lib/payments/sslcommerz';
import { createAdminClient } from '@/lib/supabase/admin';
import { createServerSupabase } from '@/lib/supabase/server';
import type {
  BillingCycle,
  MilestoneStatus,
  PaymentGateway,
} from '@/lib/supabase/database.types';
import {
  actionError,
  actionSuccess,
  type ActionResult,
  type ErrorCode,
} from '@/lib/utils/action-result';
import { enforceUserRateLimit } from '@/lib/utils/rate-limit';
import {
  approveMilestoneReleaseSchema,
  initiateMilestonePaymentSchema,
  initiateSubscriptionCheckoutSchema,
  previewCancellationSchema,
  requestMilestoneReleaseSchema,
} from '@/features/payments/schemas';

const PAY_INIT_MAX_REQUESTS = 10;
const PAY_INIT_WINDOW_SECONDS = 900;
const RELEASE_ACTION_MAX_REQUESTS = 30;
const RELEASE_ACTION_WINDOW_SECONDS = 3600;
const CANCEL_PREVIEW_MAX_REQUESTS = 60;
const CANCEL_PREVIEW_WINDOW_SECONDS = 3600;

export async function getAvailableGateways(): Promise<AvailableGateways> {
  try {
    return getAvailableGatewaysFromEnv(getServerEnv());
  } catch {
    return { sslcommerz: false, bkash: false };
  }
}

interface SessionRpcPayload {
  payment_id: string;
  payment_reference: string;
  amount: number;
  currency: string;
  purpose: string;
  gateway: string;
  payer_name?: string | null;
  payer_email?: string | null;
  payer_phone?: string | null;
  payer_district?: string | null;
  description?: string | null;
}

function mapPaymentRpcError(
  message: string,
  tErr: Awaited<ReturnType<typeof getTranslations>>
): ActionResult<never> {
  if (message.startsWith('UNAUTHENTICATED:')) {
    return actionError('UNAUTHENTICATED', tErr('unauthenticated'));
  }
  if (message.startsWith('FORBIDDEN:')) {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }
  if (message.startsWith('NOT_FOUND:')) {
    return actionError('NOT_FOUND', tErr('notFound'));
  }
  if (message.startsWith('DATE_UNAVAILABLE:')) {
    return actionError('DATE_UNAVAILABLE', tErr('dateUnavailable'));
  }
  if (message.startsWith('PAYMENT_ALREADY_IN_PROGRESS:')) {
    return actionError('PAYMENT_ALREADY_IN_PROGRESS', tErr('alreadyInProgress'));
  }
  if (message.startsWith('INVALID_STATE_TRANSITION:')) {
    return actionError('INVALID_STATE_TRANSITION', tErr('invalidState'));
  }
  if (message.startsWith('VALIDATION_ERROR:')) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }
  const code: ErrorCode = 'PAYMENT_ERROR';
  return actionError(code, tErr('gatewayInitFailed'));
}

async function openGatewaySessionAndRecord(input: {
  supabase: Awaited<ReturnType<typeof createServerSupabase>>;
  gateway: 'sslcommerz' | 'bkash';
  session: SessionRpcPayload;
}): Promise<{ ok: true; checkoutUrl: string } | { ok: false }> {
  const { supabase, gateway, session } = input;
  try {
    let checkoutUrl: string;
    let sessionKey: string;

    if (gateway === 'sslcommerz') {
      const created = await createSslcommerzSession({
        paymentReference: session.payment_reference,
        amount: session.amount,
        description: session.description ?? 'PlanKori Payment',
        customerName: session.payer_name,
        customerEmail: session.payer_email,
        customerPhone: session.payer_phone,
        customerCity: session.payer_district,
      });
      checkoutUrl = created.gatewayPageUrl;
      sessionKey = created.sessionKey;
    } else {
      const created = await createBkashPayment({
        paymentReference: session.payment_reference,
        amount: session.amount,
        payerPhone: session.payer_phone,
      });
      checkoutUrl = created.bkashUrl;
      sessionKey = created.paymentId;
    }

    const { error: recErr } = await supabase.rpc('record_payment_session', {
      p_payment_id: session.payment_id,
      p_session_key: sessionKey,
    });

    if (recErr) {
      throw new Error('RECORD_SESSION_FAILED');
    }

    return { ok: true, checkoutUrl };
  } catch {
    console.error('[payments:init]', {
      paymentReference: session.payment_reference,
      outcome: 'GATEWAY_INIT_FAILED',
    });
    const admin = createAdminClient();
    await admin.rpc('fail_payment', {
      p_payment_reference: session.payment_reference,
      p_gateway: gateway as PaymentGateway,
      p_status: 'failed',
      p_reason: 'gateway_init_failed',
    });
    return { ok: false };
  }
}

export async function initiateMilestonePayment(
  rawInput: unknown
): Promise<ActionResult<{ checkoutUrl: string; paymentReference: string }>> {
  const tErr = await getTranslations('payments.errors');
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return actionError('UNAUTHENTICATED', tErr('unauthenticated'));
  }

  const parsed = initiateMilestonePaymentSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  const allowed = await enforceUserRateLimit({
    scope: 'pay',
    userId: user.id,
    maxRequests: PAY_INIT_MAX_REQUESTS,
    windowSeconds: PAY_INIT_WINDOW_SECONDS,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  const available = await getAvailableGateways();
  if (!available[parsed.data.gateway]) {
    return actionError('PAYMENT_ERROR', tErr('gatewayUnavailable'));
  }

  const { data: rpcData, error: rpcErr } = await supabase.rpc(
    'create_payment_session',
    {
      p_milestone_id: parsed.data.milestoneId,
      p_gateway: parsed.data.gateway,
    }
  );

  if (rpcErr || !rpcData) {
    return mapPaymentRpcError(rpcErr?.message ?? '', tErr);
  }

  const session = rpcData as unknown as SessionRpcPayload;
  const gatewayResult = await openGatewaySessionAndRecord({
    supabase,
    gateway: parsed.data.gateway,
    session,
  });

  if (!gatewayResult.ok) {
    return actionError('PAYMENT_ERROR', tErr('gatewayInitFailed'));
  }

  return actionSuccess({
    checkoutUrl: gatewayResult.checkoutUrl,
    paymentReference: session.payment_reference,
  });
}

export async function initiateSubscriptionCheckout(
  rawInput: unknown
): Promise<ActionResult<{ checkoutUrl: string; paymentReference: string }>> {
  const tErr = await getTranslations('payments.errors');
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return actionError('UNAUTHENTICATED', tErr('unauthenticated'));
  }

  const parsed = initiateSubscriptionCheckoutSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  const allowed = await enforceUserRateLimit({
    scope: 'pay',
    userId: user.id,
    maxRequests: PAY_INIT_MAX_REQUESTS,
    windowSeconds: PAY_INIT_WINDOW_SECONDS,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  const available = await getAvailableGateways();
  if (!available[parsed.data.gateway]) {
    return actionError('PAYMENT_ERROR', tErr('gatewayUnavailable'));
  }

  const { data: rpcData, error: rpcErr } = await supabase.rpc(
    'create_subscription_payment_session',
    {
      p_plan_code: parsed.data.planCode,
      p_billing_cycle: parsed.data.billingCycle as BillingCycle,
      p_gateway: parsed.data.gateway,
    }
  );

  if (rpcErr || !rpcData) {
    return mapPaymentRpcError(rpcErr?.message ?? '', tErr);
  }

  const session = rpcData as unknown as SessionRpcPayload;
  const gatewayResult = await openGatewaySessionAndRecord({
    supabase,
    gateway: parsed.data.gateway,
    session,
  });

  if (!gatewayResult.ok) {
    return actionError('PAYMENT_ERROR', tErr('gatewayInitFailed'));
  }

  return actionSuccess({
    checkoutUrl: gatewayResult.checkoutUrl,
    paymentReference: session.payment_reference,
  });
}

function mapReleaseRpcError(
  message: string,
  tErr: Awaited<ReturnType<typeof getTranslations>>
): ActionResult<never> {
  if (message.startsWith('UNAUTHENTICATED:')) {
    return actionError('UNAUTHENTICATED', tErr('unauthenticated'));
  }
  if (message.startsWith('FORBIDDEN:')) {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }
  if (message.startsWith('NOT_FOUND:')) {
    return actionError('NOT_FOUND', tErr('notFound'));
  }
  if (message.startsWith('VALIDATION_ERROR:')) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }
  if (message.startsWith('INVALID_STATE_TRANSITION:')) {
    const lower = message.toLowerCase();
    if (lower.includes('the event still has open vendor bookings')) {
      return actionError('INVALID_STATE_TRANSITION', tErr('openVendorBookings'));
    }
    if (lower.includes('not funded yet')) {
      return actionError('INVALID_STATE_TRANSITION', tErr('releaseNotFunded'));
    }
    if (lower.includes('already been requested')) {
      return actionError(
        'INVALID_STATE_TRANSITION',
        tErr('releaseAlreadyRequested')
      );
    }
    if (lower.includes('already been approved') || lower.includes('already released')) {
      return actionError(
        'INVALID_STATE_TRANSITION',
        tErr('releaseAlreadyApproved')
      );
    }
    if (lower.includes('not yet deliverable')) {
      return actionError(
        'INVALID_STATE_TRANSITION',
        tErr('releaseNotDeliverable')
      );
    }
    return actionError('INVALID_STATE_TRANSITION', tErr('invalidState'));
  }
  return actionError('PAYMENT_ERROR', tErr('releaseActionFailed'));
}

function revalidateReleasePaths(ids?: {
  eventId?: string | null;
  bookingId?: string | null;
}) {
  revalidatePath('/host/dashboard');
  revalidatePath('/host/events');
  if (ids?.eventId) {
    revalidatePath(`/host/events/${ids.eventId}`);
    revalidatePath(`/company/events/${ids.eventId}`);
  }
  revalidatePath('/(dashboard)/host/events/[id]', 'page');
  revalidatePath('/host/payments');
  revalidatePath('/company/dashboard');
  revalidatePath('/company/events');
  revalidatePath('/(dashboard)/company/events/[id]', 'page');
  revalidatePath('/company/bookings');
  if (ids?.bookingId) {
    revalidatePath(`/company/bookings/${ids.bookingId}`);
    revalidatePath(`/vendor/bookings/${ids.bookingId}`);
  }
  revalidatePath('/(dashboard)/company/bookings/[id]', 'page');
  revalidatePath('/company/payments');
  revalidatePath('/vendor/dashboard');
  revalidatePath('/vendor/bookings');
  revalidatePath('/(dashboard)/vendor/bookings/[id]', 'page');
  revalidatePath('/vendor/payments');
}

export async function requestMilestoneRelease(
  rawInput: unknown
): Promise<
  ActionResult<{
    milestoneId: string;
    status: MilestoneStatus;
    releaseRequestedAt: string;
    autoApproveAfter: string | null;
  }>
> {
  const tErr = await getTranslations('payments.errors');
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return actionError('UNAUTHENTICATED', tErr('unauthenticated'));
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, is_active')
    .eq('id', user.id)
    .is('deleted_at', null)
    .maybeSingle();

  if (
    !profile ||
    !profile.is_active ||
    (profile.role !== 'company' && profile.role !== 'vendor')
  ) {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }

  const parsed = requestMilestoneReleaseSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  const allowed = await enforceUserRateLimit({
    scope: 'release-request',
    userId: user.id,
    maxRequests: RELEASE_ACTION_MAX_REQUESTS,
    windowSeconds: RELEASE_ACTION_WINDOW_SECONDS,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  const { data, error } = await supabase.rpc('request_milestone_release', {
    p_milestone_id: parsed.data.milestoneId,
    p_note: parsed.data.note ?? null,
  });

  if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
    return mapReleaseRpcError(error?.message ?? '', tErr);
  }

  const payload = data as Record<string, unknown>;
  const { data: msMeta } = await supabase
    .from('escrow_milestones')
    .select('event_id, booking_id')
    .eq('id', parsed.data.milestoneId)
    .maybeSingle();

  scheduleEmailDispatch();
  revalidateReleasePaths({
    eventId: msMeta?.event_id,
    bookingId: msMeta?.booking_id,
  });

  return actionSuccess({
    milestoneId: parsed.data.milestoneId,
    status: 'release_requested',
    releaseRequestedAt:
      typeof payload.release_requested_at === 'string'
        ? payload.release_requested_at
        : new Date().toISOString(),
    autoApproveAfter:
      typeof payload.auto_approve_after === 'string'
        ? payload.auto_approve_after
        : null,
  });
}

export async function approveMilestoneRelease(
  rawInput: unknown
): Promise<
  ActionResult<{
    milestoneId: string;
    status: MilestoneStatus;
    payoutMode: string;
    settled: boolean;
    payoutPaymentId: string | null;
  }>
> {
  const tErr = await getTranslations('payments.errors');
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return actionError('UNAUTHENTICATED', tErr('unauthenticated'));
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, is_active')
    .eq('id', user.id)
    .is('deleted_at', null)
    .maybeSingle();

  if (
    !profile ||
    !profile.is_active ||
    (profile.role !== 'host' && profile.role !== 'company')
  ) {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }

  const parsed = approveMilestoneReleaseSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  const allowed = await enforceUserRateLimit({
    scope: 'release-approve',
    userId: user.id,
    maxRequests: RELEASE_ACTION_MAX_REQUESTS,
    windowSeconds: RELEASE_ACTION_WINDOW_SECONDS,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  const { data, error } = await supabase.rpc('approve_milestone_release', {
    p_milestone_id: parsed.data.milestoneId,
  });

  if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
    return mapReleaseRpcError(error?.message ?? '', tErr);
  }

  const payload = data as Record<string, unknown>;
  const { data: msMeta } = await supabase
    .from('escrow_milestones')
    .select('event_id, booking_id')
    .eq('id', parsed.data.milestoneId)
    .maybeSingle();

  scheduleEmailDispatch();
  revalidateReleasePaths({
    eventId: msMeta?.event_id,
    bookingId: msMeta?.booking_id,
  });

  return actionSuccess({
    milestoneId: parsed.data.milestoneId,
    status:
      payload.status === 'released' ? 'released' : 'approved_for_release',
    payoutMode:
      typeof payload.payout_mode === 'string'
        ? payload.payout_mode
        : 'sandbox_auto',
    settled: Boolean(payload.settled),
    payoutPaymentId:
      typeof payload.payout_payment_id === 'string'
        ? payload.payout_payment_id
        : null,
  });
}

export interface CancellationPreviewMilestone {
  id: string;
  sequenceOrder: number;
  milestoneType: 'advance' | 'milestone' | 'final';
  title: string;
  status: MilestoneStatus;
  grossAmount: number;
  commissionRatePct: number;
  refundPct: number;
  refundedAmount: number;
  retainedAmount: number;
  retainedCommissionAmount: number;
  retainedNetPayoutAmount: number;
}

export interface CancellationPreviewCascadeBooking {
  bookingId: string;
  bookingReference: string | null;
  categoryNameEn: string;
  categoryNameBn: string;
  status: string;
  serviceDate: string;
  daysBefore: number;
  tier: string;
  advanceRefundPct: number;
  totalRefund: number | null;
  totalRetained: number | null;
  totalRetainedNetPayout: number | null;
  releasedTotal: number | null;
}

export interface CancellationPreviewUntouchedBooking {
  bookingId: string;
  bookingReference: string | null;
  categoryNameEn: string;
  categoryNameBn: string;
  status: string;
  serviceDate: string;
}

export interface CancellationPreviewData {
  targetType: CancellationTargetType;
  targetId: string;
  status: string;
  todayDhaka: string;
  targetDate: string;
  daysBefore: number;
  isPayerCancel: boolean;
  tier: string;
  advanceRefundPct: number;
  canCancel: boolean;
  blockedReasons: CancellationBlockReason[];
  willRecordStrike: boolean;
  refundMode: RefundMode;
  payoutMode: PayoutMode;
  milestones: CancellationPreviewMilestone[];
  cascadeBookings: CancellationPreviewCascadeBooking[];
  untouchedBookings: CancellationPreviewUntouchedBooking[];
  openRfqsCount: number;
  pendingMilestonesToCancel: number;
  alreadyReleasedTotal: number;
  totalRefundToPayer: number;
  totalRetained: number;
  totalRetainedCommission: number;
  totalRetainedNetPayout: number;
  previewHash: string;
}

export async function previewCancellation(
  rawInput: unknown
): Promise<ActionResult<CancellationPreviewData>> {
  const tErr = await getTranslations('payments.errors');
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return actionError('UNAUTHENTICATED', tErr('unauthenticated'));
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, is_active')
    .eq('id', user.id)
    .is('deleted_at', null)
    .maybeSingle();

  if (
    !profile ||
    !profile.is_active ||
    (profile.role !== 'host' &&
      profile.role !== 'company' &&
      profile.role !== 'vendor')
  ) {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }

  const parsed = previewCancellationSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  const allowed = await enforceUserRateLimit({
    scope: 'cancel-preview',
    userId: user.id,
    maxRequests: CANCEL_PREVIEW_MAX_REQUESTS,
    windowSeconds: CANCEL_PREVIEW_WINDOW_SECONDS,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  const { data, error } = await supabase.rpc('preview_cancellation', {
    p_target_type: parsed.data.targetType,
    p_target_id: parsed.data.targetId,
  });

  if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
    return mapPaymentRpcError(error?.message ?? '', tErr);
  }

  const r = data as Record<string, unknown>;
  const rawMilestones = Array.isArray(r.milestones)
    ? (r.milestones as Array<Record<string, unknown>>)
    : [];
  const rawCascade = Array.isArray(r.cascade_bookings)
    ? (r.cascade_bookings as Array<Record<string, unknown>>)
    : [];
  const rawUntouched = Array.isArray(r.untouched_bookings)
    ? (r.untouched_bookings as Array<Record<string, unknown>>)
    : [];
  const rawBlocked = Array.isArray(r.blocked_reasons)
    ? (r.blocked_reasons as string[])
    : [];

  return actionSuccess({
    targetType: parsed.data.targetType,
    targetId: parsed.data.targetId,
    status: String(r.status ?? ''),
    todayDhaka: String(r.today_dhaka ?? ''),
    targetDate: String(r.target_date ?? ''),
    daysBefore: Number(r.days_before ?? 0),
    isPayerCancel: Boolean(r.is_payer_cancel),
    tier: String(r.tier ?? 'd_1_to_6'),
    advanceRefundPct: Number(r.advance_refund_pct ?? 0),
    canCancel: Boolean(r.can_cancel),
    blockedReasons: rawBlocked as CancellationBlockReason[],
    willRecordStrike: Boolean(r.will_record_strike),
    refundMode:
      r.refund_mode === 'admin_manual' ? 'admin_manual' : 'sandbox_auto',
    payoutMode:
      r.payout_mode === 'admin_manual' ? 'admin_manual' : 'sandbox_auto',
    milestones: rawMilestones.map((m) => ({
      id: String(m.id ?? ''),
      sequenceOrder: Number(m.sequence_order ?? 1),
      milestoneType: (m.milestone_type as 'advance' | 'milestone' | 'final') ?? 'advance',
      title: String(m.title ?? ''),
      status: (m.status as MilestoneStatus) ?? 'pending',
      grossAmount: Number(m.gross_amount ?? 0),
      commissionRatePct: Number(m.commission_rate_pct ?? 0),
      refundPct: Number(m.refund_pct ?? 0),
      refundedAmount: Number(m.refunded_amount ?? 0),
      retainedAmount: Number(m.retained_amount ?? 0),
      retainedCommissionAmount: Number(m.retained_commission_amount ?? 0),
      retainedNetPayoutAmount: Number(m.retained_net_payout_amount ?? 0),
    })),
    cascadeBookings: rawCascade.map((bk) => ({
      bookingId: String(bk.booking_id ?? ''),
      bookingReference:
        typeof bk.booking_reference === 'string' ? bk.booking_reference : null,
      categoryNameEn: String(bk.category_name_en ?? ''),
      categoryNameBn: String(bk.category_name_bn ?? ''),
      status: String(bk.status ?? ''),
      serviceDate: String(bk.service_date ?? ''),
      daysBefore: Number(bk.days_before ?? 0),
      tier: String(bk.tier ?? 'd_1_to_6'),
      advanceRefundPct: Number(bk.advance_refund_pct ?? 0),
      totalRefund:
        typeof bk.total_refund === 'number' ? bk.total_refund : null,
      totalRetained:
        typeof bk.total_retained === 'number' ? bk.total_retained : null,
      totalRetainedNetPayout:
        typeof bk.total_retained_net_payout === 'number'
          ? bk.total_retained_net_payout
          : null,
      releasedTotal:
        typeof bk.released_total === 'number' ? bk.released_total : null,
    })),
    untouchedBookings: rawUntouched.map((bk) => ({
      bookingId: String(bk.booking_id ?? ''),
      bookingReference:
        typeof bk.booking_reference === 'string' ? bk.booking_reference : null,
      categoryNameEn: String(bk.category_name_en ?? ''),
      categoryNameBn: String(bk.category_name_bn ?? ''),
      status: String(bk.status ?? ''),
      serviceDate: String(bk.service_date ?? ''),
    })),
    openRfqsCount: Number(r.open_rfqs_count ?? 0),
    pendingMilestonesToCancel: Number(r.pending_milestones_to_cancel ?? 0),
    alreadyReleasedTotal: Number(r.already_released_total ?? 0),
    totalRefundToPayer: Number(r.total_refund_to_payer ?? 0),
    totalRetained: Number(r.total_retained ?? 0),
    totalRetainedCommission: Number(r.total_retained_commission ?? 0),
    totalRetainedNetPayout: Number(r.total_retained_net_payout ?? 0),
    previewHash: String(r.preview_hash ?? ''),
  });
}
