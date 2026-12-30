import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type {
  BookingStatus,
  EscrowTrack,
  EventStatus,
  MilestoneStatus,
  MilestoneType,
  PaymentGateway,
  PaymentStatus,
} from '@/lib/supabase/database.types';
import { getTodayInDhaka } from '@/lib/utils/date';

export const GATEWAY_TIMEOUT_MS = 6_000;

export const GATEWAY_NEUTRAL_PLACEHOLDERS = {
  name: 'PlanKori Customer',
  email: 'billing@plankori.local',
  address: 'Dhaka, Bangladesh',
  city: 'Dhaka',
  postcode: '1000',
  country: 'Bangladesh',
  phone: '01000000000',
} as const;

const PAYMENT_REF_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Generates a unique merchant payment reference of the form `PKP-YYYYMMDD-XXXXXXXX`
 * (21 chars, always <= 30 chars for SSLCommerz `tran_id`).
 */
export function generatePaymentReference(now: Date = new Date()): string {
  const datePart = getTodayInDhaka(now).replaceAll('-', '');
  const bytes = randomBytes(8);
  let suffix = '';
  for (let i = 0; i < 8; i += 1) {
    const byte = bytes[i] ?? 0;
    suffix += PAYMENT_REF_CHARS[byte % PAYMENT_REF_CHARS.length] ?? 'X';
  }
  return `PKP-${datePart}-${suffix}`;
}

/**
 * Parses a numeric/string BDT amount into exact integer paisa (rejects > 2 decimals or negatives).
 */
export function parseAmountToPaisa(value: unknown): bigint | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) {
      return null;
    }
    const fixed = value.toFixed(6);
    const trimmed = fixed.replace(/0+$/, '').replace(/\.$/, '');
    return parseAmountToPaisa(trimmed);
  }
  if (typeof value !== 'string') {
    return null;
  }
  const normalized = value.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) {
    return null;
  }
  const [intPart = '0', decPart = ''] = normalized.split('.');
  const paddedDec = decPart.padEnd(2, '0');
  return BigInt(intPart) * 100n + BigInt(paddedDec);
}

/**
 * Formats a BDT amount as an exact 2-decimal string without floating-point drift.
 */
export function formatGatewayAmount(amount: number | string): string {
  const paisa = parseAmountToPaisa(amount);
  if (paisa === null || paisa <= 0n) {
    throw new Error('Gateway amount must be a positive 2-decimal BDT amount');
  }
  const whole = paisa / 100n;
  const frac = (paisa % 100n).toString().padStart(2, '0');
  return `${whole.toString()}.${frac}`;
}

export function amountsMatchExact(a: unknown, b: unknown): boolean {
  const pa = parseAmountToPaisa(a);
  const pb = parseAmountToPaisa(b);
  return pa !== null && pb !== null && pa === pb;
}

export function md5Hex(input: string): string {
  return createHash('md5').update(input, 'utf8').digest('hex');
}

/**
 * Official SSLCommerz `SSLCOMMERZ_hash_verify` signature computation:
 * explodes `verify_key` by `,`, adds `store_passwd = md5(storePassword)`,
 * sorts keys ASCII-alphabetically (`ksort`), builds `k=v&...`, and returns MD5 hex.
 */
export function computeSslcommerzSignature(
  payload: Record<string, string | undefined>,
  verifyKey: string,
  storePassword: string
): string {
  const keys = verifyKey
    .split(',')
    .map((k) => k.trim())
    .filter((k) => k.length > 0 && k !== 'store_passwd');

  const pairs = new Map<string, string>();
  for (const key of keys) {
    const raw = payload[key];
    pairs.set(key, typeof raw === 'string' ? raw.trim() : '');
  }
  pairs.set('store_passwd', md5Hex(storePassword));

  const sortedKeys = Array.from(pairs.keys()).sort();
  const hashString = sortedKeys
    .map((key) => `${key}=${pairs.get(key) ?? ''}`)
    .join('&');

  return md5Hex(hashString);
}

