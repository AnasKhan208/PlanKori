import { describe, expect, it } from 'vitest';
import enMessages from '../../messages/en.json';
import bnMessages from '../../messages/bn.json';
import {
  ACTIVE_PLAN_CODES,
  ANNUAL_PERIOD_DAYS,
  FREE_PLAN_CODE_BY_ROLE,
  GRACE_PERIOD_DAYS,
  MONTHLY_PERIOD_DAYS,
  PAID_PLAN_CODES,
  PAID_PLAN_CODE_BY_ROLE,
  PLAN_DEFAULTS_BY_CODE,
  assertPlanFeature,
  calculateActivationPeriod,
  calculateAnnualPrice,
  evaluateGatingMatrix,
  getExpiryReminderWindow,
  getHostLifetimeAllowanceState,
  hasAtMostTwoDecimals,
  isFairUseWarning,
  mapSubscriptionErrorCodeToKey,
  resolveEffectivePlanState,
  selectVendorServicesToPause,
  validateCommissionRatePct,
} from '@/features/subscriptions/helpers';
import {
  adminGrantSubscriptionSchema,
  adminRevokeSubscriptionSchema,
  adminSetCommissionRateSchema,
  initiateCheckoutSchema,
} from '@/features/subscriptions/schemas';

describe('S10 Subscription Plan Constants & Annual Pricing (D1/D2)', () => {
  it('defines exactly 6 active plans and 10x monthly annual pricing', () => {
    expect(ACTIVE_PLAN_CODES).toEqual([
      'host_free',
      'host_monthly',
      'company_free',
      'company_pro',
      'vendor_free',
      'vendor_pro',
    ]);
    expect(PAID_PLAN_CODES).toEqual([
      'host_monthly',
      'company_pro',
      'vendor_pro',
    ]);
    expect(FREE_PLAN_CODE_BY_ROLE).toEqual({
      host: 'host_free',
      company: 'company_free',
      vendor: 'vendor_free',
    });
    expect(PAID_PLAN_CODE_BY_ROLE).toEqual({
      host: 'host_monthly',
      company: 'company_pro',
      vendor: 'vendor_pro',
    });

    expect(PLAN_DEFAULTS_BY_CODE.host_monthly.priceMonthlyBdt).toBe(100);
    expect(calculateAnnualPrice(100)).toBe(1000);
    expect(PLAN_DEFAULTS_BY_CODE.company_pro.priceMonthlyBdt).toBe(3000);
    expect(calculateAnnualPrice(3000)).toBe(30000);
    expect(PLAN_DEFAULTS_BY_CODE.vendor_pro.priceMonthlyBdt).toBe(2500);
    expect(calculateAnnualPrice(2500)).toBe(25000);
    expect(calculateAnnualPrice(0)).toBe(0);
    expect(() => calculateAnnualPrice(-50)).toThrow();
  });

  it('matches D2 tier, cap, and portfolio image defaults for every plan', () => {
    expect(PLAN_DEFAULTS_BY_CODE.host_free.maxEventsLifetime).toBe(5);
    expect(PLAN_DEFAULTS_BY_CODE.host_free.maxInvitesPerEvent).toBe(10);
    expect(PLAN_DEFAULTS_BY_CODE.host_free.canTransact).toBe(false);
    expect(PLAN_DEFAULTS_BY_CODE.host_monthly.tier).toBe('basic');
    expect(PLAN_DEFAULTS_BY_CODE.host_monthly.maxEventsLifetime).toBeNull();
    expect(PLAN_DEFAULTS_BY_CODE.host_monthly.canTransact).toBe(true);

    expect(PLAN_DEFAULTS_BY_CODE.company_free.canTransact).toBe(false);
    expect(PLAN_DEFAULTS_BY_CODE.company_free.maxBidsPerMonth).toBe(0);
    expect(PLAN_DEFAULTS_BY_CODE.company_free.maxRfqsPerMonth).toBe(0);
    expect(PLAN_DEFAULTS_BY_CODE.company_free.maxPortfolioImages).toBe(6);
    expect(PLAN_DEFAULTS_BY_CODE.company_pro.canTransact).toBe(true);
    expect(PLAN_DEFAULTS_BY_CODE.company_pro.maxBidsPerMonth).toBe(100);
    expect(PLAN_DEFAULTS_BY_CODE.company_pro.maxRfqsPerMonth).toBe(200);
    expect(PLAN_DEFAULTS_BY_CODE.company_pro.maxPortfolioImages).toBe(20);

    expect(PLAN_DEFAULTS_BY_CODE.vendor_free.canTransact).toBe(false);
    expect(PLAN_DEFAULTS_BY_CODE.vendor_free.maxActiveServices).toBe(3);
    expect(PLAN_DEFAULTS_BY_CODE.vendor_free.maxQuotationsPerMonth).toBe(0);
    expect(PLAN_DEFAULTS_BY_CODE.vendor_free.maxPortfolioImages).toBe(4);
    expect(PLAN_DEFAULTS_BY_CODE.vendor_pro.canTransact).toBe(true);
    expect(PLAN_DEFAULTS_BY_CODE.vendor_pro.maxActiveServices).toBeNull();
    expect(PLAN_DEFAULTS_BY_CODE.vendor_pro.maxQuotationsPerMonth).toBe(200);
    expect(PLAN_DEFAULTS_BY_CODE.vendor_pro.maxPortfolioImages).toBe(10);
  });
});

