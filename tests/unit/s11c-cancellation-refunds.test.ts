import { describe, expect, it } from 'vitest';
import enMessages from '../../messages/en.json';
import bnMessages from '../../messages/bn.json';
import vectors from '../fixtures/cancellation-refund-vectors.json';
import { SYSTEM_MESSAGE_KEYS } from '@/features/chat/schemas';
import {
  ALL_NOTIFICATION_TYPES,
  CRITICAL_EMAIL_NOTIFICATION_TYPES,
  isCriticalEmailNotificationType,
} from '@/features/notifications/schemas';
import { renderNotificationEmail } from '@/lib/email/templates';
import {
  computeHostLedgerTotals,
  computeLedgerRefundTotals,
  computePayeeLedgerTotals,
  countStrikesInWindow,
  evaluateCancellationEligibility,
  hasReachedStrikeThreshold,
  planEventCancellationCascade,
  totalRefundedForPayment,
} from '@/lib/payments/helpers';
import {
  calculateMilestoneCancellationSplit,
  cancellationRefundPct,
  getCancellationTierKey,
} from '@/lib/utils/currency';

function collectLeafKeys(obj: unknown, prefix = ''): string[] {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return prefix ? [prefix] : [];
  }
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    keys.push(...collectLeafKeys(v, next));
  }
  return keys.sort();
}

describe('S11c Cancellation Refund Tiers & Milestone Math (D3)', () => {
  it('matches every shared fixture vector and preserves exact sum invariants', () => {
    for (const vec of vectors) {
      const pct = cancellationRefundPct(
        vec.daysBefore,
        vec.isAdvance,
        vec.isPayerCancel
      );
      expect(pct, `${vec.name}: refundPct`).toBe(vec.expectedRefundPct);

      const split = calculateMilestoneCancellationSplit({
        grossAmount: vec.grossAmount,
        commissionRatePct: vec.commissionRatePct,
        daysBefore: vec.daysBefore,
        isAdvance: vec.isAdvance,
        isPayerCancel: vec.isPayerCancel,
      });

      expect(split.refundPct, `${vec.name}: split.refundPct`).toBe(
        vec.expectedRefundPct
      );
      expect(split.refundedAmount, `${vec.name}: refundedAmount`).toBe(
        vec.expectedRefundedAmount
      );
      expect(split.retainedAmount, `${vec.name}: retainedAmount`).toBe(
        vec.expectedRetainedAmount
      );
      expect(
        split.retainedCommissionAmount,
        `${vec.name}: retainedCommissionAmount`
      ).toBe(vec.expectedRetainedCommissionAmount);
      expect(
        split.retainedNetPayoutAmount,
        `${vec.name}: retainedNetPayoutAmount`
      ).toBe(vec.expectedRetainedNetPayoutAmount);

      // Sum exactness invariants in paisa
      const grossPaisa = Math.round(vec.grossAmount * 100);
      const refPaisa = Math.round(split.refundedAmount * 100);
      const retPaisa = Math.round(split.retainedAmount * 100);
      const commPaisa = Math.round(split.retainedCommissionAmount * 100);
      const netPaisa = Math.round(split.retainedNetPayoutAmount * 100);

      expect(refPaisa + retPaisa, `${vec.name}: ref+ret=gross`).toBe(grossPaisa);
      expect(commPaisa + netPaisa, `${vec.name}: comm+net=ret`).toBe(retPaisa);
    }
  });

  it('maps days_before to tier keys accurately', () => {
    expect(getCancellationTierKey(45, true, true)).toBe('gt_30_days');
    expect(getCancellationTierKey(31, true, true)).toBe('gt_30_days');
    expect(getCancellationTierKey(30, true, true)).toBe('d_15_to_30');
    expect(getCancellationTierKey(15, true, true)).toBe('d_15_to_30');
    expect(getCancellationTierKey(14, true, true)).toBe('d_7_to_14');
    expect(getCancellationTierKey(7, true, true)).toBe('d_7_to_14');
    expect(getCancellationTierKey(6, true, true)).toBe('d_1_to_6');
    expect(getCancellationTierKey(1, true, true)).toBe('d_1_to_6');
    expect(getCancellationTierKey(0, true, true)).toBe('d_1_to_6');
    expect(getCancellationTierKey(5, false, true)).toBe('non_advance_full');
    expect(getCancellationTierKey(5, true, false)).toBe('payee_full');
  });
});

