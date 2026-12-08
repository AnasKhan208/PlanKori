import 'server-only';
import type {
  MilestoneStatus,
  MilestoneType,
  PaymentGateway,
  PaymentPurpose,
  PaymentStatus,
} from '@/lib/supabase/database.types';
import { createServerSupabase } from '@/lib/supabase/server';

/**
 * Explicit safe SELECT list on `public.payments` omitting the 4 hidden columns
 * (`gateway_raw_payload`, `gateway_session_key`, `gateway_val_id`, `failure_reason`).
 */
export const PAYMENT_SAFE_COLUMNS =
  'id, payment_reference, payer_id, payee_id, purpose, gateway, subscription_id, milestone_id, amount, currency, status, gateway_trx_id, metadata, paid_at, created_at, updated_at' as const;

export interface MilestonePaymentItem {
  id: string;
  track: 'host_to_company' | 'company_to_vendor';
  eventId: string;
  bidId: string | null;
  bookingId: string | null;
  milestoneType: MilestoneType;
  title: string;
  sequenceOrder: number;
  percentage: number;
  grossAmount: number;
  commissionRatePct: number;
  commissionAmount: number;
  netPayoutAmount: number;
  dueDate: string;
  status: MilestoneStatus;
  fundedAt: string | null;
  fundedPaymentId: string | null;
}

export interface SubscriptionPaymentHistoryItem {
  id: string;
  paymentReference: string;
  gateway: PaymentGateway;
  amount: number;
  currency: string;
  status: PaymentStatus;
  planCode: string | null;
  planNameEn: string | null;
  planNameBn: string | null;
  billingCycle: 'monthly' | 'annual' | null;
  gatewayTrxId: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface PaymentResultData {
  id: string;
  paymentReference: string;
  purpose: PaymentPurpose;
  gateway: PaymentGateway;
  amount: number;
  currency: string;
  status: PaymentStatus;
  gatewayTrxId: string | null;
  paidAt: string | null;
  createdAt: string;
  milestoneId: string | null;
  milestoneTitle: string | null;
  planCode: string | null;
  planNameEn: string | null;
  planNameBn: string | null;
  billingCycle: string | null;
  backHref: string;
  retryHref: string;
  hasLateConflictRefund: boolean;
  lateConflictReason: string | null;
  refundReference: string | null;
}

function readMetaString(
  metadata: unknown,
  key: string
): string | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return null;
  }
  const val = (metadata as Record<string, unknown>)[key];
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
}

export async function getUserSubscriptionPayments(
  userId: string
): Promise<SubscriptionPaymentHistoryItem[]> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase
    .from('payments')
    .select(PAYMENT_SAFE_COLUMNS)
    .eq('payer_id', userId)
    .eq('purpose', 'subscription')
    .order('created_at', { ascending: false })
    .limit(25);

  if (error || !data) {
    return [];
  }

  return data.map((row) => {
    const cycleRaw = readMetaString(row.metadata, 'billing_cycle');
    return {
      id: row.id,
      paymentReference: row.payment_reference,
      gateway: row.gateway,
      amount: Number(row.amount),
      currency: row.currency,
      status: row.status,
      planCode: readMetaString(row.metadata, 'plan_code'),
      planNameEn: readMetaString(row.metadata, 'plan_name_en'),
      planNameBn: readMetaString(row.metadata, 'plan_name_bn'),
      billingCycle:
        cycleRaw === 'annual' || cycleRaw === 'monthly' ? cycleRaw : null,
      gatewayTrxId: row.gateway_trx_id,
      paidAt: row.paid_at,
      createdAt: row.created_at,
    };
  });
}

export async function getPaymentResultByReference(
  userId: string,
  paymentReference: string
): Promise<PaymentResultData | null> {
  const ref = paymentReference.trim();
  if (ref.length < 5 || ref.length > 30) {
    return null;
  }

  const supabase = await createServerSupabase();
  const { data: row, error } = await supabase
    .from('payments')
    .select(PAYMENT_SAFE_COLUMNS)
    .eq('payment_reference', ref)
    .eq('payer_id', userId)
    .maybeSingle();

  if (error || !row) {
    return null;
  }

  const metaEventId = readMetaString(row.metadata, 'event_id');
  const metaBookingId = readMetaString(row.metadata, 'booking_id');
  const metaTrack = readMetaString(row.metadata, 'track');
  const metaTitle = readMetaString(row.metadata, 'milestone_title');
  const planCode = readMetaString(row.metadata, 'plan_code');
  const planNameEn = readMetaString(row.metadata, 'plan_name_en');
  const planNameBn = readMetaString(row.metadata, 'plan_name_bn');
  const billingCycle = readMetaString(row.metadata, 'billing_cycle');

  let backHref = '/settings/subscription';
  let milestoneTitle = metaTitle;

  if (row.purpose === 'host_escrow') {
    backHref = metaEventId ? `/host/events/${metaEventId}` : '/host/events';
  } else if (row.purpose === 'vendor_escrow') {
    backHref = metaBookingId
      ? `/company/bookings/${metaBookingId}`
      : '/company/bookings';
  }

  let refundRow: {
    payment_reference: string;
    metadata: unknown;
  } | null = null;

  if (row.milestone_id) {
    const [msRes, refRes] = await Promise.all([
      supabase
        .from('escrow_milestones')
        .select('id, title, event_id, booking_id, track')
        .eq('id', row.milestone_id)
        .maybeSingle(),
      supabase
        .from('payments')
        .select('payment_reference, metadata')
        .eq('payer_id', userId)
        .eq('purpose', 'refund')
        .eq('milestone_id', row.milestone_id)
        .order('created_at', { ascending: false })
        .limit(5),
    ]);

    if (msRes.data) {
      milestoneTitle = msRes.data.title;
      if (msRes.data.track === 'host_to_company' || metaTrack === 'host_to_company') {
        backHref = `/host/events/${msRes.data.event_id}`;
      } else if (msRes.data.booking_id) {
        backHref = `/company/bookings/${msRes.data.booking_id}`;
      }
    }

    const matchingRefund = (refRes.data ?? []).find(
      (r) =>
        readMetaString(r.metadata, 'original_payment_reference') ===
        row.payment_reference
    );
    if (matchingRefund) {
      refundRow = matchingRefund;
    }
  }

  return {
    id: row.id,
    paymentReference: row.payment_reference,
    purpose: row.purpose,
    gateway: row.gateway,
    amount: Number(row.amount),
    currency: row.currency,
    status: row.status,
    gatewayTrxId: row.gateway_trx_id,
    paidAt: row.paid_at,
    createdAt: row.created_at,
    milestoneId: row.milestone_id,
    milestoneTitle,
    planCode,
    planNameEn,
    planNameBn,
    billingCycle,
    backHref,
    retryHref: backHref,
    hasLateConflictRefund: Boolean(refundRow),
    lateConflictReason: refundRow
      ? readMetaString(refundRow.metadata, 'reason')
      : null,
    refundReference: refundRow?.payment_reference ?? null,
  };
}

export async function getPaymentStatusForOwner(
  userId: string,
  paymentReference: string
): Promise<{ status: PaymentStatus; purpose: PaymentPurpose } | null> {
  const ref = paymentReference.trim();
  if (ref.length < 5 || ref.length > 30) {
    return null;
  }

  const supabase = await createServerSupabase();
  const { data, error } = await supabase
    .from('payments')
    .select('status, purpose')
    .eq('payment_reference', ref)
    .eq('payer_id', userId)
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  return {
    status: data.status,
    purpose: data.purpose,
  };
}