export function verifySslcommerzSignature(
  payload: Record<string, string | undefined>,
  storePassword: string
): boolean {
  const verifySign = payload.verify_sign?.trim().toLowerCase();
  const verifyKey = payload.verify_key?.trim();
  if (!verifySign || !verifyKey || !/^[a-f0-9]{32}$/.test(verifySign)) {
    return false;
  }

  const expected = computeSslcommerzSignature(
    payload,
    verifyKey,
    storePassword
  ).toLowerCase();

  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(verifySign, 'utf8');
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

const SSLCOMMERZ_PAYLOAD_WHITELIST = [
  'tran_id',
  'val_id',
  'status',
  'amount',
  'currency',
  'bank_tran_id',
  'tran_date',
  'risk_level',
  'store_amount',
] as const;

const BKASH_PAYLOAD_WHITELIST = [
  'paymentID',
  'trxID',
  'transactionStatus',
  'amount',
  'currency',
  'merchantInvoiceNumber',
  'paymentExecuteTime',
] as const;

/**
 * Strips all non-whitelisted fields (card numbers, issuers, customer PII, tokens)
 * before storing `gateway_raw_payload` in PostgreSQL.
 */
export function whitelistGatewayPayload(
  gateway: 'sslcommerz' | 'bkash',
  raw: Record<string, unknown> | null | undefined
): Record<string, string | number | boolean> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }

  const allowedKeys =
    gateway === 'sslcommerz'
      ? SSLCOMMERZ_PAYLOAD_WHITELIST
      : BKASH_PAYLOAD_WHITELIST;

  const result: Record<string, string | number | boolean> = {};
  for (const key of allowedKeys) {
    const val = raw[key];
    if (
      typeof val === 'string' ||
      (typeof val === 'number' && Number.isFinite(val)) ||
      typeof val === 'boolean'
    ) {
      result[key] = val;
    }
  }
  return result;
}

export type CheckoutGateway = Extract<PaymentGateway, 'sslcommerz' | 'bkash'>;

export function parseEnabledGateways(raw?: string): CheckoutGateway[] {
  if (!raw || raw.trim() === '') {
    return ['sslcommerz', 'bkash'];
  }
  const tokens = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is CheckoutGateway => s === 'sslcommerz' || s === 'bkash');
  return Array.from(new Set(tokens));
}

export interface AvailableGateways {
  sslcommerz: boolean;
  bkash: boolean;
}

export function getAvailableGatewaysFromEnv(env: {
  PAYMENT_GATEWAYS_ENABLED?: string;
  SSLCOMMERZ_STORE_ID?: string;
  SSLCOMMERZ_STORE_PASSWORD?: string;
  BKASH_APP_KEY?: string;
  BKASH_APP_SECRET?: string;
  BKASH_USERNAME?: string;
  BKASH_PASSWORD?: string;
  BKASH_BASE_URL?: string;
  GATEWAY_MOCK_BASE_URL?: string;
}): AvailableGateways {
  const enabled = parseEnabledGateways(env.PAYMENT_GATEWAYS_ENABLED);
  const hasMock = Boolean(env.GATEWAY_MOCK_BASE_URL?.trim());

  const sslcommerzConfigured = Boolean(
    env.SSLCOMMERZ_STORE_ID?.trim() && env.SSLCOMMERZ_STORE_PASSWORD?.trim()
  );
  const bkashConfigured = Boolean(
    env.BKASH_APP_KEY?.trim() &&
      env.BKASH_APP_SECRET?.trim() &&
      env.BKASH_USERNAME?.trim() &&
      env.BKASH_PASSWORD?.trim() &&
      (hasMock || env.BKASH_BASE_URL?.trim())
  );

  return {
    sslcommerz: enabled.includes('sslcommerz') && sslcommerzConfigured,
    bkash: enabled.includes('bkash') && bkashConfigured,
  };
}

const EARLIER_FUNDED_STATUSES = new Set<MilestoneStatus>([
  'funded',
  'release_requested',
  'approved_for_release',
  'released',
]);

export function isTrack1ContractFundable(
  eventStatus: string | null | undefined,
  bidStatus: string | null | undefined
): boolean {
  return (
    (eventStatus === 'awarded' || eventStatus === 'in_progress') &&
    bidStatus === 'accepted'
  );
}

