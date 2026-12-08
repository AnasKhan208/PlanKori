import type {
  BillingCycle,
  PlanTier,
  SubscriptionStatus,
  UserRole,
} from '@/lib/supabase/database.types';
import type { ErrorCode } from '@/lib/utils/action-result';

export const ACTIVE_PLAN_CODES = [
  'host_free',
  'host_monthly',
  'company_free',
  'company_pro',
  'vendor_free',
  'vendor_pro',
] as const;

export type ActivePlanCode = (typeof ACTIVE_PLAN_CODES)[number];

export const PAID_PLAN_CODES = [
  'host_monthly',
  'company_pro',
  'vendor_pro',
] as const;

export type PaidPlanCode = (typeof PAID_PLAN_CODES)[number];

export type SubscriberRole = 'host' | 'company' | 'vendor';

export const PAID_PLAN_CODE_BY_ROLE: Record<SubscriberRole, PaidPlanCode> = {
  host: 'host_monthly',
  company: 'company_pro',
  vendor: 'vendor_pro',
};

export const FREE_PLAN_CODE_BY_ROLE: Record<SubscriberRole, ActivePlanCode> = {
  host: 'host_free',
  company: 'company_free',
  vendor: 'vendor_free',
};

export const GRACE_PERIOD_DAYS = 3;
export const MONTHLY_PERIOD_DAYS = 30;
export const ANNUAL_PERIOD_DAYS = 365;
export const COMMISSION_MIN_PCT = 3;
export const COMMISSION_MAX_PCT = 5;
export const DEFAULT_COMMISSION_PCT = 3;
export const HOST_FREE_LIFETIME_EVENTS = 5;
export const HOST_MAX_INVITES_PER_EVENT = 10;
export const COMPANY_PRO_MAX_BIDS_PER_MONTH = 100;
export const COMPANY_PRO_MAX_RFQS_PER_MONTH = 200;
export const VENDOR_FREE_MAX_ACTIVE_SERVICES = 3;
export const VENDOR_PRO_MAX_QUOTATIONS_PER_MONTH = 200;
export const EXPIRING_SOON_WINDOW_DAYS = 7;

export interface PlanDefaultsMeta {
  code: ActivePlanCode;
  targetRole: SubscriberRole;
  tier: PlanTier;
  priceMonthlyBdt: number;
  priceAnnualBdt: number;
  canTransact: boolean;
  maxEventsLifetime: number | null;
  maxInvitesPerEvent: number | null;
  maxBidsPerMonth: number | null;
  maxRfqsPerMonth: number | null;
  maxQuotationsPerMonth: number | null;
  maxActiveServices: number | null;
  maxPortfolioImages: number;
}

export const PLAN_DEFAULTS_BY_CODE: Record<ActivePlanCode, PlanDefaultsMeta> = {
  host_free: {
    code: 'host_free',
    targetRole: 'host',
    tier: 'free',
    priceMonthlyBdt: 0,
    priceAnnualBdt: 0,
    canTransact: false,
    maxEventsLifetime: 5,
    maxInvitesPerEvent: 10,
    maxBidsPerMonth: null,
    maxRfqsPerMonth: null,
    maxQuotationsPerMonth: null,
    maxActiveServices: null,
    maxPortfolioImages: 0,
  },
  host_monthly: {
    code: 'host_monthly',
    targetRole: 'host',
    tier: 'basic',
    priceMonthlyBdt: 100,
    priceAnnualBdt: 1000,
    canTransact: true,
    maxEventsLifetime: null,
    maxInvitesPerEvent: 10,
    maxBidsPerMonth: null,
    maxRfqsPerMonth: null,
    maxQuotationsPerMonth: null,
    maxActiveServices: null,
    maxPortfolioImages: 0,
  },
  company_free: {
    code: 'company_free',
    targetRole: 'company',
    tier: 'free',
    priceMonthlyBdt: 0,
    priceAnnualBdt: 0,
    canTransact: false,
    maxEventsLifetime: null,
    maxInvitesPerEvent: null,
    maxBidsPerMonth: 0,
    maxRfqsPerMonth: 0,
    maxQuotationsPerMonth: null,
    maxActiveServices: null,
    maxPortfolioImages: 6,
  },
  company_pro: {
    code: 'company_pro',
    targetRole: 'company',
    tier: 'basic',
    priceMonthlyBdt: 3000,
    priceAnnualBdt: 30000,
    canTransact: true,
    maxEventsLifetime: null,
    maxInvitesPerEvent: null,
    maxBidsPerMonth: 100,
    maxRfqsPerMonth: 200,
    maxQuotationsPerMonth: null,
    maxActiveServices: null,
    maxPortfolioImages: 20,
  },
  vendor_free: {
    code: 'vendor_free',
    targetRole: 'vendor',
    tier: 'free',
    priceMonthlyBdt: 0,
    priceAnnualBdt: 0,
    canTransact: false,
    maxEventsLifetime: null,
    maxInvitesPerEvent: null,
    maxBidsPerMonth: null,
    maxRfqsPerMonth: null,
    maxQuotationsPerMonth: 0,
    maxActiveServices: 3,
    maxPortfolioImages: 4,
  },
  vendor_pro: {
    code: 'vendor_pro',
    targetRole: 'vendor',
    tier: 'basic',
    priceMonthlyBdt: 2500,
    priceAnnualBdt: 25000,
    canTransact: true,
    maxEventsLifetime: null,
    maxInvitesPerEvent: null,
    maxBidsPerMonth: null,
    maxRfqsPerMonth: null,
    maxQuotationsPerMonth: 200,
    maxActiveServices: null,
    maxPortfolioImages: 10,
  },
};