describe('S11c Eligibility Matrix & Cascade Planner (D2)', () => {
  const TODAY = '2026-12-01';

  it('enforces host event cancellation rules and blocked states', () => {
    expect(
      evaluateCancellationEligibility({
        targetType: 'event',
        actorRole: 'host',
        status: 'awarded',
        targetDateYmd: '2026-12-02',
        todayDhakaYmd: TODAY,
        milestoneStatuses: ['funded', 'pending'],
      })
    ).toMatchObject({
      canCancel: true,
      daysBefore: 1,
      isPayerCancel: true,
      willRecordStrike: false,
      blockedReasons: [],
    });

    expect(
      evaluateCancellationEligibility({
        targetType: 'event',
        actorRole: 'host',
        status: 'in_progress',
        targetDateYmd: '2026-12-01',
        todayDhakaYmd: TODAY,
        milestoneStatuses: ['funded'],
      })
    ).toMatchObject({
      canCancel: false,
      daysBefore: 0,
      blockedReasons: ['on_or_after_target_date'],
    });

    expect(
      evaluateCancellationEligibility({
        targetType: 'event',
        actorRole: 'host',
        status: 'awarded',
        targetDateYmd: '2026-12-20',
        todayDhakaYmd: TODAY,
        milestoneStatuses: ['funded', 'release_requested'],
      })
    ).toMatchObject({
      canCancel: false,
      blockedReasons: ['pending_release'],
    });

    expect(
      evaluateCancellationEligibility({
        targetType: 'event',
        actorRole: 'host',
        status: 'awarded',
        targetDateYmd: '2026-12-20',
        todayDhakaYmd: TODAY,
        milestoneStatuses: ['funded'],
        cascadedBookingMilestoneStatuses: ['approved_for_release'],
      })
    ).toMatchObject({
      canCancel: false,
      blockedReasons: ['pending_release'],
    });

    expect(
      evaluateCancellationEligibility({
        targetType: 'event',
        actorRole: 'company',
        status: 'awarded',
        targetDateYmd: '2026-12-20',
        todayDhakaYmd: TODAY,
        milestoneStatuses: ['funded'],
      }).blockedReasons
    ).toContain('wrong_role');
  });

  it('enforces company withdrawal and booking cancellation rules', () => {
    expect(
      evaluateCancellationEligibility({
        targetType: 'company_withdrawal',
        actorRole: 'company',
        status: 'in_progress',
        targetDateYmd: '2026-12-10',
        todayDhakaYmd: TODAY,
        milestoneStatuses: ['funded'],
      })
    ).toMatchObject({
      canCancel: true,
      isPayerCancel: false,
      willRecordStrike: true,
    });

    // Company booking: pending_advance allowed even on day-of
    expect(
      evaluateCancellationEligibility({
        targetType: 'booking',
        actorRole: 'company',
        status: 'pending_advance',
        targetDateYmd: '2026-12-01',
        todayDhakaYmd: TODAY,
        milestoneStatuses: ['pending'],
      }).canCancel
    ).toBe(true);

    // Company booking: in_delivery refused
    expect(
      evaluateCancellationEligibility({
        targetType: 'booking',
        actorRole: 'company',
        status: 'in_delivery',
        targetDateYmd: '2026-12-10',
        todayDhakaYmd: TODAY,
        milestoneStatuses: ['funded'],
      }).blockedReasons
    ).toContain('invalid_status');

    // Vendor booking: pending_advance has NO strike
    expect(
      evaluateCancellationEligibility({
        targetType: 'booking',
        actorRole: 'vendor',
        status: 'pending_advance',
        targetDateYmd: '2026-12-01',
        todayDhakaYmd: TODAY,
        milestoneStatuses: ['pending'],
      })
    ).toMatchObject({
      canCancel: true,
      isPayerCancel: false,
      willRecordStrike: false,
    });

    // Vendor booking: in_delivery allowed even on day-of WITH strike
    expect(
      evaluateCancellationEligibility({
        targetType: 'booking',
        actorRole: 'vendor',
        status: 'in_delivery',
        targetDateYmd: '2026-12-01',
        todayDhakaYmd: TODAY,
        milestoneStatuses: ['funded'],
      })
    ).toMatchObject({
      canCancel: true,
      isPayerCancel: false,
      willRecordStrike: true,
    });

    // Vendor booking: delivered refused
    expect(
      evaluateCancellationEligibility({
        targetType: 'booking',
        actorRole: 'vendor',
        status: 'delivered',
        targetDateYmd: '2026-12-10',
        todayDhakaYmd: TODAY,
        milestoneStatuses: ['funded'],
      }).blockedReasons
    ).toContain('invalid_status');

    // Disputed milestone blocks cancellation
    expect(
      evaluateCancellationEligibility({
        targetType: 'booking',
        actorRole: 'vendor',
        status: 'confirmed',
        targetDateYmd: '2026-12-10',
        todayDhakaYmd: TODAY,
        milestoneStatuses: ['disputed'],
      }).blockedReasons
    ).toContain('disputed_milestone');
  });

  it('plans event cancellation cascade accurately', () => {
    const plan = planEventCancellationCascade([
      { id: '1', status: 'pending_advance' },
      { id: '2', status: 'confirmed' },
      { id: '3', status: 'in_delivery' },
      { id: '4', status: 'delivered' },
      { id: '5', status: 'completed' },
      { id: '6', status: 'cancelled' },
    ]);
    expect(plan.toCancel.map((b) => b.id)).toEqual(['1', '2', '3']);
    expect(plan.untouched.map((b) => b.id)).toEqual(['4', '5']);
    expect(plan.alreadyCancelled.map((b) => b.id)).toEqual(['6']);
  });
});

