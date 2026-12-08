import 'server-only';
import {
  COMMISSION_MAX_PCT,
  COMMISSION_MIN_PCT,
  DEFAULT_COMMISSION_PCT,
  PLAN_DEFAULTS_BY_CODE,
  type ActivePlanCode,
  type PaidPlanCode,
  type PlanPricingItem,
  type PublicPricingData,
  type SubscriberRole,
  type SubscriptionSummaryData,
} from '@/features/subscriptions/helpers';
import type {
  BillingCycle,
  PlanTier,
  SubscriptionStatus,
  UserRole,
} from '@/lib/supabase/database.types';
import { createServerSupabase } from '@/lib/supabase/server';
import { getCurrentMonthStartInDhaka } from '@/lib/utils/date';

export interface AdminUserSubscriptionRow {
  userId: string;
  email: string;
  fullName: string;
  role: SubscriberRole;
  isActive: boolean;
  effectivePlanCode: ActivePlanCode;
  effectivePlanNameEn: string;
  effectivePlanNameBn: string;
  isPaid: boolean;
  isInGrace: boolean;
  subscriptionStatus: SubscriptionStatus | null;
  billingCycle: BillingCycle | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  gracePeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  usage: {
    eventsPostedCount: number;
    bidsSubmittedCount: number;
    rfqsSentCount: number;
    quotationsSubmittedCount: number;
    lifetimeEventsPublished: number;
  };
}

export interface CommissionAuditEntry {
  id: string;
  actorId: string | null;
  actorName: string | null;
  party: 'company' | 'vendor';
  oldPct: number | null;
  newPct: number;
  createdAt: string;
}

export interface SubscriptionAuditEntry {
  id: string;
  actorId: string | null;
  actorName: string | null;
  action: 'subscription_granted' | 'subscription_revoked';
  targetUserId: string | null;
  planCode: string | null;
  status: string | null;
  days: number | null;
  reason: string | null;
  createdAt: string;
}

const FALLBACK_PUBLIC_PRICING: PublicPricingData = {
  plans: (Object.keys(PLAN_DEFAULTS_BY_CODE) as ActivePlanCode[]).map((code) => {
    const meta = PLAN_DEFAULTS_BY_CODE[code];
    return {
      code: meta.code,
      targetRole: meta.targetRole,
      tier: meta.tier,
      nameEn:
        code === 'host_free'
          ? 'Host Free'
          : code === 'host_monthly'
            ? 'Host Monthly'
            : code === 'company_free'
              ? 'Company Free'
              : code === 'company_pro'
                ? 'Company Pro'
                : code === 'vendor_free'
                  ? 'Vendor Free'
                  : 'Vendor Pro',
      nameBn:
        code === 'host_free'
          ? 'হোস্ট ফ্রি'
          : code === 'host_monthly'
            ? 'হোস্ট মাসিক'
            : code === 'company_free'
              ? 'কোম্পানি ফ্রি'
              : code === 'company_pro'
                ? 'কোম্পানি প্রো'
                : code === 'vendor_free'
                  ? 'ভেন্ডর ফ্রি'
                  : 'ভেন্ডর প্রো',
      priceMonthlyBdt: meta.priceMonthlyBdt,
      priceAnnualBdt: meta.priceAnnualBdt,
      canTransact: meta.canTransact,
      maxEventsLifetime: meta.maxEventsLifetime,
      maxInvitesPerEvent: meta.maxInvitesPerEvent,
      maxBidsPerMonth: meta.maxBidsPerMonth,
      maxRfqsPerMonth: meta.maxRfqsPerMonth,
      maxQuotationsPerMonth: meta.maxQuotationsPerMonth,
      maxActiveServices: meta.maxActiveServices,
      maxPortfolioImages: meta.maxPortfolioImages,
    };
  }),
  commission: {
    companyPct: DEFAULT_COMMISSION_PCT,
    vendorPct: DEFAULT_COMMISSION_PCT,
    minPct: COMMISSION_MIN_PCT,
    maxPct: COMMISSION_MAX_PCT,
  },
};

function asRecord(val: unknown): Record<string, unknown> | null {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return null;
  return val as Record<string, unknown>;
}

function asNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function asNullableString(val: unknown): string | null {
  return typeof val === 'string' && val.length > 0 ? val : null;
}