export function isSubscriberRole(role: UserRole): role is SubscriberRole {
  return role === 'host' || role === 'company' || role === 'vendor';
}

export function calculateAnnualPrice(monthlyBdt: number): number {
  if (!Number.isFinite(monthlyBdt) || monthlyBdt < 0) {
    throw new Error('Monthly price must be a non-negative finite number');
  }
  return Math.round(monthlyBdt * 10 * 100) / 100;
}

export function hasAtMostTwoDecimals(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  return Math.abs(Math.round(value * 100) - value * 100) < 1e-9;
}

export function validateCommissionRatePct(pct: number): {
  valid: boolean;
  reason?: string;
} {
  if (!Number.isFinite(pct)) {
    return { valid: false, reason: 'Commission rate must be a valid number' };
  }
  if (pct < COMMISSION_MIN_PCT || pct > COMMISSION_MAX_PCT) {
    return {
      valid: false,
      reason: `Commission rate must be between ${COMMISSION_MIN_PCT.toFixed(2)}% and ${COMMISSION_MAX_PCT.toFixed(2)}%`,
    };
  }
  if (!hasAtMostTwoDecimals(pct)) {
    return {
      valid: false,
      reason: 'Commission rate may have at most 2 decimal places',
    };
  }
  return { valid: true };
}

export interface RawSubscriptionInput {
  id: string;
  planCode: string;
  tier: PlanTier;
  status: SubscriptionStatus;
  billingCycle: BillingCycle;
  currentPeriodStart: string | Date;
  currentPeriodEnd: string | Date;
  gracePeriodEnd?: string | Date | null;
  cancelAtPeriodEnd: boolean;
}

export interface EffectivePlanState {
  effectivePlanCode: ActivePlanCode;
  isPaid: boolean;
  isInGrace: boolean;
  expiringSoon: boolean;
  daysRemaining: number;
  graceDaysRemaining: number;
  canTransact: boolean;
  effectivePeriodEndMs: number | null;
  effectiveGraceEndMs: number | null;
}

const MS_PER_DAY = 86_400_000;