export function isTrack2ContractFundable(
  bookingStatus: string | null | undefined
): boolean {
  return (
    bookingStatus === 'pending_advance' ||
    bookingStatus === 'confirmed' ||
    bookingStatus === 'in_delivery' ||
    bookingStatus === 'delivered'
  );
}

export interface MilestoneSequenceInput {
  id: string;
  sequenceOrder: number;
  status: MilestoneStatus;
}

export interface MilestonePayEligibility {
  payable: boolean;
  reason?: 'not_pending' | 'earlier_unpaid' | 'contract_unfundable';
}

export function getMilestonePayEligibility(
  target: MilestoneSequenceInput,
  allMilestones: readonly MilestoneSequenceInput[],
  contractFundable: boolean
): MilestonePayEligibility {
  if (target.status !== 'pending') {
    return { payable: false, reason: 'not_pending' };
  }
  if (!contractFundable) {
    return { payable: false, reason: 'contract_unfundable' };
  }
  const hasUnfundedEarlier = allMilestones.some(
    (m) =>
      m.sequenceOrder < target.sequenceOrder &&
      !EARLIER_FUNDED_STATUSES.has(m.status)
  );
  if (hasUnfundedEarlier) {
    return { payable: false, reason: 'earlier_unpaid' };
  }
  return { payable: true };
}

export function getNextPayableMilestoneId(
  allMilestones: readonly MilestoneSequenceInput[],
  contractFundable: boolean
): string | null {
  if (!contractFundable) {
    return null;
  }
  const sorted = [...allMilestones].sort(
    (a, b) => a.sequenceOrder - b.sequenceOrder
  );
  for (const ms of sorted) {
    const res = getMilestonePayEligibility(ms, sorted, contractFundable);
    if (res.payable) {
      return ms.id;
    }
  }
  return null;
}

export function getSubscriptionCheckoutPrice(
  plan: { priceMonthlyBdt: number; priceAnnualBdt: number },
  cycle: 'monthly' | 'annual'
): number {
  if (cycle === 'annual') {
    return plan.priceAnnualBdt > 0
      ? plan.priceAnnualBdt
      : plan.priceMonthlyBdt * 10;
  }
  return plan.priceMonthlyBdt;
}

export type PaymentResultDisplayState =
  | 'confirming'
  | 'succeeded'
  | 'late_conflict_refund'
  | 'failed'
  | 'cancelled'
  | 'still_confirming';

export function mapPaymentResultState(input: {
  status: PaymentStatus;
  timedOut: boolean;
  reconciled: boolean;
  hasLateConflictRefund?: boolean;
}): PaymentResultDisplayState {
  if (input.status === 'succeeded') {
    return input.hasLateConflictRefund ? 'late_conflict_refund' : 'succeeded';
  }
  if (input.status === 'refunded') {
    return 'late_conflict_refund';
  }
  if (input.status === 'failed') {
    return 'failed';
  }
  if (input.status === 'cancelled') {
    return 'cancelled';
  }
  if (input.timedOut && input.reconciled) {
    return 'still_confirming';
  }
  return 'confirming';
}

export type PayoutMode = 'sandbox_auto' | 'admin_manual';

export type ReleaseEligibilityReason =
  | 'not_funded'
  | 'already_requested'
  | 'already_approved'
  | 'already_released'
  | 'not_deliverable_booking'
  | 'not_deliverable_event'
  | 'contract_inactive';

export interface MilestoneReleaseEligibility {
  canRequest: boolean;
  reason?: ReleaseEligibilityReason;
}