export async function getPublicPricingData(): Promise<PublicPricingData> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc('get_public_pricing');
  if (error || !data) {
    return FALLBACK_PUBLIC_PRICING;
  }

  const root = asRecord(data);
  if (!root) return FALLBACK_PUBLIC_PRICING;

  const rawPlans = Array.isArray(root.plans) ? root.plans : [];
  const plans: PlanPricingItem[] = rawPlans
    .map((item): PlanPricingItem | null => {
      const obj = asRecord(item);
      if (!obj || typeof obj.code !== 'string') return null;
      return {
        code: obj.code as ActivePlanCode,
        targetRole: obj.targetRole as SubscriberRole,
        tier: obj.tier as PlanTier,
        nameEn: String(obj.nameEn ?? ''),
        nameBn: String(obj.nameBn ?? ''),
        priceMonthlyBdt: Number(obj.priceMonthlyBdt ?? 0),
        priceAnnualBdt: Number(obj.priceAnnualBdt ?? 0),
        canTransact: Boolean(obj.canTransact),
        maxEventsLifetime: asNullableNumber(obj.maxEventsLifetime),
        maxInvitesPerEvent: asNullableNumber(obj.maxInvitesPerEvent),
        maxBidsPerMonth: asNullableNumber(obj.maxBidsPerMonth),
        maxRfqsPerMonth: asNullableNumber(obj.maxRfqsPerMonth),
        maxQuotationsPerMonth: asNullableNumber(obj.maxQuotationsPerMonth),
        maxActiveServices: asNullableNumber(obj.maxActiveServices),
        maxPortfolioImages: Number(obj.maxPortfolioImages ?? 0),
      };
    })
    .filter((x): x is PlanPricingItem => x !== null);

  const comm = asRecord(root.commission);
  return {
    plans: plans.length > 0 ? plans : FALLBACK_PUBLIC_PRICING.plans,
    commission: {
      companyPct: Number(comm?.companyPct ?? DEFAULT_COMMISSION_PCT),
      vendorPct: Number(comm?.vendorPct ?? DEFAULT_COMMISSION_PCT),
      minPct: Number(comm?.minPct ?? COMMISSION_MIN_PCT),
      maxPct: Number(comm?.maxPct ?? COMMISSION_MAX_PCT),
    },
  };
}

/**
 * Single source of truth for the authenticated user's effective plan & usage.
 * Wraps `get_my_subscription_summary()` RPC (cron-independent).
 */
export async function getActiveSubscriptionWithUsage(): Promise<SubscriptionSummaryData | null> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc('get_my_subscription_summary');
  if (error || !data) {
    return null;
  }

  const root = asRecord(data);
  if (!root || typeof root.userId !== 'string') {
    return null;
  }

  const limits = asRecord(root.limits) ?? {};
  const usage = asRecord(root.usage) ?? {};
  const paidOpt = asRecord(root.paidPlanOption);

  return {
    userId: root.userId,
    role: root.role as UserRole,
    effectivePlanCode: root.effectivePlanCode as ActivePlanCode | 'admin',
    effectiveTier: root.effectiveTier as PlanTier | 'admin',
    effectivePlanNameEn: String(root.effectivePlanNameEn ?? ''),
    effectivePlanNameBn: String(root.effectivePlanNameBn ?? ''),
    canTransact: Boolean(root.canTransact),
    isPaid: Boolean(root.isPaid),
    isInGrace: Boolean(root.isInGrace),
    expiringSoon: Boolean(root.expiringSoon),
    daysRemaining: Number(root.daysRemaining ?? 0),
    graceDaysRemaining: Number(root.graceDaysRemaining ?? 0),
    subscriptionId: asNullableString(root.subscriptionId),
    subscriptionStatus:
      (asNullableString(root.subscriptionStatus) as SubscriptionStatus | null),
    billingCycle: (asNullableString(root.billingCycle) as BillingCycle | null),
    currentPeriodStart: asNullableString(root.currentPeriodStart),
    currentPeriodEnd: asNullableString(root.currentPeriodEnd),
    gracePeriodEnd: asNullableString(root.gracePeriodEnd),
    cancelAtPeriodEnd: Boolean(root.cancelAtPeriodEnd),
    cancelledAt: asNullableString(root.cancelledAt),
    limits: {
      maxEventsLifetime: asNullableNumber(limits.maxEventsLifetime),
      maxInvitesPerEvent: asNullableNumber(limits.maxInvitesPerEvent),
      maxBidsPerMonth: asNullableNumber(limits.maxBidsPerMonth),
      maxRfqsPerMonth: asNullableNumber(limits.maxRfqsPerMonth),
      maxQuotationsPerMonth: asNullableNumber(limits.maxQuotationsPerMonth),
      maxActiveServices: asNullableNumber(limits.maxActiveServices),
      maxPortfolioImages: Number(limits.maxPortfolioImages ?? 0),
    },
    usage: {
      periodMonth: String(usage.periodMonth ?? getCurrentMonthStartInDhaka()),
      eventsPostedCount: Number(usage.eventsPostedCount ?? 0),
      bidsSubmittedCount: Number(usage.bidsSubmittedCount ?? 0),
      rfqsSentCount: Number(usage.rfqsSentCount ?? 0),
      quotationsSubmittedCount: Number(usage.quotationsSubmittedCount ?? 0),
      lifetimeEventsPublished: Number(usage.lifetimeEventsPublished ?? 0),
      activeServicesCount: Number(usage.activeServicesCount ?? 0),
    },
    paidPlanOption: paidOpt
      ? {
          code: String(paidOpt.code) as PaidPlanCode,
          nameEn: String(paidOpt.nameEn ?? ''),
          nameBn: String(paidOpt.nameBn ?? ''),
          priceMonthlyBdt: Number(paidOpt.priceMonthlyBdt ?? 0),
          priceAnnualBdt: Number(paidOpt.priceAnnualBdt ?? 0),
        }
      : null,
    commissionRatePct: Number(root.commissionRatePct ?? 0),
  };
}

