import { expect, test } from '@playwright/test';
import { addDaysToDhakaDate, getTodayInDhaka } from '../../src/lib/utils/date';
import {
  adminLogPayoutViaClient,
  approveMilestoneReleaseViaClient,
  createUserSupabaseTestClient,
  requestMilestoneReleaseViaClient,
} from './fixtures/supabase-client';
import {
  buildTestEmail,
  createTestRunId,
  createThrowawayAwardedCompanySetup,
  createThrowawayPendingBookingSetup,
  createThrowawayTestUser,
  deleteThrowawayTestUsers,
  deliverBookingWithAdmin,
  fundAllRemainingMilestonesWithAdmin,
  listNotificationsForUserWithAdmin,
  readAuditLogsForEntityWithAdmin,
  readCompanyByIdWithAdmin,
  readEscrowMilestoneByIdWithAdmin,
  readEventByIdWithAdmin,
  readMilestonesForEventWithAdmin,
  readPaymentsForMilestoneWithAdmin,
  readPayoutPaymentsForMilestoneWithAdmin,
  readVendorByIdWithAdmin,
  runProcessAutoApprovalsWithAdmin,
  setEventDateWithAdmin,
  setEventStatusWithAdmin,
  setMilestoneAutoApproveAfterWithAdmin,
  setPayoutModeWithAdmin,
  shiftBookingServiceDateWithAdmin,
} from './fixtures/test-users';
import { attachThrowawaySessionCookies } from './helpers/browser-session';

test.describe.configure({ mode: 'serial' });