export function getMilestoneReleaseEligibility(input: {
  track: EscrowTrack;
  milestoneType: MilestoneType;
  status: MilestoneStatus;
  bookingStatus?: BookingStatus | null;
  eventStatus?: EventStatus | null;
  eventReadyForCompletionAt?: string | null;
}): MilestoneReleaseEligibility {
  if (input.status === 'pending') {
    return { canRequest: false, reason: 'not_funded' };
  }
  if (input.status === 'release_requested') {
    return { canRequest: false, reason: 'already_requested' };
  }
  if (input.status === 'approved_for_release') {
    return { canRequest: false, reason: 'already_approved' };
  }
  if (input.status === 'released') {
    return { canRequest: false, reason: 'already_released' };
  }
  if (input.status !== 'funded') {
    return { canRequest: false, reason: 'contract_inactive' };
  }

  if (input.track === 'host_to_company') {
    if (input.eventStatus !== 'awarded' && input.eventStatus !== 'in_progress') {
      return { canRequest: false, reason: 'contract_inactive' };
    }
    if (
      input.milestoneType === 'final' &&
      (input.eventStatus !== 'in_progress' || !input.eventReadyForCompletionAt)
    ) {
      return { canRequest: false, reason: 'not_deliverable_event' };
    }
    return { canRequest: true };
  }

  if (
    input.bookingStatus !== 'confirmed' &&
    input.bookingStatus !== 'in_delivery' &&
    input.bookingStatus !== 'delivered'
  ) {
    return { canRequest: false, reason: 'contract_inactive' };
  }
  if (input.milestoneType === 'final' && input.bookingStatus !== 'delivered') {
    return { canRequest: false, reason: 'not_deliverable_booking' };
  }
  return { canRequest: true };
}

const AUTO_APPROVE_WINDOW_MS = 72 * 60 * 60 * 1000;

/**
 * Sets `auto_approve_after = requested_at + 72h` ONLY when the request is made
 * on or after the service/event date in `Asia/Dhaka` (`YYYY-MM-DD`).
 */
export function computeAutoApproveAfter(
  requestedAtIso: string,
  serviceOrEventDateYmd: string
): string | null {
  const requestedMs = Date.parse(requestedAtIso);
  if (Number.isNaN(requestedMs) || !/^\d{4}-\d{2}-\d{2}$/.test(serviceOrEventDateYmd)) {
    return null;
  }
  const requestedDhakaDate = getTodayInDhaka(new Date(requestedMs));
  if (requestedDhakaDate < serviceOrEventDateYmd) {
    return null;
  }
  return new Date(requestedMs + AUTO_APPROVE_WINDOW_MS).toISOString();
}

export function getSettlementResultState(payoutMode: PayoutMode): {
  nextMilestoneStatus: 'released' | 'approved_for_release';
  createsPayoutImmediately: boolean;
  payoutMetadataMode: 'sandbox_simulated' | null;
} {
  if (payoutMode === 'admin_manual') {
    return {
      nextMilestoneStatus: 'approved_for_release',
      createsPayoutImmediately: false,
      payoutMetadataMode: null,
    };
  }
  return {
    nextMilestoneStatus: 'released',
    createsPayoutImmediately: true,
    payoutMetadataMode: 'sandbox_simulated',
  };
}

export function maskGatewayTransactionId(
  trxId: string | null | undefined
): string | null {
  if (!trxId) {
    return null;
  }
  const trimmed = trxId.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length <= 4) {
    return '****';
  }
  return `****${trimmed.slice(-4)}`;
}

function toPaisa(amount: number | null | undefined): number {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    return 0;
  }
  return Math.round(amount * 100);
}

function fromPaisa(paisa: number): number {
  return Math.round(paisa) / 100;
}

