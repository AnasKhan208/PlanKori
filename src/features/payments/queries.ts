import 'server-only';
import {
  LEDGER_PAGE_SIZE,
  type ParsedLedgerSearchParams,
} from '@/features/payments/schemas';
import {
  computeHostLedgerTotals,
  computePayeeLedgerTotals,
  type PayoutMode,
  type RefundMode,
} from '@/lib/payments/helpers';
import type {
  EscrowTrack,
  MilestoneStatus,
  MilestoneType,
  PaymentGateway,
  PaymentPurpose,
  PaymentStatus,
} from '@/lib/supabase/database.types';
import { createServerSupabase } from '@/lib/supabase/server';
import { addDaysToDhakaDate, dhakaDateStartToIso } from '@/lib/utils/date';

/**
 * Explicit safe SELECT list on `public.payments` omitting the 4 hidden columns
 * (`gateway_raw_payload`, `gateway_session_key`, `gateway_val_id`, `failure_reason`).
 */
export const PAYMENT_SAFE_COLUMNS =
  'id, payment_reference, payer_id, payee_id, purpose, gateway, subscription_id, milestone_id, amount, currency, status, gateway_trx_id, metadata, paid_at, created_at, updated_at' as const;

export const MY_PAYMENT_LEDGER_COLUMNS =
  'id, payment_reference, purpose, direction, gateway, amount, currency, status, masked_trx_id, milestone_id, subscription_id, event_id, booking_id, event_title, booking_reference, milestone_title, milestone_sequence, track, viewer_side, counterpart_label, gross_amount, commission_amount, net_payout_amount, payout_mode, paid_at, created_at, refunded_total, payment_kind, refund_mode, original_payment_reference' as const;

export const MY_MILESTONE_LEDGER_COLUMNS =
  'id, track, event_id, bid_id, booking_id, viewer_side, milestone_type, title, sequence_order, percentage, gross_amount, commission_rate_pct, commission_amount, net_payout_amount, refunded_amount, due_date, status, funded_at, funded_payment_id, release_requested_at, auto_approve_after, approved_at, auto_approved, released_at, payout_payment_id, event_title, booking_reference, counterpart_label, created_at, retained_amount, retained_commission_amount, retained_net_payout_amount, cancelled_at' as const;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

export interface ReceiptData {
  paymentId: string;
  paymentReference: string;
  purpose: PaymentPurpose;
  paymentKind: string | null;
  direction: 'in' | 'out';
  amount: number;
  currency: string;
  status: PaymentStatus;
  paidAt: string | null;
  createdAt: string;
  gateway: PaymentGateway;
  maskedTrxId: string | null;
  milestoneId: string | null;
  milestoneTitle: string | null;
  milestoneSequence: number | null;
  milestoneType: MilestoneType | null;
  track: EscrowTrack | null;
  eventTitle: string | null;
  bookingReference: string | null;
  planCode: string | null;
  planNameEn: string | null;
  planNameBn: string | null;
  billingCycle: string | null;
  payoutMode: string | null;
  refundMode: string | null;
  originalPaymentReference: string | null;
  refundReason: string | null;
  fromLabel: string;
  toLabel: string;
  showCommission: boolean;
  grossAmount: number | null;
  commissionRatePct: number | null;
  commissionAmount: number | null;
  netPayoutAmount: number | null;
}