function toMs(value: string | Date | null | undefined): number | null {
  if (!value) return null;
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Mirrors PostgreSQL `effective_plan(p_user_id)` without relying on daily cron runs.
 */
export function resolveEffectivePlanState(params: {
  role: SubscriberRole;
  subscription: RawSubscriptionInput | null;
  now?: string | Date;
}): EffectivePlanState {
  const nowMs = toMs(params.now) ?? Date.now();
  const freeCode = FREE_PLAN_CODE_BY_ROLE[params.role];
  const sub = params.subscription;

  if (!sub || sub.tier === 'free') {
    return {
      effectivePlanCode: freeCode,
      isPaid: false,
      isInGrace: false,
      expiringSoon: false,
      daysRemaining: 0,
      graceDaysRemaining: 0,
      canTransact: false,
      effectivePeriodEndMs: null,
      effectiveGraceEndMs: null,
    };
  }

  const periodEndMs = toMs(sub.currentPeriodEnd);
  if (periodEndMs === null) {
    return {
      effectivePlanCode: freeCode,
      isPaid: false,
      isInGrace: false,
      expiringSoon: false,
      daysRemaining: 0,
      graceDaysRemaining: 0,
      canTransact: false,
      effectivePeriodEndMs: null,
      effectiveGraceEndMs: null,
    };
  }

  const graceEndMs =
    toMs(sub.gracePeriodEnd) ?? periodEndMs + GRACE_PERIOD_DAYS * MS_PER_DAY;
  const paidCode = PAID_PLAN_CODE_BY_ROLE[params.role];

  if (
    (sub.status === 'active' || sub.status === 'trialing') &&
    nowMs <= periodEndMs
  ) {
    const remainingMs = Math.max(0, periodEndMs - nowMs);
    const daysRemaining = Math.ceil(remainingMs / MS_PER_DAY);
    const expiringSoon = remainingMs <= EXPIRING_SOON_WINDOW_DAYS * MS_PER_DAY;
    return {
      effectivePlanCode: paidCode,
      isPaid: true,
      isInGrace: false,
      expiringSoon,
      daysRemaining,
      graceDaysRemaining: GRACE_PERIOD_DAYS,
      canTransact: true,
      effectivePeriodEndMs: periodEndMs,
      effectiveGraceEndMs: graceEndMs,
    };
  }

  if (
    (sub.status === 'active' ||
      sub.status === 'trialing' ||
      sub.status === 'past_due') &&
    nowMs <= graceEndMs
  ) {
    const graceRemainingMs = Math.max(0, graceEndMs - nowMs);
    const graceDaysRemaining = Math.max(
      1,
      Math.ceil(graceRemainingMs / MS_PER_DAY)
    );
    return {
      effectivePlanCode: paidCode,
      isPaid: true,
      isInGrace: true,
      expiringSoon: true,
      daysRemaining: 0,
      graceDaysRemaining,
      canTransact: true,
      effectivePeriodEndMs: periodEndMs,
      effectiveGraceEndMs: graceEndMs,
    };
  }

  return {
    effectivePlanCode: freeCode,
    isPaid: false,
    isInGrace: false,
    expiringSoon: false,
    daysRemaining: 0,
    graceDaysRemaining: 0,
    canTransact: false,
    effectivePeriodEndMs: periodEndMs,
    effectiveGraceEndMs: graceEndMs,
  };
}

export function calculateActivationPeriod(params: {
  billingCycle: BillingCycle;
  existingPaidPeriodEnd?: string | Date | null;
  existingPaidGraceEnd?: string | Date | null;
  now?: string | Date;
}): {
  periodStart: Date;
  periodEnd: Date;
  durationDays: number;
  isRenewalExtension: boolean;
} {
  const nowMs = toMs(params.now) ?? Date.now();
  const durationDays =
    params.billingCycle === 'annual'
      ? ANNUAL_PERIOD_DAYS
      : MONTHLY_PERIOD_DAYS;
  const existingEndMs = toMs(params.existingPaidPeriodEnd);
  const existingGraceMs =
    toMs(params.existingPaidGraceEnd) ??
    (existingEndMs !== null
      ? existingEndMs + GRACE_PERIOD_DAYS * MS_PER_DAY
      : null);

  if (
    existingEndMs !== null &&
    existingGraceMs !== null &&
    nowMs <= existingGraceMs
  ) {
    return {
      periodStart: new Date(nowMs),
      periodEnd: new Date(existingEndMs + durationDays * MS_PER_DAY),
      durationDays,
      isRenewalExtension: true,
    };
  }

  return {
    periodStart: new Date(nowMs),
    periodEnd: new Date(nowMs + durationDays * MS_PER_DAY),
    durationDays,
    isRenewalExtension: false,
  };
}

export interface HostLifetimeAllowanceState {
  used: number;
  limit: number | null;
  remaining: number | null;
  isExhausted: boolean;
  isUnlimited: boolean;
}

export function getHostLifetimeAllowanceState(
  publishedCount: number,
  maxEventsLifetime: number | null
): HostLifetimeAllowanceState {
  const safeUsed = Math.max(0, Math.floor(publishedCount));
  if (maxEventsLifetime === null) {
    return {
      used: safeUsed,
      limit: null,
      remaining: null,
      isExhausted: false,
      isUnlimited: true,
    };
  }
  const safeLimit = Math.max(0, Math.floor(maxEventsLifetime));
  const remaining = Math.max(0, safeLimit - safeUsed);
  return {
    used: safeUsed,
    limit: safeLimit,
    remaining,
    isExhausted: safeUsed >= safeLimit,
    isUnlimited: false,
  };
}

export type GatedActionType =
  | 'host_publish_event'
  | 'host_invite_only'
  | 'host_invite_company'
  | 'company_view_job_board'
  | 'company_submit_bid'
  | 'company_update_or_withdraw_bid'
  | 'company_awarded_event_ops'
  | 'vendor_receive_rfq'
  | 'vendor_submit_quotation'
  | 'vendor_revise_or_withdraw_quotation'
  | 'vendor_existing_booking_ops'
  | 'vendor_services_and_kyc';

export function evaluateGatingMatrix(params: {
  role: SubscriberRole;
  canTransact: boolean;
  hostLifetimeUsed?: number;
  hostLifetimeLimit?: number | null;
  hasExistingContract?: boolean;
  action: GatedActionType;
}): { allowed: boolean; errorCode?: 'SUBSCRIPTION_REQUIRED' | 'VENDOR_NOT_ACCEPTING_RFQS' } {
  switch (params.action) {
    case 'host_publish_event': {
      if (params.hostLifetimeLimit === null || params.hostLifetimeLimit === undefined) {
        return { allowed: true };
      }
      const used = params.hostLifetimeUsed ?? 0;
      return used < params.hostLifetimeLimit
        ? { allowed: true }
        : { allowed: false, errorCode: 'SUBSCRIPTION_REQUIRED' };
    }
    case 'host_invite_only':
    case 'host_invite_company':
    case 'company_update_or_withdraw_bid':
    case 'vendor_revise_or_withdraw_quotation':
    case 'vendor_services_and_kyc':
      return { allowed: true };
    case 'company_awarded_event_ops':
      return params.hasExistingContract ? { allowed: true } : { allowed: false, errorCode: 'SUBSCRIPTION_REQUIRED' };
    case 'vendor_existing_booking_ops':
      return params.hasExistingContract ? { allowed: true } : { allowed: false, errorCode: 'SUBSCRIPTION_REQUIRED' };
    case 'company_view_job_board':
    case 'company_submit_bid':
    case 'vendor_submit_quotation':
      return params.canTransact
        ? { allowed: true }
        : { allowed: false, errorCode: 'SUBSCRIPTION_REQUIRED' };
    case 'vendor_receive_rfq':
      return params.canTransact
        ? { allowed: true }
        : { allowed: false, errorCode: 'VENDOR_NOT_ACCEPTING_RFQS' };
  }
}

export type ExpiryReminderWindow = '7d' | '1d' | 'grace_start';

export function getExpiryReminderWindow(params: {
  status: SubscriptionStatus;
  currentPeriodEnd: string | Date;
  gracePeriodEnd?: string | Date | null;
  now?: string | Date;
  alreadySentWindows?: readonly ExpiryReminderWindow[];
}): ExpiryReminderWindow | null {
  const nowMs = toMs(params.now) ?? Date.now();
  const periodEndMs = toMs(params.currentPeriodEnd);
  if (periodEndMs === null) return null;
  const graceEndMs =
    toMs(params.gracePeriodEnd) ?? periodEndMs + GRACE_PERIOD_DAYS * MS_PER_DAY;
  const sent = new Set(params.alreadySentWindows ?? []);

  if (
    (params.status === 'active' || params.status === 'trialing') &&
    nowMs < periodEndMs
  ) {
    const remainingMs = periodEndMs - nowMs;
    if (remainingMs <= 1 * MS_PER_DAY) {
      return sent.has('1d') ? null : '1d';
    }
    if (remainingMs <= 7 * MS_PER_DAY) {
      return sent.has('7d') ? null : '7d';
    }
    return null;
  }

  if (nowMs >= periodEndMs && nowMs <= graceEndMs) {
    return sent.has('grace_start') ? null : 'grace_start';
  }

  return null;
}

export interface VendorServiceOrderCandidate {
  id: string;
  isActive: boolean;
  createdAt: string;
}

/**
 * Keeps the oldest active services (by createdAt ASC, id ASC) and returns the IDs to pause.
 */
export function selectVendorServicesToPause(
  services: readonly VendorServiceOrderCandidate[],
  maxActiveServices: number | null
): string[] {
  if (maxActiveServices === null) return [];
  const cap = Math.max(0, Math.floor(maxActiveServices));
  const activeOrdered = services
    .filter((s) => s.isActive)
    .sort((a, b) => {
      const timeDiff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
      if (timeDiff !== 0) return timeDiff;
      return a.id.localeCompare(b.id);
    });

  if (activeOrdered.length <= cap) return [];
  return activeOrdered.slice(cap).map((s) => s.id);
}

export function isFairUseWarning(used: number, limit: number | null): boolean {
  if (limit === null || limit <= 0) return false;
  return used / limit >= 0.8;
}

export type PlanFeatureCheck =
  | 'publish_event'
  | 'view_job_board'
  | 'submit_bid'
  | 'submit_quotation'
  | 'receive_rfqs';

/**
 * UI-hint helper only. All actual enforcement lives in PostgreSQL RPCs.
 */
export function assertPlanFeature(
  params: {
    canTransact: boolean;
    maxEventsLifetime: number | null;
    lifetimeEventsPublished: number;
  },
  feature: PlanFeatureCheck
): { allowed: boolean; reason?: 'SUBSCRIPTION_REQUIRED' } {
  if (feature === 'publish_event') {
    if (params.maxEventsLifetime === null) {
      return { allowed: true };
    }
    return params.lifetimeEventsPublished < params.maxEventsLifetime
      ? { allowed: true }
      : { allowed: false, reason: 'SUBSCRIPTION_REQUIRED' };
  }
  return params.canTransact
    ? { allowed: true }
    : { allowed: false, reason: 'SUBSCRIPTION_REQUIRED' };
}

export function mapSubscriptionErrorCodeToKey(code: ErrorCode): string {
  switch (code) {
    case 'SUBSCRIPTION_REQUIRED':
      return 'subscriptionRequired';
    case 'VENDOR_NOT_ACCEPTING_RFQS':
      return 'vendorNotAcceptingRfqs';
    case 'QUOTA_EXCEEDED':
      return 'quotaExceeded';
    case 'SERVICE_LIMIT_REACHED':
      return 'serviceLimitReached';
    case 'INVITE_LIMIT_REACHED':
      return 'inviteLimitReached';
    case 'FORBIDDEN':
      return 'forbidden';
    case 'VALIDATION_ERROR':
      return 'validationError';
    case 'RATE_LIMITED':
      return 'rateLimited';
    case 'INVALID_STATE_TRANSITION':
      return 'invalidStateTransition';
    case 'PAYMENT_ERROR':
      return 'paymentUnavailable';
    default:
      return 'genericError';
  }
}

export interface PlanPricingItem {
  code: ActivePlanCode;
  targetRole: SubscriberRole;
  tier: PlanTier;
  nameEn: string;
  nameBn: string;
  priceMonthlyBdt: number;
  priceAnnualBdt: number;
  canTransact: boolean;
  maxEventsLifetime: number | null;
  maxInvitesPerEvent: number | null;
  maxBidsPerMonth: number | null;
  maxRfqsPerMonth: number | null;
  maxQuotationsPerMonth: number | null;
  maxActiveServices: number | null;
  maxPortfolioImages: number;
}

export interface PublicPricingData {
  plans: PlanPricingItem[];
  commission: {
    companyPct: number;
    vendorPct: number;
    minPct: number;
    maxPct: number;
  };
}

export interface SubscriptionSummaryData {
  userId: string;
  role: UserRole;
  effectivePlanCode: ActivePlanCode | 'admin';
  effectiveTier: PlanTier | 'admin';
  effectivePlanNameEn: string;
  effectivePlanNameBn: string;
  canTransact: boolean;
  isPaid: boolean;
  isInGrace: boolean;
  expiringSoon: boolean;
  daysRemaining: number;
  graceDaysRemaining: number;
  subscriptionId: string | null;
  subscriptionStatus: SubscriptionStatus | null;
  billingCycle: BillingCycle | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  gracePeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  cancelledAt: string | null;
  limits: {
    maxEventsLifetime: number | null;
    maxInvitesPerEvent: number | null;
    maxBidsPerMonth: number | null;
    maxRfqsPerMonth: number | null;
    maxQuotationsPerMonth: number | null;
    maxActiveServices: number | null;
    maxPortfolioImages: number;
  };
  usage: {
    periodMonth: string;
    eventsPostedCount: number;
    bidsSubmittedCount: number;
    rfqsSentCount: number;
    quotationsSubmittedCount: number;
    lifetimeEventsPublished: number;
    activeServicesCount: number;
  };
  paidPlanOption: {
    code: PaidPlanCode;
    nameEn: string;
    nameBn: string;
    priceMonthlyBdt: number;
    priceAnnualBdt: number;
  } | null;
  commissionRatePct: number;
}