export function computeHostLedgerTotals(
  milestones: ReadonlyArray<{
    status: MilestoneStatus;
    grossAmount: number;
    refundedAmount?: number | null;
    retainedAmount?: number | null;
  }>
): {
  paidBdt: number;
  inEscrowBdt: number;
  releasedBdt: number;
  refundedBdt: number;
  retainedBdt: number;
} {
  let inEscrowPaisa = 0;
  let releasedPaisa = 0;
  let refundedPaisa = 0;
  let retainedPaisa = 0;

  for (const m of milestones) {
    const gross = toPaisa(m.grossAmount);
    const refunded = toPaisa(m.refundedAmount ?? 0);

    if (
      m.status === 'funded' ||
      m.status === 'release_requested' ||
      m.status === 'approved_for_release' ||
      m.status === 'disputed'
    ) {
      inEscrowPaisa += Math.max(gross - refunded, 0);
      if (refunded > 0) {
        refundedPaisa += refunded;
      }
    } else if (m.status === 'released') {
      releasedPaisa += gross;
    } else if (m.status === 'refunded') {
      // S11c: respect exact refundedAmount (including 0 for 1-6d 0% refund tier)
      const explicitRetained =
        m.retainedAmount !== undefined && m.retainedAmount !== null
          ? toPaisa(m.retainedAmount)
          : Math.max(gross - refunded, 0);
      refundedPaisa += refunded;
      retainedPaisa += Math.max(explicitRetained, 0);
    }
  }

  return {
    paidBdt: fromPaisa(
      inEscrowPaisa + releasedPaisa + refundedPaisa + retainedPaisa
    ),
    inEscrowBdt: fromPaisa(inEscrowPaisa),
    releasedBdt: fromPaisa(releasedPaisa),
    refundedBdt: fromPaisa(refundedPaisa),
    retainedBdt: fromPaisa(retainedPaisa),
  };
}

export function computePayeeLedgerTotals(
  milestones: ReadonlyArray<{
    status: MilestoneStatus;
    grossAmount: number;
    commissionAmount: number;
    netPayoutAmount: number;
    retainedAmount?: number | null;
    retainedCommissionAmount?: number | null;
    retainedNetPayoutAmount?: number | null;
    retentionPayoutStatus?: PaymentStatus | null;
  }>
): {
  releasedNetBdt: number;
  pendingReleaseNetBdt: number;
  totalCommissionBdt: number;
  releasedGrossBdt: number;
} {
  let releasedNetPaisa = 0;
  let pendingReleaseNetPaisa = 0;
  let totalCommissionPaisa = 0;
  let releasedGrossPaisa = 0;

  for (const m of milestones) {
    if (m.status === 'released') {
      releasedNetPaisa += toPaisa(m.netPayoutAmount);
      totalCommissionPaisa += toPaisa(m.commissionAmount);
      releasedGrossPaisa += toPaisa(m.grossAmount);
    } else if (
      m.status === 'funded' ||
      m.status === 'release_requested' ||
      m.status === 'approved_for_release'
    ) {
      pendingReleaseNetPaisa += toPaisa(m.netPayoutAmount);
    } else if (m.status === 'refunded') {
      const retainedNet = toPaisa(m.retainedNetPayoutAmount ?? 0);
      if (retainedNet > 0) {
        if (
          m.retentionPayoutStatus === 'initiated' ||
          m.retentionPayoutStatus === 'processing'
        ) {
          pendingReleaseNetPaisa += retainedNet;
        } else {
          releasedNetPaisa += retainedNet;
          totalCommissionPaisa += toPaisa(m.retainedCommissionAmount ?? 0);
          releasedGrossPaisa += toPaisa(m.retainedAmount ?? 0);
        }
      }
    }
  }

  return {
    releasedNetBdt: fromPaisa(releasedNetPaisa),
    pendingReleaseNetBdt: fromPaisa(pendingReleaseNetPaisa),
    totalCommissionBdt: fromPaisa(totalCommissionPaisa),
    releasedGrossBdt: fromPaisa(releasedGrossPaisa),
  };
}

const CONTACT_LIKE_REGEX = /(@|\+?\d[\d\s\-()]{6,}\d)/;

export function formatReceiptPartyLabel(input: {
  role: 'host' | 'company' | 'vendor' | 'platform';
  companyName?: string | null;
  vendorBusinessName?: string | null;
  hostFullName?: string | null;
  isPostAward?: boolean;
}): string {
  if (input.role === 'platform') {
    return 'PlanKori Escrow';
  }
  if (input.role === 'company') {
    const clean = input.companyName?.trim() ?? '';
    return clean && !CONTACT_LIKE_REGEX.test(clean) ? clean : 'Company';
  }
  if (input.role === 'vendor') {
    const clean = input.vendorBusinessName?.trim() ?? '';
    return clean && !CONTACT_LIKE_REGEX.test(clean) ? clean : 'Vendor';
  }
  if (!input.isPostAward) {
    return 'Host';
  }
  const firstName = (input.hostFullName ?? '').trim().split(/\s+/)[0] ?? '';
  if (!firstName || CONTACT_LIKE_REGEX.test(firstName)) {
    return 'Host';
  }
  return firstName;
}