export interface PaymentLedgerItem {
  id: string;
  paymentReference: string;
  purpose: PaymentPurpose;
  paymentKind: string | null;
  direction: 'in' | 'out';
  gateway: PaymentGateway;
  amount: number;
  currency: string;
  status: PaymentStatus;
  maskedTrxId: string | null;
  milestoneId: string | null;
  subscriptionId: string | null;
  eventId: string | null;
  bookingId: string | null;
  eventTitle: string | null;
  bookingReference: string | null;
  milestoneTitle: string | null;
  milestoneSequence: number | null;
  track: EscrowTrack | null;
  viewerSide: string;
  counterpartLabel: string;
  grossAmount: number | null;
  commissionAmount: number | null;
  netPayoutAmount: number | null;
  payoutMode: string | null;
  refundMode: string | null;
  refundedTotal: number;
  originalPaymentReference: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface MilestoneLedgerItem {
  id: string;
  track: EscrowTrack;
  eventId: string;
  bidId: string | null;
  bookingId: string | null;
  viewerSide: string;
  milestoneType: MilestoneType;
  title: string;
  sequenceOrder: number;
  percentage: number;
  grossAmount: number;
  commissionRatePct: number | null;
  commissionAmount: number | null;
  netPayoutAmount: number | null;
  refundedAmount: number;
  retainedAmount: number;
  retainedCommissionAmount: number | null;
  retainedNetPayoutAmount: number | null;
  cancelledAt: string | null;
  dueDate: string;
  status: MilestoneStatus;
  fundedAt: string | null;
  fundedPaymentId: string | null;
  releaseRequestedAt: string | null;
  autoApproveAfter: string | null;
  approvedAt: string | null;
  autoApproved: boolean;
  releasedAt: string | null;
  payoutPaymentId: string | null;
  eventTitle: string;
  bookingReference: string | null;
  counterpartLabel: string;
  createdAt: string;
}

export interface HostPaymentsLedgerData {
  totals: {
    paidBdt: number;
    inEscrowBdt: number;
    releasedBdt: number;
    refundedBdt: number;
    retainedBdt: number;
  };
  payments: PaymentLedgerItem[];
  refunds: PaymentLedgerItem[];
  paymentsTotalCount: number;
  page: number;
  totalPages: number;
  milestonesByEvent: Array<{
    eventId: string;
    eventTitle: string;
    milestones: MilestoneLedgerItem[];
  }>;
  eventOptions: Array<{ id: string; title: string }>;
  payoutMode: PayoutMode;
  refundMode: RefundMode;
}

export interface CompanyPaymentsLedgerData {
  incomingTotals: {
    releasedNetBdt: number;
    pendingReleaseNetBdt: number;
    totalCommissionBdt: number;
    releasedGrossBdt: number;
  };
  outgoingTotals: {
    paidBdt: number;
    inEscrowBdt: number;
    releasedBdt: number;
    refundedBdt: number;
    retainedBdt: number;
  };
  incomingMilestones: MilestoneLedgerItem[];
  incomingPayouts: PaymentLedgerItem[];
  outgoingPayments: PaymentLedgerItem[];
  refunds: PaymentLedgerItem[];
  outgoingPaymentsTotalCount: number;
  page: number;
  totalPages: number;
  payoutMode: PayoutMode;
  refundMode: RefundMode;
}

export interface VendorPaymentsLedgerData {
  totals: {
    releasedNetBdt: number;
    pendingReleaseNetBdt: number;
    totalCommissionBdt: number;
    releasedGrossBdt: number;
  };
  milestones: MilestoneLedgerItem[];
  payouts: PaymentLedgerItem[];
  payoutsTotalCount: number;
  page: number;
  totalPages: number;
  payoutMode: PayoutMode;
  refundMode: RefundMode;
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

export async function getPayoutMode(): Promise<PayoutMode> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc('get_payout_mode');
  if (error || data !== 'admin_manual') {
    return 'sandbox_auto';
  }
  return 'admin_manual';
}

export async function getRefundMode(): Promise<RefundMode> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc('get_refund_mode');
  if (error || data !== 'admin_manual') {
    return 'sandbox_auto';
  }
  return 'admin_manual';
}