describe('S11c Strike Window & Ledger Refund Totals (D4, D6)', () => {
  it('counts strikes strictly within 90 days and checks threshold >= 3', () => {
    const nowMs = Date.parse('2026-12-26T00:00:00Z');
    const strikes = [
      '2026-12-20T00:00:00Z', // 6d ago -> count
      '2026-11-01T00:00:00Z', // 55d ago -> count
      '2026-09-27T00:00:00Z', // 90d ago -> count (inclusive boundary)
      '2026-09-26T23:59:59Z', // > 90d ago -> exclude
    ];
    expect(countStrikesInWindow(strikes, nowMs)).toBe(3);
    expect(hasReachedStrikeThreshold(2)).toBe(false);
    expect(hasReachedStrikeThreshold(3)).toBe(true);
    expect(hasReachedStrikeThreshold(4)).toBe(true);
  });

  it('computes host totals accurately when refunded_amount is 0 (1-6 day 0% tier)', () => {
    const totals = computeHostLedgerTotals([
      {
        status: 'refunded',
        grossAmount: 30000,
        refundedAmount: 0,
        retainedAmount: 30000,
      },
      {
        status: 'refunded',
        grossAmount: 20000,
        refundedAmount: 10000,
        retainedAmount: 10000,
      },
    ]);
    expect(totals).toEqual({
      paidBdt: 50000,
      inEscrowBdt: 0,
      releasedBdt: 0,
      refundedBdt: 10000,
      retainedBdt: 40000,
    });
  });

  it('includes settled retention payouts in payee totals and separates pending ones', () => {
    const totals = computePayeeLedgerTotals([
      {
        status: 'refunded',
        grossAmount: 50000,
        commissionAmount: 1500,
        netPayoutAmount: 48500,
        retainedAmount: 25000,
        retainedCommissionAmount: 750,
        retainedNetPayoutAmount: 24250,
        retentionPayoutStatus: 'succeeded',
      },
      {
        status: 'refunded',
        grossAmount: 40000,
        commissionAmount: 1200,
        netPayoutAmount: 38800,
        retainedAmount: 10000,
        retainedCommissionAmount: 300,
        retainedNetPayoutAmount: 9700,
        retentionPayoutStatus: 'initiated',
      },
    ]);
    expect(totals.releasedNetBdt).toBe(24250);
    expect(totals.totalCommissionBdt).toBe(750);
    expect(totals.releasedGrossBdt).toBe(25000);
    expect(totals.pendingReleaseNetBdt).toBe(9700);
  });

  it('computes refund ledger totals and per-payment settled refunds', () => {
    const totals = computeLedgerRefundTotals([
      { status: 'succeeded', amount: 15000.5 },
      { status: 'initiated', amount: 5000.25 },
      { status: 'cancelled', amount: 9999 },
    ]);
    expect(totals).toEqual({
      settledRefundBdt: 15000.5,
      pendingRefundBdt: 5000.25,
      totalRefundBdt: 20000.75,
    });

    expect(
      totalRefundedForPayment('pay-1', [
        { status: 'succeeded', amount: 10000, originalPaymentId: 'pay-1' },
        { status: 'initiated', amount: 5000, originalPaymentId: 'pay-1' },
        { status: 'succeeded', amount: 2500, originalPaymentId: 'pay-2' },
      ])
    ).toBe(10000);
  });
});