describe('S10 Commission Bounds & Validation (D4)', () => {
  it('enforces [3.00, 5.00] inclusive and max 2 decimal places', () => {
    expect(hasAtMostTwoDecimals(3)).toBe(true);
    expect(hasAtMostTwoDecimals(3.25)).toBe(true);
    expect(hasAtMostTwoDecimals(4.99)).toBe(true);
    expect(hasAtMostTwoDecimals(3.123)).toBe(false);

    expect(validateCommissionRatePct(3).valid).toBe(true);
    expect(validateCommissionRatePct(5).valid).toBe(true);
    expect(validateCommissionRatePct(4.25).valid).toBe(true);
    expect(validateCommissionRatePct(2.99).valid).toBe(false);
    expect(validateCommissionRatePct(5.01).valid).toBe(false);
    expect(validateCommissionRatePct(3.456).valid).toBe(false);
    expect(validateCommissionRatePct(Number.NaN).valid).toBe(false);
  });
});

describe('S10 Cron-Independent effective_plan State Resolution (D3)', () => {
  const baseSub = {
    id: 'sub-1',
    planCode: 'company_pro',
    tier: 'basic' as const,
    billingCycle: 'monthly' as const,
    currentPeriodStart: '2026-11-01T00:00:00Z',
    currentPeriodEnd: '2026-12-01T00:00:00Z',
    gracePeriodEnd: '2026-12-04T00:00:00Z',
    cancelAtPeriodEnd: false,
  };

  it('keeps paid access when active or trialing within currentPeriodEnd', () => {
    const activeFar = resolveEffectivePlanState({
      role: 'company',
      subscription: { ...baseSub, status: 'active' },
      now: '2026-11-15T00:00:00Z',
    });
    expect(activeFar.effectivePlanCode).toBe('company_pro');
    expect(activeFar.isPaid).toBe(true);
    expect(activeFar.isInGrace).toBe(false);
    expect(activeFar.expiringSoon).toBe(false);
    expect(activeFar.canTransact).toBe(true);

    const trialingSoon = resolveEffectivePlanState({
      role: 'vendor',
      subscription: { ...baseSub, planCode: 'vendor_pro', status: 'trialing' },
      now: '2026-11-28T00:00:00Z',
    });
    expect(trialingSoon.effectivePlanCode).toBe('vendor_pro');
    expect(trialingSoon.isPaid).toBe(true);
    expect(trialingSoon.expiringSoon).toBe(true);
    expect(trialingSoon.daysRemaining).toBe(3);
  });

  it('keeps paid access during +3 day grace period even before daily cron sets past_due', () => {
    const inGraceUnprocessed = resolveEffectivePlanState({
      role: 'company',
      subscription: { ...baseSub, status: 'active' },
      now: '2026-12-02T12:00:00Z',
    });
    expect(inGraceUnprocessed.effectivePlanCode).toBe('company_pro');
    expect(inGraceUnprocessed.isPaid).toBe(true);
    expect(inGraceUnprocessed.isInGrace).toBe(true);
    expect(inGraceUnprocessed.graceDaysRemaining).toBe(2);

    const inGracePastDue = resolveEffectivePlanState({
      role: 'company',
      subscription: { ...baseSub, status: 'past_due' },
      now: '2026-12-03T18:00:00Z',
    });
    expect(inGracePastDue.effectivePlanCode).toBe('company_pro');
    expect(inGracePastDue.isInGrace).toBe(true);
  });

  it('falls back to free plan once grace window passes or subscription is cancelled/expired', () => {
    const afterGrace = resolveEffectivePlanState({
      role: 'company',
      subscription: { ...baseSub, status: 'past_due' },
      now: '2026-12-04T00:00:01Z',
    });
    expect(afterGrace.effectivePlanCode).toBe('company_free');
    expect(afterGrace.isPaid).toBe(false);
    expect(afterGrace.canTransact).toBe(false);

    const cancelled = resolveEffectivePlanState({
      role: 'host',
      subscription: { ...baseSub, planCode: 'host_monthly', status: 'cancelled' },
      now: '2026-11-10T00:00:00Z',
    });
    expect(cancelled.effectivePlanCode).toBe('host_free');
    expect(cancelled.isPaid).toBe(false);
  });
});

