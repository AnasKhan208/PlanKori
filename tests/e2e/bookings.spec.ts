import { expect, test } from '@playwright/test';
import { addDaysToDhakaDate, getTodayInDhaka } from '../../src/lib/utils/date';
import {
  createTestRunId,
  createThrowawayPendingBookingSetup,
  deleteThrowawayTestUsers,
  fundAllRemainingMilestonesWithAdmin,
  listAuditLogsForEntityWithAdmin,
  listEventsForHostWithAdmin,
  listEventTasksForEventWithAdmin,
  listVendorAvailabilityWithAdmin,
  readBookingByIdWithAdmin,
  readCompanyByIdWithAdmin,
  readEventByIdWithAdmin,
  readMilestonesForEventWithAdmin,
  readPayoutPaymentsForMilestoneWithAdmin,
  readProfileByEmailWithAdmin,
  readTrack2MilestonesForBookingWithAdmin,
  readVendorByIdWithAdmin,
  seedVendorAvailabilityWithAdmin,
  setEventDateWithAdmin,
  shiftBookingServiceDateWithAdmin,
  simulateAdvanceFunded,
} from './fixtures/test-users';
import { AUTH_STORAGE_PATHS } from './helpers/auth-paths';
import { attachThrowawaySessionCookies } from './helpers/browser-session';