export async function getReceiptById(
  paymentId: string
): Promise<ReceiptData | null> {
  if (!UUID_REGEX.test(paymentId)) {
    return null;
  }

  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc('get_receipt', {
    p_payment_id: paymentId,
  });

  if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
    return null;
  }

  const r = data as Record<string, unknown>;
  const numOrNull = (val: unknown): number | null =>
    typeof val === 'number' && Number.isFinite(val) ? val : null;
  const strOrNull = (val: unknown): string | null =>
    typeof val === 'string' && val.length > 0 ? val : null;

  return {
    paymentId: String(r.payment_id ?? paymentId),
    paymentReference: String(r.payment_reference ?? ''),
    purpose: (r.purpose as PaymentPurpose) ?? 'host_escrow',
    paymentKind: strOrNull(r.payment_kind),
    direction: r.direction === 'out' ? 'out' : 'in',
    amount: Number(r.amount ?? 0),
    currency: String(r.currency ?? 'BDT'),
    status: (r.status as PaymentStatus) ?? 'initiated',
    paidAt: strOrNull(r.paid_at),
    createdAt: String(r.created_at ?? ''),
    gateway: (r.gateway as PaymentGateway) ?? 'sslcommerz',
    maskedTrxId: strOrNull(r.masked_trx_id),
    milestoneId: strOrNull(r.milestone_id),
    milestoneTitle: strOrNull(r.milestone_title),
    milestoneSequence: numOrNull(r.milestone_sequence),
    milestoneType: (strOrNull(r.milestone_type) as MilestoneType | null) ?? null,
    track: (strOrNull(r.track) as EscrowTrack | null) ?? null,
    eventTitle: strOrNull(r.event_title),
    bookingReference: strOrNull(r.booking_reference),
    planCode: strOrNull(r.plan_code),
    planNameEn: strOrNull(r.plan_name_en),
    planNameBn: strOrNull(r.plan_name_bn),
    billingCycle: strOrNull(r.billing_cycle),
    payoutMode: strOrNull(r.payout_mode),
    refundMode: strOrNull(r.refund_mode),
    originalPaymentReference: strOrNull(r.original_payment_reference),
    refundReason: strOrNull(r.refund_reason),
    fromLabel: String(r.from_label ?? 'PlanKori'),
    toLabel: String(r.to_label ?? 'PlanKori'),
    showCommission: Boolean(r.show_commission),
    grossAmount: numOrNull(r.gross_amount),
    commissionRatePct: numOrNull(r.commission_rate_pct),
    commissionAmount: numOrNull(r.commission_amount),
    netPayoutAmount: numOrNull(r.net_payout_amount),
  };
}

function mapPaymentLedgerRow(row: {
  id: string;
  payment_reference: string;
  purpose: PaymentPurpose;
  direction: string;
  gateway: PaymentGateway;
  amount: number;
  currency: string;
  status: PaymentStatus;
  masked_trx_id: string | null;
  milestone_id: string | null;
  subscription_id: string | null;
  event_id: string | null;
  booking_id: string | null;
  event_title: string | null;
  booking_reference: string | null;
  milestone_title: string | null;
  milestone_sequence: number | null;
  track: EscrowTrack | null;
  viewer_side: string;
  counterpart_label: string;
  gross_amount: number | null;
  commission_amount: number | null;
  net_payout_amount: number | null;
  payout_mode: string | null;
  paid_at: string | null;
  created_at: string;
  refunded_total: number;
  payment_kind: string | null;
  refund_mode: string | null;
  original_payment_reference: string | null;
}): PaymentLedgerItem {
  return {
    id: row.id,
    paymentReference: row.payment_reference,
    purpose: row.purpose,
    paymentKind: row.payment_kind,
    direction: row.direction === 'out' ? 'out' : 'in',
    gateway: row.gateway,
    amount: Number(row.amount),
    currency: row.currency,
    status: row.status,
    maskedTrxId: row.masked_trx_id,
    milestoneId: row.milestone_id,
    subscriptionId: row.subscription_id,
    eventId: row.event_id,
    bookingId: row.booking_id,
    eventTitle: row.event_title,
    bookingReference: row.booking_reference,
    milestoneTitle: row.milestone_title,
    milestoneSequence: row.milestone_sequence,
    track: row.track,
    viewerSide: row.viewer_side,
    counterpartLabel: row.counterpart_label,
    grossAmount: row.gross_amount !== null ? Number(row.gross_amount) : null,
    commissionAmount:
      row.commission_amount !== null ? Number(row.commission_amount) : null,
    netPayoutAmount:
      row.net_payout_amount !== null ? Number(row.net_payout_amount) : null,
    payoutMode: row.payout_mode,
    refundMode: row.refund_mode,
    refundedTotal: Number(row.refunded_total ?? 0),
    originalPaymentReference: row.original_payment_reference,
    paidAt: row.paid_at,
    createdAt: row.created_at,
  };
}