describe('S11c Localization, Email Templates & EN/BN Parity (D7, D8)', () => {
  it('maintains 100% EN/BN key parity across entire message catalogs', () => {
    const enKeys = collectLeafKeys(enMessages);
    const bnKeys = collectLeafKeys(bnMessages);
    expect(enKeys).toEqual(bnKeys);
  });

  it('covers new notification types, system messages, and critical email flags', () => {
    for (const type of [
      'contract_cancelled',
      'refund_settled',
      'strike_threshold',
    ] as const) {
      expect(ALL_NOTIFICATION_TYPES).toContain(type);
      expect(enMessages.notifications.types[type].title.length).toBeGreaterThan(0);
      expect(bnMessages.notifications.types[type].title.length).toBeGreaterThan(0);
    }

    expect(isCriticalEmailNotificationType('contract_cancelled')).toBe(true);
    expect(isCriticalEmailNotificationType('refund_settled')).toBe(true);
    expect(isCriticalEmailNotificationType('strike_threshold')).toBe(false);
    expect(CRITICAL_EMAIL_NOTIFICATION_TYPES).not.toContain('strike_threshold');

    for (const key of [
      'cancelled_by_payer',
      'cancelled_by_payee',
      'refund_settled',
      'strike_recorded',
    ] as const) {
      expect(SYSTEM_MESSAGE_KEYS).toContain(key);
      expect(enMessages.chat.systemMessages[key].length).toBeGreaterThan(0);
      expect(bnMessages.chat.systemMessages[key].length).toBeGreaterThan(0);
    }

    const emailEn = renderNotificationEmail({
      type: 'refund_settled',
      locale: 'en',
      params: { amount: '15000.00', paymentReference: 'PK-RF-TEST' },
      fallbackTitle: 'Refund settled',
      fallbackBody: 'Your refund settled.',
      appUrl: 'https://plankori.test',
      actionUrl: '/host/payments',
    });
    expect(emailEn.subject.length).toBeGreaterThan(0);
    expect(emailEn.html).toContain('Refund Settled');
    expect(emailEn.html).toContain('15000.00');

    const emailBn = renderNotificationEmail({
      type: 'contract_cancelled',
      locale: 'bn',
      params: { refundedAmount: '15000.00', retainedAmount: '15000.00' },
      fallbackTitle: 'চুক্তি বাতিল',
      fallbackBody: 'চুক্তি বাতিল হয়েছে।',
      appUrl: 'https://plankori.test',
      actionUrl: '/host/events',
    });
    expect(emailBn.subject.length).toBeGreaterThan(0);
  });
});