export function formatRemainingAutoApproval(
  autoApproveAfterIso: string,
  nowMs: number = Date.now()
): { expired: boolean; hours: number; minutes: number } {
  const targetMs = Date.parse(autoApproveAfterIso);
  if (Number.isNaN(targetMs) || targetMs <= nowMs) {
    return { expired: true, hours: 0, minutes: 0 };
  }
  const diffMin = Math.floor((targetMs - nowMs) / 60_000);
  const hours = Math.floor(diffMin / 60);
  const minutes = diffMin % 60;
  return { expired: false, hours, minutes };
}

// ============================================================================
// Slice S11c: Cancellation Eligibility, Cascade Planning, Strikes & Refunds
// ============================================================================

export type RefundMode = 'sandbox_auto' | 'admin_manual';

export type CancellationTargetType =
  | 'event'
  | 'company_withdrawal'
  | 'booking';

export type CancellationBlockReason =
  | 'wrong_role'
  | 'invalid_status'
  | 'on_or_after_target_date'
  | 'pending_release'
  | 'disputed_milestone';

export interface CancellationEligibilityInput {
  targetType: CancellationTargetType;
  actorRole: 'host' | 'company' | 'vendor';
  status: EventStatus | BookingStatus;
  targetDateYmd: string;
  todayDhakaYmd?: string;
  milestoneStatuses: readonly MilestoneStatus[];
  cascadedBookingMilestoneStatuses?: readonly MilestoneStatus[];
}

export interface CancellationEligibilityResult {
  canCancel: boolean;
  daysBefore: number;
  isPayerCancel: boolean;
  willRecordStrike: boolean;
  blockedReasons: CancellationBlockReason[];
}

const MS_PER_DAY = 86_400_000;

function diffYmdDays(targetYmd: string, todayYmd: string): number {
  const [ty = 0, tm = 1, td = 1] = targetYmd.split('-').map(Number);
  const [cy = 0, cm = 1, cd = 1] = todayYmd.split('-').map(Number);
  const targetUtc = Date.UTC(ty, tm - 1, td);
  const todayUtc = Date.UTC(cy, cm - 1, cd);
  return Math.round((targetUtc - todayUtc) / MS_PER_DAY);
}

/**
 * Pure mirror of S11c D2 cancellation eligibility rules in `Asia/Dhaka`.
 */
export function evaluateCancellationEligibility(
  input: CancellationEligibilityInput
): CancellationEligibilityResult {
  const today = input.todayDhakaYmd ?? getTodayInDhaka();
  const daysBefore = diffYmdDays(input.targetDateYmd, today);
  const blocked: CancellationBlockReason[] = [];

  let isPayerCancel = true;
  let willRecordStrike = false;

  if (input.targetType === 'event') {
    if (input.actorRole !== 'host') {
      blocked.push('wrong_role');
    }
    if (input.status !== 'awarded' && input.status !== 'in_progress') {
      blocked.push('invalid_status');
    }
    if (daysBefore < 1) {
      blocked.push('on_or_after_target_date');
    }
    isPayerCancel = true;
    willRecordStrike = false;
  } else if (input.targetType === 'company_withdrawal') {
    if (input.actorRole !== 'company') {
      blocked.push('wrong_role');
    }
    if (input.status !== 'awarded' && input.status !== 'in_progress') {
      blocked.push('invalid_status');
    }
    if (daysBefore < 1) {
      blocked.push('on_or_after_target_date');
    }
    isPayerCancel = false;
    willRecordStrike = true;
  } else {
    if (input.actorRole === 'company') {
      isPayerCancel = true;
      willRecordStrike = false;
      if (input.status === 'pending_advance') {
        // Always allowed before advance funding (S8)
      } else if (input.status === 'confirmed') {
        if (daysBefore < 1) {
          blocked.push('on_or_after_target_date');
        }
      } else {
        blocked.push('invalid_status');
      }
    } else if (input.actorRole === 'vendor') {
      isPayerCancel = false;
      if (input.status === 'pending_advance') {
        willRecordStrike = false;
      } else if (
        input.status === 'confirmed' ||
        input.status === 'in_delivery'
      ) {
        // Vendors may cancel confirmed or in_delivery bookings any time (even on the day) with a strike
        willRecordStrike = true;
      } else {
        blocked.push('invalid_status');
      }
    } else {
      blocked.push('wrong_role');
    }
  }

  const allMs = [
    ...input.milestoneStatuses,
    ...(input.cascadedBookingMilestoneStatuses ?? []),
  ];
  if (
    allMs.some(
      (s) => s === 'release_requested' || s === 'approved_for_release'
    )
  ) {
    blocked.push('pending_release');
  }
  if (allMs.some((s) => s === 'disputed')) {
    blocked.push('disputed_milestone');
  }

  const uniqueReasons = Array.from(new Set(blocked));
  return {
    canCancel: uniqueReasons.length === 0,
    daysBefore,
    isPayerCancel,
    willRecordStrike,
    blockedReasons: uniqueReasons,
  };
}