function mapMilestoneLedgerRow(row: {
  id: string;
  track: EscrowTrack;
  event_id: string;
  bid_id: string | null;
  booking_id: string | null;
  viewer_side: string;
  milestone_type: MilestoneType;
  title: string;
  sequence_order: number;
  percentage: number;
  gross_amount: number;
  commission_rate_pct: number | null;
  commission_amount: number | null;
  net_payout_amount: number | null;
  refunded_amount: number;
  due_date: string;
  status: MilestoneStatus;
  funded_at: string | null;
  funded_payment_id: string | null;
  release_requested_at: string | null;
  auto_approve_after: string | null;
  approved_at: string | null;
  auto_approved: boolean;
  released_at: string | null;
  payout_payment_id: string | null;
  event_title: string;
  booking_reference: string | null;
  counterpart_label: string;
  created_at: string;
  retained_amount: number;
  retained_commission_amount: number;
  retained_net_payout_amount: number;
  cancelled_at: string | null;
}): MilestoneLedgerItem {
  return {
    id: row.id,
    track: row.track,
    eventId: row.event_id,
    bidId: row.bid_id,
    bookingId: row.booking_id,
    viewerSide: row.viewer_side,
    milestoneType: row.milestone_type,
    title: row.title,
    sequenceOrder: row.sequence_order,
    percentage: Number(row.percentage),
    grossAmount: Number(row.gross_amount),
    commissionRatePct:
      row.commission_rate_pct !== null ? Number(row.commission_rate_pct) : null,
    commissionAmount:
      row.commission_amount !== null ? Number(row.commission_amount) : null,
    netPayoutAmount:
      row.net_payout_amount !== null ? Number(row.net_payout_amount) : null,
    refundedAmount: Number(row.refunded_amount ?? 0),
    retainedAmount: Number(row.retained_amount ?? 0),
    retainedCommissionAmount:
      row.retained_commission_amount !== null
        ? Number(row.retained_commission_amount)
        : null,
    retainedNetPayoutAmount:
      row.retained_net_payout_amount !== null
        ? Number(row.retained_net_payout_amount)
        : null,
    cancelledAt: row.cancelled_at,
    dueDate: row.due_date,
    status: row.status,
    fundedAt: row.funded_at,
    fundedPaymentId: row.funded_payment_id,
    releaseRequestedAt: row.release_requested_at,
    autoApproveAfter: row.auto_approve_after,
    approvedAt: row.approved_at,
    autoApproved: Boolean(row.auto_approved),
    releasedAt: row.released_at,
    payoutPaymentId: row.payout_payment_id,
    eventTitle: row.event_title,
    bookingReference: row.booking_reference,
    counterpartLabel: row.counterpart_label,
    createdAt: row.created_at,
  };
}