describe('S10 Activation Period, Host Allowance, Fair-Use, Reminders & Service Pause (D5/D7)', () => {
  it('computes 30d/365d activation periods and extends unexpired renewals', () => {
    const now = '2026-12-01T00:00:00Z';
    const freshMonthly = calculateActivationPeriod({
      billingCycle: 'monthly',
      now,
    });
    expect(freshMonthly.durationDays).toBe(MONTHLY_PERIOD_DAYS);
    expect(freshMonthly.isRenewalExtension).toBe(false);
    expect(freshMonthly.periodEnd.toISOString()).toBe('2026-12-31T00:00:00.000Z');

    const renewalAnnual = calculateActivationPeriod({
      billingCycle: 'annual',
      existingPaidPeriodEnd: '2026-12-10T00:00:00Z',
      now,
    });
    expect(renewalAnnual.durationDays).toBe(ANNUAL_PERIOD_DAYS);
    expect(renewalAnnual.isRenewalExtension).toBe(true);
    expect(renewalAnnual.periodEnd.getTime()).toBe(
      Date.parse('2026-12-10T00:00:00Z') + ANNUAL_PERIOD_DAYS * 86_400_000
    );
  });

  it('evaluates host lifetime allowance state cleanly', () => {
    expect(getHostLifetimeAllowanceState(4, 5)).toEqual({
      used: 4,
      limit: 5,
      remaining: 1,
      isExhausted: false,
      isUnlimited: false,
    });
    expect(getHostLifetimeAllowanceState(5, 5).isExhausted).toBe(true);
    expect(getHostLifetimeAllowanceState(9, null)).toEqual({
      used: 9,
      limit: null,
      remaining: null,
      isExhausted: false,
      isUnlimited: true,
    });
  });

  it('evaluates D5/D6 gating matrix across host, company, and vendor workflows', () => {
    expect(
      evaluateGatingMatrix({
        role: 'host',
        canTransact: false,
        hostLifetimeUsed: 4,
        hostLifetimeLimit: 5,
        action: 'host_publish_event',
      })
    ).toEqual({ allowed: true });

    expect(
      evaluateGatingMatrix({
        role: 'host',
        canTransact: false,
        hostLifetimeUsed: 5,
        hostLifetimeLimit: 5,
        action: 'host_publish_event',
      })
    ).toEqual({ allowed: false, errorCode: 'SUBSCRIPTION_REQUIRED' });

    expect(
      evaluateGatingMatrix({
        role: 'host',
        canTransact: false,
        action: 'host_invite_only',
      })
    ).toEqual({ allowed: true });

    expect(
      evaluateGatingMatrix({
        role: 'company',
        canTransact: false,
        action: 'company_view_job_board',
      })
    ).toEqual({ allowed: false, errorCode: 'SUBSCRIPTION_REQUIRED' });

    expect(
      evaluateGatingMatrix({
        role: 'company',
        canTransact: false,
        hasExistingContract: true,
        action: 'company_awarded_event_ops',
      })
    ).toEqual({ allowed: true });

    expect(
      evaluateGatingMatrix({
        role: 'vendor',
        canTransact: false,
        action: 'vendor_receive_rfq',
      })
    ).toEqual({ allowed: false, errorCode: 'VENDOR_NOT_ACCEPTING_RFQS' });

    expect(
      evaluateGatingMatrix({
        role: 'vendor',
        canTransact: false,
        action: 'vendor_revise_or_withdraw_quotation',
      })
    ).toEqual({ allowed: true });
  });

  it('computes 7d, 1d, and grace_start reminder windows idempotently', () => {
    const periodEnd = '2026-12-10T00:00:00Z';
    expect(
      getExpiryReminderWindow({
        status: 'active',
        currentPeriodEnd: periodEnd,
        now: '2026-12-01T00:00:00Z',
      })
    ).toBeNull();
    expect(
      getExpiryReminderWindow({
        status: 'active',
        currentPeriodEnd: periodEnd,
        now: '2026-12-04T00:00:00Z',
      })
    ).toBe('7d');
    expect(
      getExpiryReminderWindow({
        status: 'active',
        currentPeriodEnd: periodEnd,
        now: '2026-12-09T12:00:00Z',
        alreadySentWindows: ['7d'],
      })
    ).toBe('1d');
    expect(
      getExpiryReminderWindow({
        status: 'past_due',
        currentPeriodEnd: periodEnd,
        gracePeriodEnd: `2026-12-${10 + GRACE_PERIOD_DAYS}T00:00:00Z`,
        now: '2026-12-11T00:00:00Z',
        alreadySentWindows: ['7d', '1d'],
      })
    ).toBe('grace_start');
  });

  it('keeps the oldest 3 active vendor services and pauses newer overflow services on fallback', () => {
    const toPause = selectVendorServicesToPause(
      [
        { id: 'svc-3', isActive: true, createdAt: '2026-01-03T00:00:00Z' },
        { id: 'svc-1', isActive: true, createdAt: '2026-01-01T00:00:00Z' },
        { id: 'svc-5', isActive: false, createdAt: '2026-01-05T00:00:00Z' },
        { id: 'svc-4', isActive: true, createdAt: '2026-01-04T00:00:00Z' },
        { id: 'svc-2', isActive: true, createdAt: '2026-01-02T00:00:00Z' },
      ],
      3
    );
    expect(toPause).toEqual(['svc-4']);
    expect(selectVendorServicesToPause([], null)).toEqual([]);
  });

  it('detects fair-use warning threshold and maps error codes cleanly', () => {
    expect(isFairUseWarning(79, 100)).toBe(false);
    expect(isFairUseWarning(80, 100)).toBe(true);
    expect(isFairUseWarning(160, 200)).toBe(true);
    expect(isFairUseWarning(50, null)).toBe(false);

    expect(
      assertPlanFeature(
        { canTransact: false, maxEventsLifetime: 5, lifetimeEventsPublished: 5 },
        'publish_event'
      )
    ).toEqual({ allowed: false, reason: 'SUBSCRIPTION_REQUIRED' });
    expect(mapSubscriptionErrorCodeToKey('SUBSCRIPTION_REQUIRED')).toBe(
      'subscriptionRequired'
    );
    expect(mapSubscriptionErrorCodeToKey('VENDOR_NOT_ACCEPTING_RFQS')).toBe(
      'vendorNotAcceptingRfqs'
    );
  });
});