export interface EventCascadePlan<T extends { status: BookingStatus }> {
  toCancel: T[];
  untouched: T[];
  alreadyCancelled: T[];
}

export function planEventCancellationCascade<
  T extends { status: BookingStatus },
>(bookings: readonly T[]): EventCascadePlan<T> {
  const toCancel: T[] = [];
  const untouched: T[] = [];
  const alreadyCancelled: T[] = [];

  for (const bk of bookings) {
    if (
      bk.status === 'pending_advance' ||
      bk.status === 'confirmed' ||
      bk.status === 'in_delivery'
    ) {
      toCancel.push(bk);
    } else if (bk.status === 'delivered' || bk.status === 'completed') {
      untouched.push(bk);
    } else if (bk.status === 'cancelled') {
      alreadyCancelled.push(bk);
    }
  }

  return { toCancel, untouched, alreadyCancelled };
}

export const STRIKE_WINDOW_DAYS = 90;
export const STRIKE_THRESHOLD_COUNT = 3;

export function countStrikesInWindow(
  strikeCreatedAtIsos: readonly string[],
  nowMs: number = Date.now(),
  windowDays: number = STRIKE_WINDOW_DAYS
): number {
  const cutoffMs = nowMs - windowDays * MS_PER_DAY;
  let count = 0;
  for (const iso of strikeCreatedAtIsos) {
    const ts = Date.parse(iso);
    if (!Number.isNaN(ts) && ts >= cutoffMs && ts <= nowMs) {
      count += 1;
    }
  }
  return count;
}

export function hasReachedStrikeThreshold(
  strikesInWindow: number,
  threshold: number = STRIKE_THRESHOLD_COUNT
): boolean {
  return strikesInWindow >= threshold;
}

export function computeLedgerRefundTotals(
  refundRows: ReadonlyArray<{
    status: PaymentStatus;
    amount: number;
  }>
): {
  settledRefundBdt: number;
  pendingRefundBdt: number;
  totalRefundBdt: number;
} {
  let settledPaisa = 0;
  let pendingPaisa = 0;

  for (const row of refundRows) {
    const amt = toPaisa(row.amount);
    if (row.status === 'succeeded') {
      settledPaisa += amt;
    } else if (row.status === 'initiated' || row.status === 'processing') {
      pendingPaisa += amt;
    }
  }

  return {
    settledRefundBdt: fromPaisa(settledPaisa),
    pendingRefundBdt: fromPaisa(pendingPaisa),
    totalRefundBdt: fromPaisa(settledPaisa + pendingPaisa),
  };
}

export function totalRefundedForPayment(
  originalPaymentId: string,
  refundRows: ReadonlyArray<{
    status: PaymentStatus;
    amount: number;
    originalPaymentId?: string | null;
  }>
): number {
  let sumPaisa = 0;
  for (const row of refundRows) {
    if (
      row.status === 'succeeded' &&
      row.originalPaymentId === originalPaymentId
    ) {
      sumPaisa += toPaisa(row.amount);
    }
  }
  return fromPaisa(sumPaisa);
}