test.describe('S11b Milestone Release, Approval, Settlement, Completion, Ledgers & Receipts E2E', () => {
  const createdUserIds: string[] = [];

  test.afterAll(async ({}, testInfo) => {
    if (testInfo.project.name === 'chromium-desktop') {
      await setPayoutModeWithAdmin('sandbox_auto');
    }
    if (createdUserIds.length > 0) {
      await deleteThrowawayTestUsers({ userIds: createdUserIds });
    }
  });

  test('Track 1 & Track 2 release lifecycle, disabled reasons, open-booking completion guard, ledgers, dashboards & printable receipt', async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium-desktop',
      'Full 3-role desktop release & ledger suite runs on chromium-desktop.'
    );
    test.setTimeout(360_000);

    const runId = createTestRunId('s11b');
    const todayDhaka = getTodayInDhaka();
    const yesterdayDhaka = addDaysToDhakaDate(todayDhaka, -1);
    const futureDate = addDaysToDhakaDate(todayDhaka, 14);
    const pastDate = addDaysToDhakaDate(todayDhaka, -2);

    const setup = await createThrowawayPendingBookingSetup({
      runId,
      labelPrefix: 's11b',
      eventTitle: `S11b Gala ${runId}`,
      eventDate: futureDate,
      serviceDate: futureDate,
      agreedAmount: 100_000,
      companyPlanCode: 'company_pro',
      vendorPlanCode: 'vendor_pro',
    });
    const outsider = await createThrowawayTestUser({
      email: buildTestEmail('s11b.outsider', runId),
      fullName: `Outsider ${runId}`,
      role: 'host',
    });
    createdUserIds.push(
      setup.host.userId,
      setup.company.userId,
      setup.vendor.userId,
      outsider.userId
    );

    const hostCtx = await browser.newContext();
    const compCtx = await browser.newContext();
    const vendCtx = await browser.newContext();
    const outCtx = await browser.newContext();

    try {
      await Promise.all([
        attachThrowawaySessionCookies(hostCtx, setup.host.email),
        attachThrowawaySessionCookies(compCtx, setup.company.email),
        attachThrowawaySessionCookies(vendCtx, setup.vendor.email),
        attachThrowawaySessionCookies(outCtx, outsider.email),
      ]);

      const hostPage = await hostCtx.newPage();
      const compPage = await compCtx.newPage();
      const vendPage = await vendCtx.newPage();
      const outPage = await outCtx.newPage();

      // 1. Fund Track 1 advance + Track 2 advance & mid (leaving Track 2 final & Track 1 ms2/ms3 pending initially)
      await fundAllRemainingMilestonesWithAdmin({
        track: 'host_to_company',
        contractId: setup.event.id,
        payerEmail: setup.host.email,
      });
      const t1Rows = (await readMilestonesForEventWithAdmin(setup.event.id)).filter(
        (m) => m.track === 'host_to_company'
      );
      const t1Adv = t1Rows.find((m) => m.sequence_order === 1)!;
      const t1Final = t1Rows.find((m) => m.sequence_order === 3)!;

      // Also fund Track 2 milestones sequentially (1, 2, 3) via payment flow (ms1 confirms booking)
      const t2Funded = await fundAllRemainingMilestonesWithAdmin({
        track: 'company_to_vendor',
        contractId: setup.booking.id,
        payerEmail: setup.company.email,
      });
      const t2Adv = t2Funded.find((m) => m.sequence_order === 1)!;
      const t2Final = t2Funded.find((m) => m.sequence_order === 3)!;

      // 2. Disabled release request check: Track 2 final cannot be requested while booking is confirmed (not delivered)
      await vendPage.goto(`/vendor/bookings/${setup.booking.id}`);
      await expect(vendPage.getByTestId('request-release-btn-1')).toBeEnabled();
      await expect(
        vendPage.getByTestId('request-release-disabled-3')
      ).toBeDisabled();
      await expect(
        vendPage.getByTestId('request-release-reason-3')
      ).toBeVisible();

      // Track 1 final cannot be requested while ready_for_completion_at is null
      await compPage.goto(`/company/events/${setup.event.id}?tab=overview`);
      await expect(
        compPage.getByTestId('request-release-disabled-3')
      ).toBeDisabled();
      await expect(
        compPage.getByTestId('request-release-reason-3')
      ).toBeVisible();

      // 3. Real KPI check on Host Dashboard before releases (Escrow Protected > 0)
      await hostPage.goto('/host/dashboard');
      await expect(
        hostPage.getByTestId('host-escrow-protected-value')
      ).not.toContainText('৳0');

      // Real KPI check on Vendor Dashboard (Pending Releases net > 0)
      await vendPage.goto('/vendor/dashboard');
      await expect(
        vendPage.getByTestId('vendor-pending-releases-value')
      ).not.toContainText('৳0');

      // 4. Track 1 advance release (before event date -> auto_approve_after MUST remain NULL)
      await compPage.goto(`/company/events/${setup.event.id}?tab=overview`);
      await compPage.getByTestId('request-release-btn-1').click();
      await expect(compPage.getByTestId('release-request-dialog')).toBeVisible();
      await compPage
        .getByTestId('release-note-input')
        .fill('Stage sketch and venue deposit completed; contact 01711998877 redacted.');
      await compPage.getByTestId('submit-release-request-btn').click();
      await expect(
        compPage.getByTestId('release-request-dialog')
      ).toBeHidden({ timeout: 25_000 });
      await expect(
        compPage.getByTestId('milestone-status-1')
      ).toContainText('Release Requested', { timeout: 25_000 });
      await expect(
        compPage.getByTestId('release-countdown-1')
      ).toHaveCount(0);

      const t1AdvAfterReq = await readEscrowMilestoneByIdWithAdmin(t1Adv.id);
      expect(t1AdvAfterReq?.auto_approve_after).toBeNull();
      expect(t1AdvAfterReq?.release_note).not.toContain('01711998877');

      // Host approves Track 1 advance -> sandbox_auto creates payout row immediately
      await hostPage.goto(`/host/events/${setup.event.id}`);
      await expect(
        hostPage.getByTestId('open-confirm-event-completed-btn')
      ).toHaveCount(0);
      await hostPage.getByTestId('approve-release-btn-1').click();
      await hostPage.getByTestId('submit-approve-release-btn').click();
      await expect(
        hostPage.getByTestId('approve-release-dialog')
      ).toBeHidden({ timeout: 25_000 });
      await expect(
        hostPage.getByTestId('milestone-status-1')
      ).toContainText('Released', { timeout: 25_000 });
      await expect(
        hostPage.getByTestId('sandbox-payout-banner')
      ).toBeVisible();

      // Check Company dashboard KPI & Company payments ledger incoming payout
      await compPage.goto('/company/dashboard');
      await expect(
        compPage.getByTestId('company-net-payouts-value')
      ).not.toContainText('৳0');

      await compPage.goto('/company/payments');
      await expect(compPage.getByTestId('sandbox-payout-banner')).toBeVisible();
      await expect(
        compPage.getByTestId(`company-payout-receipt-${t1Adv.id}`)
      ).toBeVisible();

      // 5. Open-booking block on Track 1 final approval:
      //    Shift event date to past, set ready_for_completion_at (simulating a booking opened after readiness) & request Track 1 final while booking is NOT completed
      await setEventDateWithAdmin(setup.event.id, pastDate, null);
      await setEventStatusWithAdmin(setup.event.id, 'in_progress', {
        ready_for_completion_at: new Date().toISOString(),
      });

      await compPage.goto(`/company/events/${setup.event.id}?tab=overview`);
      await compPage.getByTestId('request-release-btn-3').click();
      await compPage.getByTestId('submit-release-request-btn').click();
      await expect(
        compPage.getByTestId('release-request-dialog')
      ).toBeHidden({ timeout: 25_000 });
      await expect(
        compPage.getByTestId('milestone-status-3')
      ).toContainText('Release Requested', { timeout: 25_000 });

      // Host tries to approve Track 1 final while Track 2 booking is still open -> exact error message
      await hostPage.goto(`/host/events/${setup.event.id}`);
      await expect(
        hostPage.getByTestId('completion-condition-bookingsClosed')
      ).toBeVisible();
      await hostPage.getByTestId('approve-release-btn-3').click();
      await hostPage.getByTestId('submit-approve-release-btn').click();
      await expect(hostPage.getByTestId('approve-release-error')).toContainText(
        /open vendor bookings/i
      );

      // Close dialog so Host can complete Booking first
      await hostPage.keyboard.press('Escape');

      // 6. Complete Track 2 booking via final milestone release & approval:
      await shiftBookingServiceDateWithAdmin(setup.booking.id, yesterdayDhaka, null);
      await deliverBookingWithAdmin(
        setup.booking.id,
        setup.vendor.email,
        'All catering dishes and warmers delivered.'
      );

      // Vendor requests Track 2 advance & final releases (serviceDate == yesterdayDhaka < todayDhaka -> 72h auto_approve_after countdown appears deterministically!)
      await vendPage.goto(`/vendor/bookings/${setup.booking.id}`);
      await expect(
        vendPage.getByTestId('booking-delivered-milestone-hint')
      ).toBeVisible();
      await vendPage.getByTestId('request-release-btn-3').click();
      await vendPage.getByTestId('release-note-input').fill('Delivered on schedule.');
      await vendPage.getByTestId('submit-release-request-btn').click();
      await expect(
        vendPage.getByTestId('release-request-dialog')
      ).toBeHidden({ timeout: 25_000 });
      await expect(
        vendPage.getByTestId('release-countdown-3')
      ).toBeVisible({ timeout: 25_000 });

      const t2FinalReq = await readEscrowMilestoneByIdWithAdmin(t2Final.id);
      expect(t2FinalReq?.auto_approve_after).not.toBeNull();

      // Company approves Track 2 final -> booking becomes completed & completed_bookings_count increments
      await compPage.goto(`/company/bookings/${setup.booking.id}`);
      await expect(
        compPage.getByTestId('open-confirm-booking-completed-btn')
      ).toHaveCount(0);
      await compPage.getByTestId('approve-release-btn-3').click();
      await compPage.getByTestId('submit-approve-release-btn').click();
      await expect(
        compPage.getByTestId('approve-release-dialog')
      ).toBeHidden({ timeout: 25_000 });
      await expect(
        compPage.getByTestId('booking-status-badge').first()
      ).toContainText('Completed', { timeout: 25_000 });

      const vendAfter = await readVendorByIdWithAdmin(setup.vendor.vendorId);
      expect(vendAfter?.completed_bookings_count).toBe(1);

      // 7. Vendor Payments Ledger & Printable Receipt (zero PII, masked trx, commission visible to beneficiary)
      await vendPage.goto('/vendor/payments');
      await expect(vendPage.getByTestId('sandbox-payout-banner')).toBeVisible();
      const t2FinalPayouts = await readPayoutPaymentsForMilestoneWithAdmin(t2Final.id);
      expect(t2FinalPayouts).toHaveLength(1);
      const vendorPayoutId = t2FinalPayouts[0]!.id;

      await vendPage.goto(`/payments/receipt/${vendorPayoutId}`);
      await expect(vendPage.getByTestId('receipt-card')).toBeVisible();
      await expect(vendPage.getByTestId('receipt-title')).toBeVisible();
      await expect(
        vendPage.getByTestId('receipt-commission-breakdown')
      ).toBeVisible();
      await expect(vendPage.getByTestId('print-receipt-btn')).toBeVisible();

      const vendorReceiptText = await vendPage.getByTestId('receipt-card').innerText();
      expect(vendorReceiptText).not.toContain(setup.company.email);
      expect(vendorReceiptText).not.toContain(setup.vendor.email);

      // Inbound payment receipt for Host MUST hide commission breakdown & mask trx
      const t1AdvPayments = await readPaymentsForMilestoneWithAdmin(t1Adv.id);
      const t1AdvInPayment = t1AdvPayments.find((p) => p.purpose === 'host_escrow')!;
      await hostPage.goto(`/payments/receipt/${t1AdvInPayment.id}`);
      await expect(hostPage.getByTestId('receipt-card')).toBeVisible();
      await expect(hostPage.getByTestId('receipt-masked-trx')).toContainText(
        /^\*{4}[A-Za-z0-9]{4}$/
      );
      await expect(
        hostPage.getByTestId('receipt-commission-breakdown')
      ).toHaveCount(0);

      // Host Payments Ledger filters & tab switch
      await hostPage.goto('/host/payments');
      await expect(hostPage.getByTestId('ledger-totals-cards')).toBeVisible();
      await hostPage.getByTestId('host-ledger-tab-milestones').click();
      await expect(hostPage).toHaveURL(/tab=milestones/);

      // Outsider gets 404 on receipt URL
      await outPage.goto(`/payments/receipt/${vendorPayoutId}`);
      await expect(outPage.getByTestId('receipt-card')).toHaveCount(0);

      // 8. Now Track 2 booking is completed -> Host approves Track 1 final -> event completes & counter increments!
      await hostPage.goto(`/host/events/${setup.event.id}`);
      await hostPage.getByTestId('panel-approve-final-btn').click();
      await hostPage.getByTestId('submit-approve-release-btn').click();
      await expect(
        hostPage.getByTestId('approve-release-dialog')
      ).toBeHidden({ timeout: 25_000 });
      await expect(
        hostPage.getByTestId('event-completion-panel')
      ).toBeHidden({ timeout: 25_000 });

      const evtAfter = await readEventByIdWithAdmin(setup.event.id);
      expect(evtAfter?.status).toBe('completed');
      expect(evtAfter?.completed_at).not.toBeNull();
      const compAfter = await readCompanyByIdWithAdmin(setup.company.companyId);
      expect(compAfter?.completed_events_count).toBe(1);

      // Verify notifications emitted for release request, approval, payout
      const compNotifs = await listNotificationsForUserWithAdmin(setup.company.userId);
      expect(
        compNotifs.some((n) => n.type === 'milestone_release_approved')
      ).toBe(true);
      expect(compNotifs.some((n) => n.type === 'milestone_released')).toBe(true);

      // Keep variable t1Final and t2Adv used
      expect(t1Final.milestone_type).toBe('final');
      expect(t2Adv.sequence_order).toBe(1);
    } finally {
      await hostCtx.close();
      await compCtx.close();
      await vendCtx.close();
      await outCtx.close();
    }
  });

  test('process_auto_approvals approves ONLY due milestones + admin_manual mode awaits admin_log_payout', async ({}, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium-desktop',
      'Runs once on chromium-desktop.'
    );
    test.setTimeout(150_000);

    const runId = createTestRunId('s11bm');
    const todayDhaka = getTodayInDhaka();
    const futureDate = addDaysToDhakaDate(todayDhaka, 10);

    const setup = await createThrowawayPendingBookingSetup({
      runId,
      labelPrefix: 's11bm',
      eventDate: futureDate,
      serviceDate: futureDate,
      agreedAmount: 90_000,
    });
    createdUserIds.push(
      setup.host.userId,
      setup.company.userId,
      setup.vendor.userId
    );

    const hostClient = await createUserSupabaseTestClient(setup.host.email);
    const compClient = await createUserSupabaseTestClient(setup.company.email);
    const vendClient = await createUserSupabaseTestClient(setup.vendor.email);
    const adminClient = await createUserSupabaseTestClient('admin@plankori.test');

    try {
      await fundAllRemainingMilestonesWithAdmin({
        track: 'host_to_company',
        contractId: setup.event.id,
        payerEmail: setup.host.email,
      });
      await fundAllRemainingMilestonesWithAdmin({
        track: 'company_to_vendor',
        contractId: setup.booking.id,
        payerEmail: setup.company.email,
      });

      const t1Rows = (await readMilestonesForEventWithAdmin(setup.event.id)).filter(
        (m) => m.track === 'host_to_company'
      );
      const t1Adv = t1Rows.find((m) => m.sequence_order === 1)!;
      const t1Mid = t1Rows.find((m) => m.sequence_order === 2)!;

      // 1. Track 1 ms1 & ms2 requested before futureDate -> auto_approve_after NULL -> process_auto_approvals touches NEITHER initially
      await requestMilestoneReleaseViaClient(compClient.client, t1Adv.id, 'Early advance req');
      await requestMilestoneReleaseViaClient(compClient.client, t1Mid.id, 'Early mid req');

      // Backdate ONLY t1Adv.auto_approve_after to 1 hour ago; leave t1Mid NULL
      const pastIso = new Date(Date.now() - 3600_000).toISOString();
      await setMilestoneAutoApproveAfterWithAdmin(t1Adv.id, pastIso);

      const processed = await runProcessAutoApprovalsWithAdmin();
      expect(processed).toBeGreaterThanOrEqual(1);

      const [t1AdvPost, t1MidPost] = await Promise.all([
        readEscrowMilestoneByIdWithAdmin(t1Adv.id),
        readEscrowMilestoneByIdWithAdmin(t1Mid.id),
      ]);
      expect(t1AdvPost?.status).toBe('released');
      expect(t1AdvPost?.auto_approved).toBe(true);
      expect(t1AdvPost?.approved_by).toBeNull();
      expect(t1MidPost?.status).toBe('release_requested');

      // Running process_auto_approvals again is idempotent for t1Adv
      const processedAgain = await runProcessAutoApprovalsWithAdmin();
      expect(processedAgain).toBe(0);

      // 2. admin_manual mode: host approves t1Mid -> stays approved_for_release with 0 payout rows until admin_log_payout runs
      await setPayoutModeWithAdmin('admin_manual');
      const { data: manualRes, error: manErr } = await approveMilestoneReleaseViaClient(
        hostClient.client,
        t1Mid.id
      );
      expect(manErr).toBeNull();
      expect((manualRes as Record<string, unknown>).settled).toBe(false);

      const t1MidAwaiting = await readEscrowMilestoneByIdWithAdmin(t1Mid.id);
      expect(t1MidAwaiting?.status).toBe('approved_for_release');
      expect(t1MidAwaiting?.payout_payment_id).toBeNull();
      expect(await readPayoutPaymentsForMilestoneWithAdmin(t1Mid.id)).toHaveLength(0);

      // Admin logs manual bank payout -> settles to released & writes audit_logs
      const { error: logErr } = await adminLogPayoutViaClient(adminClient.client, {
        milestoneId: t1Mid.id,
        reference: `BEFTN-${runId}`,
        note: 'Settled via Dutch-Bangla BEFTN batch',
      });
      expect(logErr).toBeNull();

      const t1MidReleased = await readEscrowMilestoneByIdWithAdmin(t1Mid.id);
      expect(t1MidReleased?.status).toBe('released');
      expect(t1MidReleased?.payout_payment_id).not.toBeNull();

      const t1MidPayouts = await readPayoutPaymentsForMilestoneWithAdmin(t1Mid.id);
      expect(t1MidPayouts).toHaveLength(1);
      expect((t1MidPayouts[0]!.metadata as Record<string, unknown>).mode).toBe(
        'admin_manual'
      );

      const audits = await readAuditLogsForEntityWithAdmin(
        'escrow_milestone',
        t1Mid.id
      );
      expect(audits.some((a) => a.action === 'admin_payout_logged')).toBe(true);

      // Keep vendClient used
      expect(vendClient.userId).toBe(setup.vendor.userId);
    } finally {
      await setPayoutModeWithAdmin('sandbox_auto');
    }
  });

  test('awarded-company milestone release & completion flows render cleanly on mobile 390px viewport', async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'mobile-chrome',
      'Mobile viewport check runs on mobile-chrome.'
    );
    test.setTimeout(120_000);

    const runId = createTestRunId('s11bmob');
    const eventDate = addDaysToDhakaDate(getTodayInDhaka(), 10);
    const setup = await createThrowawayAwardedCompanySetup({
      runId,
      labelPrefix: 's11bmob',
      eventDate,
      awardAmount: 150_000,
    });
    createdUserIds.push(setup.host.userId, setup.company.userId);

    await fundAllRemainingMilestonesWithAdmin({
      track: 'host_to_company',
      contractId: setup.event.id,
      payerEmail: setup.host.email,
    });
    const compClient = await createUserSupabaseTestClient(setup.company.email);
    const t1Rows = await readMilestonesForEventWithAdmin(setup.event.id);
    const t1Adv = t1Rows.find((m) => m.sequence_order === 1)!;
    await requestMilestoneReleaseViaClient(compClient.client, t1Adv.id, 'Advance mobile test');

    const hostCtx = await browser.newContext();
    await attachThrowawaySessionCookies(hostCtx, setup.host.email);
    const hostPage = await hostCtx.newPage();

    try {
      await hostPage.goto(`/host/events/${setup.event.id}`);
      const approveBtn = hostPage.getByTestId('approve-release-btn-1');
      await expect(approveBtn).toBeVisible();
      const box = await approveBtn.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(43.8);

      const dim = await hostPage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(dim.scrollWidth).toBeLessThanOrEqual(dim.clientWidth);
    } finally {
      await hostCtx.close();
    }
  });
});
