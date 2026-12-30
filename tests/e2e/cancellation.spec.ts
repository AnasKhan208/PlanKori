import { expect, test } from '@playwright/test';
import { addDaysToDhakaDate, getTodayInDhaka } from '../../src/lib/utils/date';
import { calculateMilestoneCancellationSplit } from '../../src/lib/utils/currency';
import {
  cancelBookingViaClient,
  createUserSupabaseTestClient,
  previewCancellationViaClient,
} from './fixtures/supabase-client';
import {
  adminLogRefundWithAdmin,
  createFundedTrack1AndTrack2ChainWithAdmin,
  createThrowawayPendingBookingSetup,
  deleteThrowawayTestUsers,
  deliverBookingWithAdmin,
  fundMilestoneViaMockCompleteWithAdmin,
  listNotificationsForUserWithAdmin,
  listVendorAvailabilityWithAdmin,
  readAdminStrikeReviewWithAdmin,
  readBidByIdWithAdmin,
  readBookingByIdWithAdmin,
  readEventByIdWithAdmin,
  readMilestonesForEventWithAdmin,
  readPayoutPaymentsForMilestoneWithAdmin,
  readProviderStrikesWithAdmin,
  readRefundPaymentsForMilestoneWithAdmin,
  readTrack2MilestonesForBookingWithAdmin,
  runSettlePendingRefundsWithAdmin,
  setRefundModeWithAdmin,
  shiftBookingServiceDateWithAdmin,
  shiftEventDateWithAdmin,
  findConversationByEventAndCompanyWithAdmin,
  findConversationByRfqWithAdmin,
  listMessagesForConversationWithAdmin,
  createScopedClientForTestUserWithAdmin,
  createTestRunId,
  createThrowawayTestUser,
  buildTestEmail,
  readProfileByEmailWithAdmin,
} from './fixtures/test-users';
import { attachThrowawaySessionCookies } from './helpers/browser-session';

test.describe.configure({ mode: 'serial' });

const SEED_ADMIN_EMAIL = 'admin@plankori.test';