test.describe('S8 Booking Lifecycle, Date Locking, Execution Checklist & Completion Sign-Off E2E', () => {
  const createdUserIds: string[] = [];

  test.afterAll(async () => {
    await deleteThrowawayTestUsers({ userIds: createdUserIds });
  });

  test('desktop golden path: pending_advance -> confirm_booking locks dates -> vendor calendar link -> start_delivery -> mark_delivered (redacted) -> confirm_booking_completed -> checklist & host masked progress -> event completion sign-off', async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium-desktop',
      'Full 3-role desktop golden lifecycle runs on chromium-desktop.'
    );
    test.setTimeout(240_000);

    const runId = createTestRunId('s8gp');
    const todayDhaka = getTodayInDhaka();
    // Set event date & service date to +1d Dhaka so advance can confirm + window is already open or test window first
    const futureDate = addDaysToDhakaDate(todayDhaka, 10);

    const setup = await createThrowawayPendingBookingSetup({
      runId,
      labelPrefix: 's8gp',
      eventTitle: `S8 Golden Gala ${runId}`,
      eventDate: futureDate,
      serviceDate: futureDate,
      agreedAmount: 120_000,
      companyPlanCode: 'company_pro',
      vendorPlanCode: 'vendor_pro',
    });
    createdUserIds.push(
      setup.host.userId,
      setup.company.userId,
      setup.vendor.userId
    );

    // Pre-mark vendor tentative availability with private note to assert confirm_booking overwrites it & clears note
    await seedVendorAvailabilityWithAdmin({
      vendorId: setup.vendor.vendorId,
      availableDate: futureDate,
      status: 'tentative',
      note: 'Secret tentative note that should be cleared',
    });

    const hostContext = await browser.newContext();
    const companyContext = await browser.newContext();
    const vendorContext = await browser.newContext();

    try {
      await Promise.all([
        attachThrowawaySessionCookies(hostContext, setup.host.email),
        attachThrowawaySessionCookies(companyContext, setup.company.email),
        attachThrowawaySessionCookies(vendorContext, setup.vendor.email),
      ]);

      const hostPage = await hostContext.newPage();
      const companyPage = await companyContext.newPage();
      const vendorPage = await vendorContext.newPage();

      // 1. Before funding: booking shows pending_advance banner & Start Delivery is absent
      await companyPage.goto(`/company/bookings/${setup.booking.id}`);
      await expect(companyPage.getByTestId('booking-detail-company')).toBeVisible();
      await expect(
        companyPage.getByTestId('detail-pending-advance-banner')
      ).toBeVisible();
      // Company view MUST hide commission columns
      await expect(companyPage.getByText(/Commission \(/)).toHaveCount(0);

      // 2. Simulate Track 1 Advance Funded -> confirms booking, sets event in_progress & locks vendor_availability
      await simulateAdvanceFunded(setup.event.id);

      const confirmedBooking = await readBookingByIdWithAdmin(setup.booking.id);
      expect(confirmedBooking?.status).toBe('confirmed');

      const availAfterConfirm = await listVendorAvailabilityWithAdmin(
        setup.vendor.vendorId
      );
      const lockedEntry = availAfterConfirm.find(
        (a) => a.available_date === futureDate
      );
      expect(lockedEntry?.status).toBe('booked');
      expect(lockedEntry?.booking_id).toBe(setup.booking.id);
      expect(lockedEntry?.note).toBeNull();

      // 3. Vendor sees booked date on /vendor/availability with clickable link to /vendor/bookings/[id]
      await vendorPage.goto('/vendor/availability');
      const availBookingLink = vendorPage.getByTestId(
        `booked-date-link-${futureDate}`
      );
      await expect(availBookingLink).toBeVisible();
      await availBookingLink.click();
      await vendorPage.waitForURL(`**/vendor/bookings/${setup.booking.id}`);
      await expect(vendorPage.getByTestId('booking-detail-vendor')).toBeVisible();
      // Vendor sees commission rate breakdown
      await expect(vendorPage.getByText(/Commission \(/).first()).toBeVisible();

      // At +10d Dhaka, Start Delivery is disabled with window hint
      const startBtnEarly = vendorPage.getByTestId('start-delivery-btn');
      await expect(startBtnEarly).toBeDisabled();
      await expect(
        vendorPage.getByTestId('start-delivery-window-reason')
      ).toBeVisible();

      // S11c: vendor cancelling confirmed booking opens preview dialog with strike warning & 100% refund
      await vendorPage.getByTestId('open-cancel-booking-dialog').click();
      await expect(vendorPage.getByTestId('cancellation-dialog')).toBeVisible();
      await expect(
        vendorPage.getByTestId('strike-warning-banner')
      ).toBeVisible();
      await expect(
        vendorPage.getByTestId('payee-full-refund-summary')
      ).toBeVisible();
      await expect(
        vendorPage.getByTestId('confirm-cancellation-btn')
      ).toBeEnabled();
      await vendorPage.keyboard.press('Escape');

      // 4. Company Checklist Builder: create host-visible & internal tasks, link booking, reorder
      await companyPage.goto(`/company/events/${setup.event.id}?tab=checklist`);
      await expect(companyPage.getByTestId('checklist-builder')).toBeVisible();

      // Task 1: Host-visible linked to Vendor booking & assigned to Vendor
      await companyPage.getByTestId('add-task-btn').click();
      await companyPage
        .getByTestId('task-title-input')
        .fill('Stage catering chafing handover Call 01711223344');
      await companyPage
        .getByTestId('task-description-input')
        .fill('Reach supervisor at +8801819334455 at loading gate.');
      await companyPage
        .getByTestId('task-booking-select')
        .selectOption(setup.booking.id);
      await companyPage
        .getByTestId('task-assignee-select')
        .selectOption(setup.vendor.userId);
      await companyPage.getByTestId('save-task-btn').click();

      // Task 2: Internal-only task (toggle switch OFF)
      await expect(
        companyPage.getByText('[Contact shared automatically after booking/award]').first()
      ).toBeVisible({ timeout: 30_000 });
      await companyPage.getByTestId('add-task-btn').click();
      await companyPage
        .getByTestId('task-title-input')
        .fill('SECRET_INTERNAL_MARGIN_NOTE_DO_NOT_LEAK');
      await companyPage.getByTestId('task-visible-to-host-switch').click();
      await companyPage.getByTestId('save-task-btn').click();
      await expect(
        companyPage.getByText('SECRET_INTERNAL_MARGIN_NOTE_DO_NOT_LEAK')
      ).toBeVisible({ timeout: 30_000 });

      // Verify task 1 redaction & order in DB
      const createdTasks = await listEventTasksForEventWithAdmin(setup.event.id);
      expect(createdTasks).toHaveLength(2);
      const linkedTask = createdTasks.find((t) => t.booking_id === setup.booking.id)!;
      const internalTask = createdTasks.find((t) => !t.is_visible_to_host)!;
      expect(linkedTask.title).not.toContain('01711223344');
      expect(linkedTask.description).not.toContain('01819334455');

      // Reorder: move internal task up
      await companyPage.getByTestId(`task-move-up-${internalTask.id}`).click();

      // 5. Vendor opens booking detail, updates linked task status to `done`, shifts date to today -> Start Delivery -> Mark Delivered
      await shiftBookingServiceDateWithAdmin(setup.booking.id, todayDhaka);
      await setEventDateWithAdmin(setup.event.id, todayDhaka, null);

      await vendorPage.reload();
      const linkedTaskSelect = vendorPage.getByTestId(
        `task-status-select-${linkedTask.id}`
      );
      await expect(linkedTaskSelect).toBeVisible();
      await linkedTaskSelect.selectOption('done');

      const startBtnOpen = vendorPage.getByTestId('start-delivery-btn');
      await expect(startBtnOpen).toBeEnabled();
      await startBtnOpen.click();
      await expect(
        vendorPage.getByTestId('open-mark-delivered-btn')
      ).toBeVisible();

      await vendorPage.getByTestId('open-mark-delivered-btn').click();
      await vendorPage
        .getByTestId('delivery-note-input')
        .fill('All buffet dishes delivered cleanly; driver number 01711223344.');
      await vendorPage.getByTestId('submit-mark-delivered-btn').click();

      await expect(
        vendorPage.getByTestId('booking-delivery-note')
      ).toBeVisible();
      await expect(
        vendorPage.getByTestId('booking-delivery-note')
      ).not.toContainText('01711223344');

      // 6. Fund remaining Track 2 milestones -> vendor requests final milestone release -> company approves final release -> completed_bookings_count increments from 0 to 1
      const vendBefore = await readVendorByIdWithAdmin(setup.vendor.vendorId);
      expect(vendBefore?.completed_bookings_count).toBe(0);

      const fundedTrack2 = await fundAllRemainingMilestonesWithAdmin({
        track: 'company_to_vendor',
        contractId: setup.booking.id,
        payerEmail: setup.company.email,
      });
      const finalTrack2Ms = fundedTrack2.find((m) => m.sequence_order === 3)!;

      await vendorPage.reload();
      await vendorPage.getByTestId('request-release-btn-3').click();
      await expect(vendorPage.getByTestId('release-request-dialog')).toBeVisible();
      await vendorPage
        .getByTestId('release-note-input')
        .fill('Final stage setup & banquet dishes handed over.');
      await vendorPage.getByTestId('submit-release-request-btn').click();
      await expect(
        vendorPage.getByTestId('milestone-status-3')
      ).toContainText('Release Requested');

      await companyPage.goto(`/company/bookings/${setup.booking.id}`);
      await expect(
        companyPage.getByTestId('open-confirm-booking-completed-btn')
      ).toHaveCount(0);
      await companyPage.getByTestId('approve-release-btn-3').click();
      await expect(companyPage.getByTestId('approve-release-dialog')).toBeVisible();
      await companyPage.getByTestId('submit-approve-release-btn').click();
      await expect(
        companyPage.getByTestId('booking-status-badge').first()
      ).toContainText('Completed');

      const vendAfter = await readVendorByIdWithAdmin(setup.vendor.vendorId);
      expect(vendAfter?.completed_bookings_count).toBe(1);
      const t2Payouts = await readPayoutPaymentsForMilestoneWithAdmin(finalTrack2Ms.id);
      expect(t2Payouts).toHaveLength(1);

      // 7. Host views /host/events/[id] & /host/events -> sees ONLY visible task & category badge, NO internal note/vendor name/amount
      await hostPage.goto(`/host/events/${setup.event.id}`);
      await expect(hostPage.getByTestId('host-progress-section')).toBeVisible();
      await expect(
        hostPage.getByTestId('host-progress-section')
      ).not.toContainText('SECRET_INTERNAL_MARGIN_NOTE_DO_NOT_LEAK');
      await expect(
        hostPage.getByTestId('host-progress-section')
      ).not.toContainText(vendBefore?.business_name ?? setup.vendor.fullName);
      await expect(
        hostPage.getByTestId('host-progress-section')
      ).not.toContainText(setup.booking.booking_reference);
      await expect(
        hostPage.getByTestId('host-category-booking-badge').first()
      ).toBeVisible();
      await expect(
        hostPage.getByTestId('host-checklist-progress-bar')
      ).toContainText('1 / 1 (100%)');

      // 8. Event completion sign-off (S11b D5): Fund remaining Track 1 milestones -> Company marks ready & requests final milestone release -> Host approves final release -> completed_events_count increments
      const compBefore = await readCompanyByIdWithAdmin(setup.company.companyId);
      expect(compBefore?.completed_events_count).toBe(0);

      await fundAllRemainingMilestonesWithAdmin({
        track: 'host_to_company',
        contractId: setup.event.id,
        payerEmail: setup.host.email,
      });

      await companyPage.goto(`/company/events/${setup.event.id}?tab=bookings`);
      await companyPage.getByTestId('mark-event-ready-btn').click();
      await expect(
        companyPage.getByText('Marked Ready')
      ).toBeVisible({ timeout: 30_000 });

      await companyPage.goto(`/company/events/${setup.event.id}?tab=overview`);
      await companyPage.getByTestId('request-release-btn-3').click();
      await expect(companyPage.getByTestId('release-request-dialog')).toBeVisible();
      await companyPage
        .getByTestId('release-note-input')
        .fill('Event concluded cleanly with all vendor bookings closed.');
      await companyPage.getByTestId('submit-release-request-btn').click();
      await expect(
        companyPage.getByTestId('milestone-status-3')
      ).toContainText('Release Requested', { timeout: 30_000 });

      await hostPage.reload();
      await expect(
        hostPage.getByTestId('open-confirm-event-completed-btn')
      ).toHaveCount(0);
      await hostPage.getByTestId('panel-approve-final-btn').click();
      await expect(hostPage.getByTestId('approve-release-dialog')).toBeVisible();
      await hostPage.getByTestId('submit-approve-release-btn').click();
      await expect(
        hostPage.getByTestId('event-completion-panel')
      ).toBeHidden({ timeout: 30_000 });

      const t1Milestones = (await readMilestonesForEventWithAdmin(setup.event.id)).filter(
        (m) => m.track === 'host_to_company'
      );
      const t1Final = t1Milestones.find((m) => m.milestone_type === 'final')!;
      expect(t1Final.status).toBe('released');
      const t1Payouts = await readPayoutPaymentsForMilestoneWithAdmin(t1Final.id);
      expect(t1Payouts).toHaveLength(1);

      const completedEvt = await readEventByIdWithAdmin(setup.event.id);
      expect(completedEvt?.status).toBe('completed');
      expect(completedEvt?.completed_at).not.toBeNull();

      const compAfter = await readCompanyByIdWithAdmin(setup.company.companyId);
      expect(compAfter?.completed_events_count).toBe(1);
    } finally {
      await hostContext.close();
      await companyContext.close();
      await vendorContext.close();
    }
  });

  test('pending_advance booking cancellation cancels Track 2 milestones, writes audit_logs, and shows cancelled timeline', async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium-desktop',
      'Runs on desktop project.'
    );
    test.setTimeout(120_000);

    const runId = createTestRunId('s8can');
    const eventDate = addDaysToDhakaDate(getTodayInDhaka(), 22);
    const setup = await createThrowawayPendingBookingSetup({
      runId,
      labelPrefix: 's8can',
      eventDate,
    });
    createdUserIds.push(
      setup.host.userId,
      setup.company.userId,
      setup.vendor.userId
    );

    const compContext = await browser.newContext();
    try {
      await attachThrowawaySessionCookies(compContext, setup.company.email);
      const page = await compContext.newPage();

      await page.goto(`/company/bookings/${setup.booking.id}`);
      await expect(
        page.getByTestId('open-cancel-booking-dialog')
      ).toBeEnabled();
      await page.getByTestId('open-cancel-booking-dialog').click();
      await expect(page.getByTestId('cancellation-dialog')).toBeVisible();
      await page
        .getByTestId('cancellation-reason-input')
        .fill('Mutually cancelled before advance; call 01711223344.');
      await page.getByTestId('confirm-cancellation-btn').click();

      await expect(page.getByTestId('booking-cancelled-reason')).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.getByTestId('booking-cancelled-reason')).not.toContainText(
        '01711223344'
      );
      await expect(
        page.getByTestId('booking-timeline-cancelled')
      ).toBeVisible();

      const reloaded = await readBookingByIdWithAdmin(setup.booking.id);
      expect(reloaded?.status).toBe('cancelled');
      expect(reloaded?.cancelled_by).toBe(setup.company.userId);

      const t2 = await readTrack2MilestonesForBookingWithAdmin(setup.booking.id);
      expect(t2.length).toBe(3);
      for (const m of t2) {
        expect(m.status).toBe('cancelled');
      }

      const logs = await listAuditLogsForEntityWithAdmin(setup.booking.id);
      expect(logs.some((l) => l.action === 'booking_cancelled')).toBe(true);
    } finally {
      await compContext.close();
    }
  });

  test('seeded dashboards, company/vendor booking lists & host progress list views render S8 data cleanly', async ({
    browser,
  }) => {
    const [hostDhaka, companyUtsab, vendorDhoni] = await Promise.all([
      readProfileByEmailWithAdmin('host.dhaka@plankori.test'),
      readProfileByEmailWithAdmin('company.utsab@plankori.test'),
      readProfileByEmailWithAdmin('vendor.dhoni@plankori.test'),
    ]);
    expect(hostDhaka).not.toBeNull();
    expect(companyUtsab).not.toBeNull();
    expect(vendorDhoni).not.toBeNull();

    const hostContext = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.host,
    });
    const compContext = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.company,
    });
    const vendContext = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.vendor,
    });

    try {
      const hostPage = await hostContext.newPage();
      await hostPage.goto('/host/events');
      const hostEvents = await listEventsForHostWithAdmin(hostDhaka!.id);
      const awardedOrCompleted = hostEvents.find(
        (e) =>
          e.status === 'awarded' ||
          e.status === 'in_progress' ||
          e.status === 'completed'
      );
      if (awardedOrCompleted) {
        await expect(
          hostPage.getByTestId(`host-event-progress-${awardedOrCompleted.id}`)
        ).toBeVisible();
      }

      const compPage = await compContext.newPage();
      await compPage.goto('/company/dashboard');
      await expect(
        compPage.getByTestId('company-active-events-progress-section')
      ).toBeVisible();
      await compPage.goto('/company/bookings');
      await expect(
        compPage.getByRole('heading', { level: 1 })
      ).toBeVisible();

      const vendPage = await vendContext.newPage();
      await vendPage.goto('/vendor/dashboard');
      await expect(
        vendPage.getByTestId('vendor-bookings-overview-section')
      ).toBeVisible();
      await expect(
        vendPage.getByTestId('vendor-upcoming-bookings-kpi')
      ).toBeVisible();
      await vendPage.goto('/vendor/bookings');
      await expect(
        vendPage.getByRole('heading', { level: 1 })
      ).toBeVisible();
    } finally {
      await hostContext.close();
      await compContext.close();
      await vendContext.close();
    }
  });
});