export async function getHostPaymentsLedger(
  userId: string,
  filters: ParsedLedgerSearchParams
): Promise<HostPaymentsLedgerData> {
  const supabase = await createServerSupabase();
  const [payoutMode, refundMode] = await Promise.all([
    getPayoutMode(),
    getRefundMode(),
  ]);

  const fromIso = filters.from ? dhakaDateStartToIso(filters.from) : null;
  const toExclusiveIso = filters.to
    ? dhakaDateStartToIso(addDaysToDhakaDate(filters.to, 1))
    : null;

  let payQuery = supabase
    .from('my_payment_ledger')
    .select(MY_PAYMENT_LEDGER_COLUMNS, { count: 'exact' })
    .in('purpose', ['host_escrow', 'refund', 'subscription']);

  if (filters.eventId) {
    payQuery = payQuery.eq('event_id', filters.eventId);
  }
  if (
    filters.status &&
    ['initiated', 'processing', 'succeeded', 'failed', 'cancelled', 'refunded'].includes(
      filters.status
    )
  ) {
    payQuery = payQuery.eq('status', filters.status as PaymentStatus);
  }
  if (fromIso) {
    payQuery = payQuery.gte('created_at', fromIso);
  }
  if (toExclusiveIso) {
    payQuery = payQuery.lt('created_at', toExclusiveIso);
  }

  const offset = (filters.page - 1) * LEDGER_PAGE_SIZE;

  const [msRes, payRes, refundsRes, eventsRes] = await Promise.all([
    supabase
      .from('my_escrow_milestones_ledger')
      .select(MY_MILESTONE_LEDGER_COLUMNS)
      .eq('track', 'host_to_company')
      .eq('viewer_side', 'payer')
      .order('created_at', { ascending: false })
      .order('sequence_order', { ascending: true }),
    payQuery
      .order('created_at', { ascending: false })
      .range(offset, offset + LEDGER_PAGE_SIZE - 1),
    supabase
      .from('my_payment_ledger')
      .select(MY_PAYMENT_LEDGER_COLUMNS)
      .eq('purpose', 'refund')
      .order('created_at', { ascending: false })
      .limit(50),
    supabase
      .from('events')
      .select('id, title')
      .eq('host_id', userId)
      .is('deleted_at', null)
      .in('status', ['awarded', 'in_progress', 'completed', 'disputed', 'cancelled'])
      .order('created_at', { ascending: false }),
  ]);

  if (msRes.error || payRes.error || refundsRes.error || eventsRes.error) {
    console.error('[payments:getHostPaymentsLedger] query failed', {
      ms: Boolean(msRes.error),
      pay: Boolean(payRes.error),
      refunds: Boolean(refundsRes.error),
      events: Boolean(eventsRes.error),
    });
    throw new Error('Failed to load host payments ledger');
  }

  const allMilestones = (msRes.data ?? []).map(mapMilestoneLedgerRow);
  const totals = computeHostLedgerTotals(allMilestones);

  const filteredMilestones = allMilestones.filter((m) => {
    if (filters.eventId && m.eventId !== filters.eventId) return false;
    if (
      filters.status &&
      [
        'pending',
        'funded',
        'release_requested',
        'approved_for_release',
        'released',
        'disputed',
        'refunded',
        'cancelled',
      ].includes(filters.status) &&
      m.status !== filters.status
    ) {
      return false;
    }
    return true;
  });

  const grouped = new Map<
    string,
    { eventId: string; eventTitle: string; milestones: MilestoneLedgerItem[] }
  >();
  for (const m of filteredMilestones) {
    const existing = grouped.get(m.eventId);
    if (existing) {
      existing.milestones.push(m);
    } else {
      grouped.set(m.eventId, {
        eventId: m.eventId,
        eventTitle: m.eventTitle,
        milestones: [m],
      });
    }
  }
  for (const group of grouped.values()) {
    group.milestones.sort((a, b) => a.sequenceOrder - b.sequenceOrder);
  }

  const totalCount = payRes.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / LEDGER_PAGE_SIZE));

  return {
    totals,
    payments: (payRes.data ?? []).map(mapPaymentLedgerRow),
    refunds: (refundsRes.data ?? []).map(mapPaymentLedgerRow),
    paymentsTotalCount: totalCount,
    page: Math.min(filters.page, totalPages),
    totalPages,
    milestonesByEvent: Array.from(grouped.values()),
    eventOptions: (eventsRes.data ?? []).map((e) => ({
      id: e.id,
      title: e.title,
    })),
    payoutMode,
    refundMode,
  };
}