describe('S10 Schemas & i18n Copy Integrity', () => {
  it('validates admin grant, revoke, commission, and checkout schemas', () => {
    expect(
      initiateCheckoutSchema.safeParse({
        planCode: 'company_pro',
        billingCycle: 'annual',
      }).success
    ).toBe(true);

    expect(
      adminSetCommissionRateSchema.safeParse({ party: 'company', pct: 4.25 })
        .success
    ).toBe(true);
    expect(
      adminSetCommissionRateSchema.safeParse({ party: 'company', pct: 2.5 })
        .success
    ).toBe(false);
    expect(
      adminSetCommissionRateSchema.safeParse({ party: 'vendor', pct: 3.125 })
        .success
    ).toBe(false);

    expect(
      adminGrantSubscriptionSchema.safeParse({
        userId: '11111111-1111-4111-8111-111111111111',
        planCode: 'vendor_pro',
        days: 30,
        status: 'trialing',
        reason: 'Launch partner trial access',
      }).success
    ).toBe(true);

    expect(
      adminRevokeSubscriptionSchema.safeParse({
        userId: '11111111-1111-4111-8111-111111111111',
        reason: 'Policy review',
      }).success
    ).toBe(true);
  });

  it('has clean EN & BN pricing/subscription copy with zero legacy Basic/Premium tier names', () => {
    const enPricingStr = JSON.stringify(enMessages.pricing);
    const enSubStr = JSON.stringify(enMessages.subscription);
    const bnPricingStr = JSON.stringify(bnMessages.pricing);
    const bnSubStr = JSON.stringify(bnMessages.subscription);

    expect(enPricingStr).not.toMatch(/Basic|Premium/);
    expect(enSubStr).not.toMatch(/Basic|Premium/);
    expect(bnPricingStr).toContain('হোস্ট');
    expect(bnSubStr).toContain('সাবস্ক্রিপশন');
  });
});