export async function searchAdminUserSubscriptions(
  query?: string,
  limit = 25
): Promise<AdminUserSubscriptionRow[]> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc('admin_search_user_subscriptions', {
    p_query: query?.trim() ? query.trim() : null,
    p_limit: limit,
  });

  if (error || !Array.isArray(data)) {
    return [];
  }

  return data
    .map((item): AdminUserSubscriptionRow | null => {
      const obj = asRecord(item);
      if (!obj || typeof obj.userId !== 'string') return null;
      const usage = asRecord(obj.usage) ?? {};
      return {
        userId: obj.userId,
        email: String(obj.email ?? ''),
        fullName: String(obj.fullName ?? ''),
        role: obj.role as SubscriberRole,
        isActive: Boolean(obj.isActive),
        effectivePlanCode: obj.effectivePlanCode as ActivePlanCode,
        effectivePlanNameEn: String(obj.effectivePlanNameEn ?? ''),
        effectivePlanNameBn: String(obj.effectivePlanNameBn ?? ''),
        isPaid: Boolean(obj.isPaid),
        isInGrace: Boolean(obj.isInGrace),
        subscriptionStatus:
          (asNullableString(obj.subscriptionStatus) as SubscriptionStatus | null),
        billingCycle:
          (asNullableString(obj.billingCycle) as BillingCycle | null),
        currentPeriodStart: asNullableString(obj.currentPeriodStart),
        currentPeriodEnd: asNullableString(obj.currentPeriodEnd),
        gracePeriodEnd: asNullableString(obj.gracePeriodEnd),
        cancelAtPeriodEnd: Boolean(obj.cancelAtPeriodEnd),
        usage: {
          eventsPostedCount: Number(usage.eventsPostedCount ?? 0),
          bidsSubmittedCount: Number(usage.bidsSubmittedCount ?? 0),
          rfqsSentCount: Number(usage.rfqsSentCount ?? 0),
          quotationsSubmittedCount: Number(usage.quotationsSubmittedCount ?? 0),
          lifetimeEventsPublished: Number(usage.lifetimeEventsPublished ?? 0),
        },
      };
    })
    .filter((x): x is AdminUserSubscriptionRow => x !== null);
}

async function resolveActorNames(
  actorIds: string[]
): Promise<Map<string, string>> {
  const unique = Array.from(new Set(actorIds.filter(Boolean)));
  if (unique.length === 0) return new Map();

  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from('profiles')
    .select('id, full_name')
    .in('id', unique);

  return new Map((data ?? []).map((row) => [row.id, row.full_name]));
}

export async function getCommissionAuditHistory(
  limit = 20
): Promise<CommissionAuditEntry[]> {
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from('audit_logs')
    .select('id, actor_id, old_values, new_values, created_at')
    .eq('entity_type', 'platform_settings')
    .eq('action', 'commission_rate_updated')
    .order('created_at', { ascending: false })
    .limit(limit);

  const rows = data ?? [];
  const actorMap = await resolveActorNames(
    rows.map((r) => r.actor_id).filter((x): x is string => Boolean(x))
  );

  return rows
    .map((row): CommissionAuditEntry | null => {
      const oldV = asRecord(row.old_values);
      const newV = asRecord(row.new_values);
      const partyRaw = newV?.party;
      if (partyRaw !== 'company' && partyRaw !== 'vendor') return null;
      return {
        id: row.id,
        actorId: row.actor_id,
        actorName: row.actor_id ? (actorMap.get(row.actor_id) ?? null) : null,
        party: partyRaw,
        oldPct: asNullableNumber(oldV?.pct),
        newPct: Number(newV?.pct ?? DEFAULT_COMMISSION_PCT),
        createdAt: row.created_at,
      };
    })
    .filter((x): x is CommissionAuditEntry => x !== null);
}

export async function getSubscriptionAuditHistory(
  limit = 20
): Promise<SubscriptionAuditEntry[]> {
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from('audit_logs')
    .select('id, actor_id, action, new_values, created_at')
    .eq('entity_type', 'subscription')
    .in('action', ['subscription_granted', 'subscription_revoked'])
    .order('created_at', { ascending: false })
    .limit(limit);

  const rows = data ?? [];
  const actorMap = await resolveActorNames(
    rows.map((r) => r.actor_id).filter((x): x is string => Boolean(x))
  );

  return rows.map((row) => {
    const newV = asRecord(row.new_values);
    return {
      id: row.id,
      actorId: row.actor_id,
      actorName: row.actor_id ? (actorMap.get(row.actor_id) ?? null) : null,
      action: row.action as 'subscription_granted' | 'subscription_revoked',
      targetUserId: asNullableString(newV?.user_id),
      planCode: asNullableString(newV?.plan_code),
      status: asNullableString(newV?.status),
      days: asNullableNumber(newV?.days),
      reason: asNullableString(newV?.reason),
      createdAt: row.created_at,
    };
  });
}