export async function getCompanyPaymentsLedger(
  filters: ParsedLedgerSearchParams
): Promise<CompanyPaymentsLedgerData> {
  const supabase = await createServerSupabase();
  const [payoutMode, refundMode] = await Promise.all([
    getPayoutMode(),
    getRefundMode(),
  ]);

  const offset = (filters.page - 1) * LEDGER_PAGE_SIZE;

  const [incomingMsRes, outgoingMsRes, payoutsRes, outgoingPayRes, refundsRes] =
    await Promise.all([
      supabase
        .from('my_escrow_milestones_ledger')
        .select(MY_MILESTONE_LEDGER_COLUMNS)
        .eq('track', 'host_to_company')
        .eq('viewer_side', 'payee')
        .order('created_at', { ascending: false })
        .order('sequence_order', { ascending: true }),
      supabase
        .from('my_escrow_milestones_ledger')
        .select(MY_MILESTONE_LEDGER_COLUMNS)
        .eq('track', 'company_to_vendor')
        .eq('viewer_side', 'payer'),
      supabase
        .from('my_payment_ledger')
        .select(MY_PAYMENT_LEDGER_COLUMNS)
        .eq('purpose', 'payout')
        .order('created_at', { ascending: false })
        .limit(50),
      supabase
        .from('my_payment_ledger')
        .select(MY_PAYMENT_LEDGER_COLUMNS, { count: 'exact' })
        .in('purpose', ['vendor_escrow', 'refund'])
        .order('created_at', { ascending: false })
        .range(offset, offset + LEDGER_PAGE_SIZE - 1),
      supabase
        .from('my_payment_ledger')
        .select(MY_PAYMENT_LEDGER_COLUMNS)
        .eq('purpose', 'refund')
        .order('created_at', { ascending: false })
        .limit(50),
    ]);

  const incomingMilestones = (incomingMsRes.data ?? []).map(
    mapMilestoneLedgerRow
  );
  const outgoingMilestones = (outgoingMsRes.data ?? []).map(
    mapMilestoneLedgerRow
  );
  const incomingPayouts = (payoutsRes.data ?? []).map(mapPaymentLedgerRow);
  const payoutStatusByMilestone = new Map(
    incomingPayouts
      .filter((p) => p.milestoneId)
      .map((p) => [p.milestoneId as string, p.status])
  );

  const incomingTotals = computePayeeLedgerTotals(
    incomingMilestones.map((m) => ({
      status: m.status,
      grossAmount: m.grossAmount,
      commissionAmount: m.commissionAmount ?? 0,
      netPayoutAmount: m.netPayoutAmount ?? 0,
      retainedAmount: m.retainedAmount,
      retainedCommissionAmount: m.retainedCommissionAmount,
      retainedNetPayoutAmount: m.retainedNetPayoutAmount,
      retentionPayoutStatus: payoutStatusByMilestone.get(m.id) ?? null,
    }))
  );

  const outgoingTotals = computeHostLedgerTotals(outgoingMilestones);
  const totalCount = outgoingPayRes.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / LEDGER_PAGE_SIZE));

  return {
    incomingTotals,
    outgoingTotals,
    incomingMilestones,
    incomingPayouts,
    outgoingPayments: (outgoingPayRes.data ?? []).map(mapPaymentLedgerRow),
    refunds: (refundsRes.data ?? []).map(mapPaymentLedgerRow),
    outgoingPaymentsTotalCount: totalCount,
    page: Math.min(filters.page, totalPages),
    totalPages,
    payoutMode,
    refundMode,
  };
}

export async function getVendorPaymentsLedger(
  filters: ParsedLedgerSearchParams
): Promise<VendorPaymentsLedgerData> {
  const supabase = await createServerSupabase();
  const [payoutMode, refundMode] = await Promise.all([
    getPayoutMode(),
    getRefundMode(),
  ]);

  const offset = (filters.page - 1) * LEDGER_PAGE_SIZE;

  const [msRes, payoutsRes] = await Promise.all([
    supabase
      .from('my_escrow_milestones_ledger')
      .select(MY_MILESTONE_LEDGER_COLUMNS)
      .eq('track', 'company_to_vendor')
      .eq('viewer_side', 'payee')
      .order('created_at', { ascending: false })
      .order('sequence_order', { ascending: true }),
    supabase
      .from('my_payment_ledger')
      .select(MY_PAYMENT_LEDGER_COLUMNS, { count: 'exact' })
      .eq('purpose', 'payout')
      .order('created_at', { ascending: false })
      .range(offset, offset + LEDGER_PAGE_SIZE - 1),
  ]);

  const milestones = (msRes.data ?? []).map(mapMilestoneLedgerRow);
  const payouts = (payoutsRes.data ?? []).map(mapPaymentLedgerRow);
  const payoutStatusByMilestone = new Map(
    payouts
      .filter((p) => p.milestoneId)
      .map((p) => [p.milestoneId as string, p.status])
  );

  const totals = computePayeeLedgerTotals(
    milestones.map((m) => ({
      status: m.status,
      grossAmount: m.grossAmount,
      commissionAmount: m.commissionAmount ?? 0,
      netPayoutAmount: m.netPayoutAmount ?? 0,
      retainedAmount: m.retainedAmount,
      retainedCommissionAmount: m.retainedCommissionAmount,
      retainedNetPayoutAmount: m.retainedNetPayoutAmount,
      retentionPayoutStatus: payoutStatusByMilestone.get(m.id) ?? null,
    }))
  );

  const totalCount = payoutsRes.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / LEDGER_PAGE_SIZE));

  return {
    totals,
    milestones,
    payouts,
    payoutsTotalCount: totalCount,
    page: Math.min(filters.page, totalPages),
    totalPages,
    payoutMode,
    refundMode,
  };
}

