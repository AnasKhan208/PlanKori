import { describe, expect, it } from 'vitest';
import enMessages from '../../messages/en.json';
import bnMessages from '../../messages/bn.json';
import milestoneVectors from '../fixtures/milestone-schedule-vectors.json';
import { SYSTEM_MESSAGE_KEYS } from '@/features/chat/schemas';
import { ALL_NOTIFICATION_TYPES } from '@/features/notifications/schemas';
import {
  approveMilestoneReleaseSchema,
  parseLedgerSearchParams,
  requestMilestoneReleaseSchema,
} from '@/features/payments/schemas';
import { evaluateEventCompletionReadiness } from '@/lib/constants/state-transitions';
import {
  computeAutoApproveAfter,
  computeHostLedgerTotals,
  computePayeeLedgerTotals,
  formatReceiptPartyLabel,
  formatRemainingAutoApproval,
  getMilestoneReleaseEligibility,
  getSettlementResultState,
  maskGatewayTransactionId,
} from '@/lib/payments/helpers';
import { calculateMilestoneSchedule } from '@/lib/utils/currency';

const UUID_1 = '11111111-1111-4111-8111-111111111111';

describe('S11b Release Eligibility, Auto-Approval, Settlement, Completion & Ledger Helpers', () => {
  it('enforces release eligibility across Track 1 and Track 2 milestone types and contract states', () => {
    // Pending -> not_funded
    expect(
      getMilestoneReleaseEligibility({
        track: 'host_to_company',
        milestoneType: 'advance',
        status: 'pending',
        eventStatus: 'in_progress',
      })
    ).toEqual({ canRequest: false, reason: 'not_funded' });

    // Advance & mid requestable as soon as funded on active contract
    expect(
      getMilestoneReleaseEligibility({
        track: 'host_to_company',
        milestoneType: 'advance',
        status: 'funded',
        eventStatus: 'in_progress',
      })
    ).toEqual({ canRequest: true });

    expect(
      getMilestoneReleaseEligibility({
        track: 'company_to_vendor',
        milestoneType: 'milestone',
        status: 'funded',
        bookingStatus: 'confirmed',
      })
    ).toEqual({ canRequest: true });

    // Track 2 final requires booking delivered
    expect(
      getMilestoneReleaseEligibility({
        track: 'company_to_vendor',
        milestoneType: 'final',
        status: 'funded',
        bookingStatus: 'in_delivery',
      })
    ).toEqual({ canRequest: false, reason: 'not_deliverable_booking' });

    expect(
      getMilestoneReleaseEligibility({
        track: 'company_to_vendor',
        milestoneType: 'final',
        status: 'funded',
        bookingStatus: 'delivered',
      })
    ).toEqual({ canRequest: true });

    // Track 1 final requires event in_progress + ready_for_completion_at
    expect(
      getMilestoneReleaseEligibility({
        track: 'host_to_company',
        milestoneType: 'final',
        status: 'funded',
        eventStatus: 'in_progress',
        eventReadyForCompletionAt: null,
      })
    ).toEqual({ canRequest: false, reason: 'not_deliverable_event' });

    expect(
      getMilestoneReleaseEligibility({
        track: 'host_to_company',
        milestoneType: 'final',
        status: 'funded',
        eventStatus: 'in_progress',
        eventReadyForCompletionAt: '2026-12-09T10:00:00Z',
      })
    ).toEqual({ canRequest: true });

    // Already requested / approved / released
    expect(
      getMilestoneReleaseEligibility({
        track: 'company_to_vendor',
        milestoneType: 'advance',
        status: 'release_requested',
        bookingStatus: 'confirmed',
      })
    ).toEqual({ canRequest: false, reason: 'already_requested' });

    expect(
      getMilestoneReleaseEligibility({
        track: 'company_to_vendor',
        milestoneType: 'advance',
        status: 'approved_for_release',
        bookingStatus: 'confirmed',
      })
    ).toEqual({ canRequest: false, reason: 'already_approved' });

    expect(
      getMilestoneReleaseEligibility({
        track: 'company_to_vendor',
        milestoneType: 'advance',
        status: 'released',
        bookingStatus: 'confirmed',
      })
    ).toEqual({ canRequest: false, reason: 'already_released' });
  });

  it('sets 72-hour auto_approve_after ONLY on or after service/event date in Asia/Dhaka', () => {
    // 2026-12-08T17:30:00Z = 2026-12-08 23:30 Asia/Dhaka (still Dec 8 in Dhaka!)
    expect(
      computeAutoApproveAfter('2026-12-08T17:30:00.000Z', '2026-12-09')
    ).toBeNull();

    // 2026-12-08T18:00:00Z = 2026-12-09 00:00 Asia/Dhaka (exact midnight boundary on Dec 9!)
    expect(
      computeAutoApproveAfter('2026-12-08T18:00:00.000Z', '2026-12-09')
    ).toBe('2026-12-11T18:00:00.000Z');

    // After date
    expect(
      computeAutoApproveAfter('2026-12-10T06:00:00.000Z', '2026-12-09')
    ).toBe('2026-12-13T06:00:00.000Z');

    // Countdown formatter
    const rem = formatRemainingAutoApproval(
      '2026-12-11T18:30:00.000Z',
      Date.parse('2026-12-09T18:00:00.000Z')
    );
    expect(rem).toEqual({ expired: false, hours: 48, minutes: 30 });
    expect(
      formatRemainingAutoApproval(
        '2026-12-09T18:00:00.000Z',
        Date.parse('2026-12-09T18:00:00.000Z')
      )
    ).toEqual({ expired: true, hours: 0, minutes: 0 });
  });

  it('computes settlement target states for sandbox_auto and admin_manual', () => {
    expect(getSettlementResultState('sandbox_auto')).toEqual({
      nextMilestoneStatus: 'released',
      createsPayoutImmediately: true,
      payoutMetadataMode: 'sandbox_simulated',
    });
    expect(getSettlementResultState('admin_manual')).toEqual({
      nextMilestoneStatus: 'approved_for_release',
      createsPayoutImmediately: false,
      payoutMetadataMode: null,
    });
  });

  it('preserves net = gross - commission across all shared milestone schedule vectors', () => {
    for (const vec of milestoneVectors) {
      const rows = calculateMilestoneSchedule({
        totalAmount: vec.totalAmount,
        commissionRatePct: vec.commissionRatePct,
        eventDate: vec.eventDate,
        eventEndDate: vec.eventEndDate,
        awardDate: vec.awardDate,
      });
      expect(rows).toHaveLength(3);
      for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i]!;
        const exp = vec.expected[i]!;
        expect(row.grossAmount).toBe(exp.grossAmount);
        expect(row.commissionAmount).toBe(exp.commissionAmount);
        expect(row.netPayoutAmount).toBe(exp.netPayoutAmount);
        expect(
          Math.round((row.commissionAmount + row.netPayoutAmount) * 100)
        ).toBe(Math.round(row.grossAmount * 100));
      }
    }
  });

  it('evaluates 6-condition event completion readiness accurately', () => {
    const blocked = evaluateEventCompletionReadiness({
      eventStatus: 'in_progress',
      hasEventDatePassed: true,
      bookingStatuses: ['completed', 'confirmed'],
      readyForCompletionAt: '2026-12-09T10:00:00Z',
      finalMilestoneStatus: 'release_requested',
    });
    expect(blocked.allBookingsClosed).toBe(false);
    expect(blocked.openBookingsCount).toBe(1);
    expect(blocked.canHostApproveFinalAndComplete).toBe(false);

    const ready = evaluateEventCompletionReadiness({
      eventStatus: 'in_progress',
      hasEventDatePassed: true,
      bookingStatuses: ['completed', 'cancelled'],
      readyForCompletionAt: '2026-12-09T10:00:00Z',
      finalMilestoneStatus: 'release_requested',
    });
    expect(ready.isFinalFunded).toBe(true);
    expect(ready.isFinalRequested).toBe(true);
    expect(ready.isFinalApproved).toBe(false);
    expect(ready.canHostApproveFinalAndComplete).toBe(true);

    const approved = evaluateEventCompletionReadiness({
      eventStatus: 'in_progress',
      hasEventDatePassed: true,
      bookingStatuses: ['completed'],
      readyForCompletionAt: '2026-12-09T10:00:00Z',
      finalMilestoneStatus: 'approved_for_release',
    });
    expect(approved.isFinalApproved).toBe(true);
    expect(approved.canHostApproveFinalAndComplete).toBe(false);
  });

  it('computes host and payee ledger totals accurately in paisa', () => {
    const hostTotals = computeHostLedgerTotals([
      { status: 'released', grossAmount: 30000.3, refundedAmount: 0 },
      { status: 'funded', grossAmount: 40000.4, refundedAmount: 0 },
      { status: 'release_requested', grossAmount: 10000, refundedAmount: 0 },
      { status: 'refunded', grossAmount: 15000, refundedAmount: 15000 },
      { status: 'pending', grossAmount: 30000.31, refundedAmount: 0 },
    ]);
    expect(hostTotals).toEqual({
      paidBdt: 95000.7,
      inEscrowBdt: 50000.4,
      releasedBdt: 30000.3,
      refundedBdt: 15000,
      retainedBdt: 0,
    });

    const payeeTotals = computePayeeLedgerTotals([
      {
        status: 'released',
        grossAmount: 30000,
        commissionAmount: 900,
        netPayoutAmount: 29100,
      },
      {
        status: 'release_requested',
        grossAmount: 40000,
        commissionAmount: 1200,
        netPayoutAmount: 38800,
      },
      {
        status: 'funded',
        grossAmount: 30000,
        commissionAmount: 900,
        netPayoutAmount: 29100,
      },
    ]);
    expect(payeeTotals).toEqual({
      releasedNetBdt: 29100,
      pendingReleaseNetBdt: 67900,
      totalCommissionBdt: 900,
      releasedGrossBdt: 30000,
    });
  });

  it('masks gateway transaction IDs and builds S9-safe receipt labels with zero contact leakage', () => {
    expect(maskGatewayTransactionId(null)).toBeNull();
    expect(maskGatewayTransactionId('  ')).toBeNull();
    expect(maskGatewayTransactionId('ABC')).toBe('****');
    expect(maskGatewayTransactionId('TRX123456789')).toBe('****6789');

    expect(
      formatReceiptPartyLabel({
        role: 'host',
        hostFullName: 'Arif Rahman',
        isPostAward: false,
      })
    ).toBe('Host');
    expect(
      formatReceiptPartyLabel({
        role: 'host',
        hostFullName: 'Arif Rahman',
        isPostAward: true,
      })
    ).toBe('Arif');
    expect(
      formatReceiptPartyLabel({
        role: 'host',
        hostFullName: 'host@example.com',
        isPostAward: true,
      })
    ).toBe('Host');
    expect(
      formatReceiptPartyLabel({
        role: 'company',
        companyName: 'Utsab Events',
      })
    ).toBe('Utsab Events');
    expect(
      formatReceiptPartyLabel({
        role: 'vendor',
        vendorBusinessName: 'Nawab Catering',
      })
    ).toBe('Nawab Catering');
    expect(formatReceiptPartyLabel({ role: 'platform' })).toBe(
      'PlanKori Escrow'
    );
  });

  it('validates release schemas and ledger search params', () => {
    expect(
      requestMilestoneReleaseSchema.safeParse({
        milestoneId: UUID_1,
        note: '  Done  ',
      }).success
    ).toBe(true);
    expect(
      requestMilestoneReleaseSchema.safeParse({
        milestoneId: UUID_1,
        note: 'A'.repeat(501),
      }).success
    ).toBe(false);
    expect(
      approveMilestoneReleaseSchema.safeParse({ milestoneId: 'bad' }).success
    ).toBe(false);

    expect(
      parseLedgerSearchParams({
        tab: 'milestones',
        eventId: UUID_1,
        status: 'succeeded',
        from: '2026-12-01',
        to: '2026-12-31',
        page: '3',
      })
    ).toEqual({
      tab: 'milestones',
      eventId: UUID_1,
      status: 'succeeded',
      from: '2026-12-01',
      to: '2026-12-31',
      page: 3,
    });
  });

  it('provides localized EN and BN copy for S11b notification types and system message keys', () => {
    const enNotifs = enMessages.notifications.types as Record<
      string,
      { title: string; body: string }
    >;
    const bnNotifs = bnMessages.notifications.types as Record<
      string,
      { title: string; body: string }
    >;
    for (const key of ALL_NOTIFICATION_TYPES) {
      expect(enNotifs[key]?.title.trim().length).toBeGreaterThan(0);
      expect(bnNotifs[key]?.title.trim().length).toBeGreaterThan(0);
    }

    const enSys = enMessages.chat.systemMessages as Record<string, string>;
    const bnSys = bnMessages.chat.systemMessages as Record<string, string>;
    for (const key of SYSTEM_MESSAGE_KEYS) {
      expect(enSys[key]?.trim().length).toBeGreaterThan(0);
      expect(bnSys[key]?.trim().length).toBeGreaterThan(0);
    }
  });
});