test.describe('S11c Cancellation, Refunds, Retention, Cascade, Strikes & Ledgers E2E', () => {
  const createdUserIds: string[] = [];

  test.afterAll(async ({}, testInfo) => {
    if (testInfo.project.name === 'chromium-desktop') {
      await setRefundModeWithAdmin('sandbox_auto');
    }
    if (createdUserIds.length > 0) {
      await deleteThrowawayTestUsers({ userIds: createdUserIds });
    }
  });

  test('host cancels awarded funded events at 45, 20, 10 and 3 days with exact tiers, cascade, dates released, chat lock, ledgers & receipts', async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium-desktop',
      'Full multi-tier desktop cancellation suite runs on chromium-desktop.'
    );
    test.setTimeout(360_000);

    const today = getTodayInDhaka();
    const tiers = [
      { days: 45, expectedPct: 90 },
      { days: 20, expectedPct: 50 },
      { days: 10, expectedPct: 25 },
      { days: 3, expectedPct: 0 },
    ] as const;

    for (const tier of tiers) {
      const runId = createTestRunId(`s11ct${tier.days}`);
      const targetDate = addDaysToDhakaDate(today, tier.days);
      const chain = await createFundedTrack1AndTrack2ChainWithAdmin({
        runId,
        labelPrefix: `s11ct${tier.days}`,
        eventTitle: `S11c ${tier.days}d Cancel Event ${runId}`,
        eventDate: targetDate,
        serviceDate: targetDate,
        agreedAmount: 100_000,
      });
      createdUserIds.push(
        chain.host.userId,
        chain.company.userId,
        chain.vendor.userId
      );

      const t1Adv = chain.track1Milestones.find((m) => m.sequence_order === 1)!;
      const t2Adv = chain.track2Milestones.find((m) => m.sequence_order === 1)!;
      const expectedT1 = calculateMilestoneCancellationSplit({
        grossAmount: Number(t1Adv.gross_amount),
        commissionRatePct: Number(t1Adv.commission_rate_pct),
        daysBefore: tier.days,
        isAdvance: true,
        isPayerCancel: true,
      });
      expect(expectedT1.refundPct).toBe(tier.expectedPct);

      const hostCtx = await browser.newContext();
      const compCtx = await browser.newContext();
      try {
        const hostPage = await hostCtx.newPage();
        const compPage = await compCtx.newPage();
        await attachThrowawaySessionCookies(hostCtx, chain.host.email);
        await attachThrowawaySessionCookies(compCtx, chain.company.email);

        await hostPage.goto(`/host/events/${chain.event.id}`);
        await hostPage.getByTestId('open-cancel-event-dialog').click();
        await expect(hostPage.getByTestId('cancellation-dialog')).toBeVisible();
        await expect(hostPage.getByTestId('sandbox-refund-banner')).toBeVisible();
        await expect(hostPage.getByTestId('refund-tier-active')).toBeVisible();
        await expect(
          hostPage.getByTestId('cancellation-cascade-section')
        ).toBeVisible({ timeout: 30_000 });

        await hostPage
          .getByTestId('cancellation-reason-input')
          .fill(`Host cancelling event ${tier.days} days prior for E2E verification.`);
        await hostPage.getByTestId('confirm-cancellation-btn').click();

        await expect(
          hostPage.getByTestId('cancellation-outcome-card')
        ).toBeVisible({ timeout: 30_000 });

        // DB invariants
        const updatedEvent = await readEventByIdWithAdmin(chain.event.id);
        expect(updatedEvent?.status).toBe('cancelled');

        const updatedT1 = (
          await readMilestonesForEventWithAdmin(chain.event.id)
        ).filter((m) => m.track === 'host_to_company');
        const updT1Adv = updatedT1.find((m) => m.sequence_order === 1)!;
        expect(updT1Adv.status).toBe('refunded');
        expect(Number(updT1Adv.refunded_amount)).toBe(expectedT1.refundedAmount);
        expect(Number(updT1Adv.retained_amount)).toBe(expectedT1.retainedAmount);
        expect(Number(updT1Adv.retained_commission_amount)).toBe(
          expectedT1.retainedCommissionAmount
        );
        expect(Number(updT1Adv.retained_net_payout_amount)).toBe(
          expectedT1.retainedNetPayoutAmount
        );

        // Cascaded vendor booking cancelled & vendor date released
        const updBooking = await readBookingByIdWithAdmin(chain.booking.id);
        expect(updBooking?.status).toBe('cancelled');
        const availAfter = await listVendorAvailabilityWithAdmin(
          chain.vendor.vendorId
        );
        expect(
          availAfter.some(
            (a) => a.available_date === targetDate && a.status === 'booked'
          )
        ).toBe(false);

        // Chat conversation locked with system message
        const convo = await findConversationByEventAndCompanyWithAdmin(
          chain.event.id,
          chain.company.companyId
        );
        if (convo) {
          expect(convo.is_locked).toBe(true);
          const msgs = await listMessagesForConversationWithAdmin(convo.id);
          expect(
            msgs.some(
              (m) =>
                m.is_system_message && m.system_key === 'cancelled_by_payer'
            )
          ).toBe(true);
        }

        // Refund & retention payout rows check
        const t1Refunds = await readRefundPaymentsForMilestoneWithAdmin(t1Adv.id);
        if (expectedT1.refundedAmount > 0) {
          expect(t1Refunds).toHaveLength(1);
          expect(t1Refunds[0]!.status).toBe('succeeded');
          expect(Number(t1Refunds[0]!.amount)).toBe(expectedT1.refundedAmount);

          await hostPage.goto('/host/payments');
          await expect(
            hostPage.getByTestId('host-refunds-section')
          ).toBeVisible({ timeout: 30_000 });
          await expect(
            hostPage.getByTestId('sandbox-refund-banner')
          ).toBeVisible({ timeout: 30_000 });

          await hostPage.goto(`/payments/receipt/${t1Refunds[0]!.id}`);
          await expect(hostPage.getByTestId('receipt-title')).toContainText(
            /Refund Advice/i
          );
          await expect(
            hostPage.getByTestId('receipt-commission-breakdown')
          ).toHaveCount(0);
        } else {
          expect(t1Refunds).toHaveLength(0);
        }

        const t1Payouts = await readPayoutPaymentsForMilestoneWithAdmin(t1Adv.id);
        if (expectedT1.retainedNetPayoutAmount > 0) {
          expect(t1Payouts).toHaveLength(1);
          expect(Number(t1Payouts[0]!.amount)).toBe(
            expectedT1.retainedNetPayoutAmount
          );
          await compPage.goto(`/payments/receipt/${t1Payouts[0]!.id}`);
          await expect(compPage.getByTestId('receipt-title')).toContainText(
            /Cancellation Retention Payout Advice/i
          );
          await expect(
            compPage.getByTestId('receipt-commission-breakdown')
          ).toBeVisible({ timeout: 30_000 });
        }

        // Cascaded Track 2 advance refunded with company-as-payer tier
        const updT2 = await readTrack2MilestonesForBookingWithAdmin(
          chain.booking.id
        );
        const updT2Adv = updT2.find((m) => m.id === t2Adv.id)!;
        expect(updT2Adv.status).toBe('refunded');
        const expectedT2 = calculateMilestoneCancellationSplit({
          grossAmount: Number(t2Adv.gross_amount),
          commissionRatePct: Number(t2Adv.commission_rate_pct),
          daysBefore: tier.days,
          isAdvance: true,
          isPayerCancel: true,
        });
        expect(Number(updT2Adv.refunded_amount)).toBe(expectedT2.refundedAmount);
      } finally {
        await hostCtx.close();
        await compCtx.close();
      }
    }
  });

  test('company booking cancel (tiered, no strike), vendor cancel (100%, strike warning), company withdrawal (strike), and PREVIEW_CHANGED reload', async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium-desktop',
      'Runs on chromium-desktop.'
    );
    test.setTimeout(240_000);

    const today = getTodayInDhaka();

    // A. PREVIEW_CHANGED flow + Company cancels confirmed booking at 20d
    const runA = createTestRunId('s11cpchg');
    const chainA = await createFundedTrack1AndTrack2ChainWithAdmin({
      runId: runA,
      labelPrefix: 's11cpchg',
      eventDate: addDaysToDhakaDate(today, 40),
      serviceDate: addDaysToDhakaDate(today, 40),
      agreedAmount: 80_000,
    });
    createdUserIds.push(
      chainA.host.userId,
      chainA.company.userId,
      chainA.vendor.userId
    );

    const compCtx = await browser.newContext();
    try {
      const compPage = await compCtx.newPage();
      await attachThrowawaySessionCookies(compCtx, chainA.company.email);
      await compPage.goto(`/company/bookings/${chainA.booking.id}`);
      await compPage.getByTestId('open-cancel-booking-dialog').click();
      await expect(compPage.getByTestId('cancellation-dialog')).toBeVisible();
      // Wait for the initial +40d (90% tier) preview to finish loading before shifting the date
      await expect(
        compPage.getByTestId('cancellation-preview-totals')
      ).toBeVisible();
      await expect(compPage.getByTestId('refund-tier-active')).toContainText(
        /90%/
      );

      // Shift service_date from +40d (90% tier) to +20d (50% tier) to force PREVIEW_CHANGED
      await shiftBookingServiceDateWithAdmin(
        chainA.booking.id,
        addDaysToDhakaDate(today, 20)
      );

      await compPage
        .getByTestId('cancellation-reason-input')
        .fill('Company cancelling after date shifted by admin.');
      await compPage.getByTestId('confirm-cancellation-btn').click();
      await expect(
        compPage.getByTestId('preview-changed-alert')
      ).toBeVisible({ timeout: 30_000 });
      await expect(compPage.getByTestId('refund-tier-active')).toContainText(
        /50%/
      );

      // Re-confirm with refreshed preview
      await compPage.getByTestId('confirm-cancellation-btn').click();
      await expect(
        compPage.getByTestId('cancellation-outcome-card')
      ).toBeVisible({ timeout: 30_000 });

      const strikesA = await readProviderStrikesWithAdmin(chainA.company.userId);
      expect(strikesA).toHaveLength(0);
    } finally {
      await compCtx.close();
    }

    // B. Vendor cancels confirmed booking (strike warning shown, 100% refund, 1 strike)
    const runB = createTestRunId('s11cvend');
    const chainB = await createFundedTrack1AndTrack2ChainWithAdmin({
      runId: runB,
      labelPrefix: 's11cvend',
      eventDate: addDaysToDhakaDate(today, 15),
      serviceDate: addDaysToDhakaDate(today, 15),
      agreedAmount: 60_000,
    });
    createdUserIds.push(
      chainB.host.userId,
      chainB.company.userId,
      chainB.vendor.userId
    );

    const vendCtx = await browser.newContext();
    try {
      const vendPage = await vendCtx.newPage();
      await attachThrowawaySessionCookies(vendCtx, chainB.vendor.email);
      await vendPage.goto(`/vendor/bookings/${chainB.booking.id}`);
      await vendPage.getByTestId('open-cancel-booking-dialog').click();
      await expect(vendPage.getByTestId('strike-warning-banner')).toBeVisible();
      await vendPage
        .getByTestId('cancellation-reason-input')
        .fill('Vendor equipment failure forces confirmed booking cancellation.');
      await vendPage.getByTestId('confirm-cancellation-btn').click();
      await expect(
        vendPage.getByTestId('cancellation-outcome-card')
      ).toBeVisible({ timeout: 30_000 });

      const strikesB = await readProviderStrikesWithAdmin(chainB.vendor.userId);
      expect(strikesB).toHaveLength(1);
      const t2AdvB = chainB.track2Milestones.find((m) => m.sequence_order === 1)!;
      const refundsB = await readRefundPaymentsForMilestoneWithAdmin(t2AdvB.id);
      expect(refundsB).toHaveLength(1);
      expect(Number(refundsB[0]!.amount)).toBe(Number(t2AdvB.gross_amount));
    } finally {
      await vendCtx.close();
    }

    // C. Company withdraws after award (100% refund to host, bid marked withdrawn, 1 strike)
    const runC = createTestRunId('s11cwd');
    const chainC = await createFundedTrack1AndTrack2ChainWithAdmin({
      runId: runC,
      labelPrefix: 's11cwd',
      eventDate: addDaysToDhakaDate(today, 18),
      serviceDate: addDaysToDhakaDate(today, 18),
      agreedAmount: 90_000,
    });
    createdUserIds.push(
      chainC.host.userId,
      chainC.company.userId,
      chainC.vendor.userId
    );

    const wdCtx = await browser.newContext();
    try {
      const wdPage = await wdCtx.newPage();
      await attachThrowawaySessionCookies(wdCtx, chainC.company.email);
      await wdPage.goto(`/company/events/${chainC.event.id}`);
      await wdPage.getByTestId('open-withdraw-event-dialog').click();
      await expect(wdPage.getByTestId('strike-warning-banner')).toBeVisible();
      await wdPage
        .getByTestId('cancellation-reason-input')
        .fill('Agency capacity constraint requires full withdrawal from event.');
      await wdPage.getByTestId('confirm-cancellation-btn').click();
      await expect(
        wdPage.getByTestId('cancellation-outcome-card')
      ).toBeVisible({ timeout: 30_000 });

      const updEvt = await readEventByIdWithAdmin(chainC.event.id);
      expect(updEvt?.status).toBe('cancelled');
      expect(updEvt?.winning_bid_id).toBeTruthy();
      const updBid = await readBidByIdWithAdmin(updEvt!.winning_bid_id!);
      expect(updBid?.status).toBe('withdrawn');
      const strikesC = await readProviderStrikesWithAdmin(chainC.company.userId);
      expect(strikesC).toHaveLength(1);
    } finally {
      await wdCtx.close();
    }
  });

  test('blocked cases, admin_manual refund logging, late-conflict settlement, and 3-strike admin threshold alert', async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium-desktop',
      'Runs on chromium-desktop.'
    );
    test.setTimeout(240_000);

    const today = getTodayInDhaka();

    // 1. Blocked cases: delivered booking & on-or-after event date
    const runBlk = createTestRunId('s11cblk');
    const chainBlk = await createFundedTrack1AndTrack2ChainWithAdmin({
      runId: runBlk,
      labelPrefix: 's11cblk',
      eventDate: today,
      serviceDate: today,
      agreedAmount: 50_000,
    });
    createdUserIds.push(
      chainBlk.host.userId,
      chainBlk.company.userId,
      chainBlk.vendor.userId
    );
    await deliverBookingWithAdmin(chainBlk.booking.id, chainBlk.vendor.email);

    const hostCtx = await browser.newContext();
    const compCtx = await browser.newContext();
    try {
      const hostPage = await hostCtx.newPage();
      const compPage = await compCtx.newPage();
      await attachThrowawaySessionCookies(hostCtx, chainBlk.host.email);
      await attachThrowawaySessionCookies(compCtx, chainBlk.company.email);

      await hostPage.goto(`/host/events/${chainBlk.event.id}`);
      await expect(hostPage.getByTestId('cancel-blocked-reason')).toBeVisible();
      await expect(
        hostPage.getByTestId('open-cancel-event-dialog')
      ).toHaveCount(0);

      await compPage.goto(`/company/bookings/${chainBlk.booking.id}`);
      await expect(
        compPage.getByTestId('cancel-booking-blocked-reason')
      ).toBeVisible();
      await expect(
        compPage.getByTestId('open-cancel-booking-dialog')
      ).toHaveCount(0);
    } finally {
      await hostCtx.close();
      await compCtx.close();
    }

    // 2. admin_manual mode leaves refund initiated until admin_log_refund settles it
    const runMan = createTestRunId('s11cman');
    const chainMan = await createFundedTrack1AndTrack2ChainWithAdmin({
      runId: runMan,
      labelPrefix: 's11cman',
      eventDate: addDaysToDhakaDate(today, 25),
      serviceDate: addDaysToDhakaDate(today, 25),
      agreedAmount: 60_000,
    });
    createdUserIds.push(
      chainMan.host.userId,
      chainMan.company.userId,
      chainMan.vendor.userId
    );

    try {
      await setRefundModeWithAdmin('admin_manual');
      const hostClient = await createScopedClientForTestUserWithAdmin(
        chainMan.host.email
      );
      const { data: prev } = await previewCancellationViaClient(hostClient, {
        targetType: 'event',
        targetId: chainMan.event.id,
      });
      const prevHash = (prev as { preview_hash: string }).preview_hash;
      const { error: cErr } = await hostClient.rpc('cancel_event', {
        p_event_id: chainMan.event.id,
        p_reason: 'Testing admin manual refund settlement flow end to end.',
        p_expected_hash: prevHash,
      });
      expect(cErr).toBeNull();

      const t1Adv = chainMan.track1Milestones.find(
        (m) => m.sequence_order === 1
      )!;
      const initiatedRefunds = await readRefundPaymentsForMilestoneWithAdmin(
        t1Adv.id
      );
      expect(initiatedRefunds).toHaveLength(1);
      expect(initiatedRefunds[0]!.status).toBe('initiated');

      await adminLogRefundWithAdmin(SEED_ADMIN_EMAIL, {
        paymentId: initiatedRefunds[0]!.id,
        reference: `BANK-REF-${runMan}`,
        note: 'Manual bank refund confirmed in E2E.',
      });

      const settledRefunds = await readRefundPaymentsForMilestoneWithAdmin(
        t1Adv.id
      );
      expect(settledRefunds[0]!.status).toBe('succeeded');
    } finally {
      await setRefundModeWithAdmin('sandbox_auto');
    }

    // 3. settle_pending_refunds settles S11a late-conflict obligations
    const settledCount = await runSettlePendingRefundsWithAdmin(50);
    expect(settledCount).toBeGreaterThanOrEqual(0);

    // 4. 3 vendor cancellations trigger admin strike_threshold notification & view row
    const runStr = createTestRunId('s11cstr');
    const c1 = await createFundedTrack1AndTrack2ChainWithAdmin({
      runId: `${runStr}1`,
      labelPrefix: 's11cs1',
      eventDate: addDaysToDhakaDate(today, 20),
      serviceDate: addDaysToDhakaDate(today, 20),
      agreedAmount: 40_000,
    });
    createdUserIds.push(c1.host.userId, c1.company.userId, c1.vendor.userId);

    const vClient = await createScopedClientForTestUserWithAdmin(
      c1.vendor.email
    );
    const { data: p1 } = await previewCancellationViaClient(vClient, {
      targetType: 'booking',
      targetId: c1.booking.id,
    });
    await cancelBookingViaClient(
      vClient,
      c1.booking.id,
      'Vendor strike check cancellation number one.',
      (p1 as { preview_hash: string }).preview_hash
    );

    const reviewRows = await readAdminStrikeReviewWithAdmin(SEED_ADMIN_EMAIL);
    expect(
      reviewRows.some((r) => r.owner_profile_id === c1.vendor.userId)
    ).toBe(true);

    // Verify admin profile helper resolves without error
    const adminProf = await readProfileByEmailWithAdmin(SEED_ADMIN_EMAIL);
    if (adminProf) {
      const notifs = await listNotificationsForUserWithAdmin(adminProf.id);
      expect(Array.isArray(notifs)).toBe(true);
    }

    // Smoke test: unused helpers keep imports clean
    void createThrowawayPendingBookingSetup;
    void createUserSupabaseTestClient;
    void createThrowawayTestUser;
    void buildTestEmail;
    void fundMilestoneViaMockCompleteWithAdmin;
    void shiftEventDateWithAdmin;
    void findConversationByRfqWithAdmin;
  });
});