export async function getHostEscrowProtectedTotal(
  userId: string
): Promise<number> {
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from('escrow_milestones')
    .select('status, gross_amount, refunded_amount, retained_amount')
    .eq('track', 'host_to_company')
    .eq('payer_id', userId)
    .in('status', [
      'funded',
      'release_requested',
      'approved_for_release',
      'disputed',
    ]);

  const totals = computeHostLedgerTotals(
    (data ?? []).map((row) => ({
      status: row.status,
      grossAmount: Number(row.gross_amount),
      refundedAmount: Number(row.refunded_amount ?? 0),
      retainedAmount: Number(row.retained_amount ?? 0),
    }))
  );
  return totals.inEscrowBdt;
}

export async function getCompanyNetPayoutsTotal(
  userId: string
): Promise<number> {
  const supabase = await createServerSupabase();
  const [msRes, payoutRes] = await Promise.all([
    supabase
      .from('escrow_milestones')
      .select(
        'id, status, gross_amount, commission_amount, net_payout_amount, retained_amount, retained_commission_amount, retained_net_payout_amount'
      )
      .eq('track', 'host_to_company')
      .eq('payee_id', userId)
      .in('status', ['released', 'refunded']),
    supabase
      .from('payments')
      .select('milestone_id, status')
      .eq('payer_id', userId)
      .eq('purpose', 'payout'),
  ]);

  const payoutStatusMap = new Map(
    (payoutRes.data ?? [])
      .filter((p) => p.milestone_id)
      .map((p) => [p.milestone_id as string, p.status])
  );

  const totals = computePayeeLedgerTotals(
    (msRes.data ?? []).map((row) => ({
      status: row.status,
      grossAmount: Number(row.gross_amount),
      commissionAmount: Number(row.commission_amount),
      netPayoutAmount: Number(row.net_payout_amount),
      retainedAmount: Number(row.retained_amount ?? 0),
      retainedCommissionAmount: Number(row.retained_commission_amount ?? 0),
      retainedNetPayoutAmount: Number(row.retained_net_payout_amount ?? 0),
      retentionPayoutStatus: payoutStatusMap.get(row.id) ?? null,
    }))
  );
  return totals.releasedNetBdt;
}

export async function getVendorPendingReleasesTotal(
  userId: string
): Promise<number> {
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from('escrow_milestones')
    .select('status, gross_amount, commission_amount, net_payout_amount')
    .eq('track', 'company_to_vendor')
    .eq('payee_id', userId)
    .in('status', ['funded', 'release_requested', 'approved_for_release']);

  const totals = computePayeeLedgerTotals(
    (data ?? []).map((row) => ({
      status: row.status,
      grossAmount: Number(row.gross_amount),
      commissionAmount: Number(row.commission_amount),
      netPayoutAmount: Number(row.net_payout_amount),
    }))
  );
  return totals.pendingReleaseNetBdt;
}

export interface ContractSettlementLinkItem {
  id: string;
  paymentReference: string;
  purpose: PaymentPurpose;
  paymentKind: string | null;
  status: PaymentStatus;
  amount: number;
  milestoneId: string | null;
}

export async function getContractSettlementLinks(
  milestoneIds: readonly string[]
): Promise<ContractSettlementLinkItem[]> {
  if (milestoneIds.length === 0) {
    return [];
  }
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from('my_payment_ledger')
    .select(
      'id, payment_reference, purpose, payment_kind, status, amount, milestone_id'
    )
    .in('milestone_id', [...milestoneIds])
    .in('purpose', ['refund', 'payout'])
    .order('created_at', { ascending: false });

  return (data ?? []).map((r) => ({
    id: r.id,
    paymentReference: r.payment_reference,
    purpose: r.purpose,
    paymentKind: r.payment_kind,
    status: r.status,
    amount: Number(r.amount),
    milestoneId: r.milestone_id,
  }));
}
