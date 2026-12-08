import { expect, test } from '@playwright/test';
import {
  addDaysToDhakaDate,
  dhakaLocalDateTimeToIso,
  getSuggestedBidValidUntilIso,
  getTodayInDhaka,
} from '../../src/lib/utils/date';
import {
  buildTestEmail,
  createTestRunId,
  createThrowawayAwardedCompanySetup,
  createThrowawayTestUser,
  createThrowawayVerifiedCompany,
  createThrowawayVerifiedVendor,
  deleteThrowawayTestUsers,
  getFirstActiveEventCategoryIdWithAdmin,
  getVendorCategoryIdBySlugWithAdmin,
  publishEventForTestHostWithAdmin,
  readMilestonesForEventWithAdmin,
  readTrack2MilestonesForBookingWithAdmin,
  seedEventForTestUserWithAdmin,
  seedEventInvitationWithAdmin,
  seedVendorServiceWithAdmin,
  setPlatformCommissionRateWithAdmin,
  setUserPhoneWithAdmin,
} from './fixtures/test-users';
import {
  acceptQuotationViaCompanyClient,
  createUserSupabaseTestClient,
  sendRfqViaCompanyClient,
  submitBidViaCompanyClient,
  submitQuotationViaVendorClient,
} from './fixtures/supabase-client';
import { AUTH_STORAGE_PATHS } from './helpers/auth-paths';
import { attachThrowawaySessionCookies } from './helpers/browser-session';

test.describe('S10 Subscription Gating, Lifecycle, Non-Accepting Vendor & Commission', () => {
  const createdUserIds: string[] = [];

  test.afterAll(async () => {
    await setPlatformCommissionRateWithAdmin('company', 3);
    await setPlatformCommissionRateWithAdmin('vendor', 3);
    await deleteThrowawayTestUsers({ userIds: createdUserIds });
  });

  test('host 5/5 publish block -> admin grants host_monthly -> publish unlocks -> cancel/resume lifecycle on /settings/subscription', async ({
    browser,
  }, testInfo) => {
    test.setTimeout(150_000);
    const runId = createTestRunId(`s10host-${testInfo.project.name}`);
    const todayDhaka = getTodayInDhaka();
    const eventDate = addDaysToDhakaDate(todayDhaka, 60);
    const deadlineIso = dhakaLocalDateTimeToIso(
      addDaysToDhakaDate(todayDhaka, 25),
      '18:00'
    )!;

    const host = await createThrowawayTestUser({
      email: buildTestEmail('s10h.host', runId),
      role: 'host',
      fullName: `S10 Host ${runId}`,
      planCode: 'host_free',
    });
    createdUserIds.push(host.userId);

    // Seed 5 published events (exhausted) + 1 draft
    await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        seedEventForTestUserWithAdmin({
          hostId: host.userId,
          title: `Lifetime Published #${n} ${runId}`,
          eventDate: addDaysToDhakaDate(todayDhaka, 50 + n),
          biddingDeadline: deadlineIso,
          status: 'published',
        })
      )
    );
    const draft6 = await seedEventForTestUserWithAdmin({
      hostId: host.userId,
      title: `6th Event Blocked ${runId}`,
      eventDate,
      biddingDeadline: deadlineIso,
      status: 'draft',
    });

    const hostCtx = await browser.newContext();
    await attachThrowawaySessionCookies(hostCtx, host.email);
    const hostPage = await hostCtx.newPage();

    const adminCtx = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.admin,
    });
    const adminPage = await adminCtx.newPage();
    let adminCtxClosed = false;

    try {
      // 1. 6th publish opens SubscriptionRequiredDialog
      await hostPage.goto(`/host/events/${draft6.id}`);
      await hostPage.getByRole('button', { name: 'Publish Event' }).click();
      await expect(
        hostPage.getByTestId('subscription-required-dialog')
      ).toBeVisible();
      await expect(
        hostPage.getByTestId('dialog-go-to-subscription-btn')
      ).toBeEnabled();
      await expect(
        hostPage.getByTestId('dialog-go-to-subscription-btn')
      ).toHaveAttribute('href', /\/settings\/subscription$/);

      // 2. Admin grants host_monthly on /admin/subscriptions
      await adminPage.goto('/admin/subscriptions');
      await adminPage.getByTestId('admin-sub-search-input').fill(host.email);
      await adminPage.getByTestId('admin-sub-search-btn').click();
      const row = adminPage.getByTestId(`admin-sub-user-row-${host.email}`);
      await expect(row).toBeVisible();
      await adminPage.getByTestId(`admin-grant-btn-${host.email}`).click();
      await adminPage
        .getByTestId('admin-grant-reason-input')
        .fill('S10 manual host_monthly verification grant');
      await adminPage.getByTestId('admin-grant-submit-btn').click();
      await expect(row).toContainText('Host Monthly');
      await adminCtx.close();
      adminCtxClosed = true;

      // 3. Host now publishes 6th event cleanly
      await hostPage.goto(`/host/events/${draft6.id}`);
      await hostPage.getByRole('button', { name: 'Publish Event' }).click();
      await expect(hostPage.getByText('Published', { exact: true })).toBeVisible();

      // 4. Host visits /settings/subscription -> sees Host Monthly, schedules cancel & resumes
      await hostPage.goto('/settings/subscription');
      await expect(hostPage.getByTestId('subscription-status-card')).toContainText(
        'Host Monthly'
      );
      await hostPage.getByTestId('open-cancel-subscription-dialog-btn').click();
      await hostPage.getByTestId('confirm-cancel-subscription-btn').click();
      await expect(hostPage.getByTestId('resume-subscription-btn')).toBeVisible();
      await hostPage.getByTestId('resume-subscription-btn').click();
      await expect(
        hostPage.getByTestId('open-cancel-subscription-dialog-btn')
      ).toBeVisible();

      // 5. Seeded company.utsab (+4d expiry) displays SubscriptionExpiringBanner in DashboardShell
      const utsabCtx = await browser.newContext();
      try {
        await attachThrowawaySessionCookies(
          utsabCtx,
          'company.utsab@plankori.test'
        );
        const utsabPage = await utsabCtx.newPage();
        await utsabPage.goto('/company/dashboard');
        await expect(
          utsabPage.getByTestId('subscription-expiring-banner')
        ).toBeVisible();
      } finally {
        await utsabCtx.close();
      }
    } finally {
      await hostCtx.close();
      if (!adminCtxClosed) {
        await adminCtx.close();
      }
    }
  });

  test('company_free sees job board paywall + pending invite count, while awarded work stays unlocked; vendor_free shows neutral non-accepting indicator', async ({
    browser,
  }, testInfo) => {
    test.setTimeout(150_000);
    const runId = createTestRunId(`s10gv-${testInfo.project.name}`);
    const todayDhaka = getTodayInDhaka();
    const eventDate = addDaysToDhakaDate(todayDhaka, 45);

    const setup = await createThrowawayAwardedCompanySetup({
      runId,
      labelPrefix: 's10gv',
      eventDate,
      companyPlanCode: 'company_free', // Already awarded, now free!
    });
    createdUserIds.push(setup.host.userId, setup.company.userId);

    // Seed a direct pending invitation for the free company
    const openEvt = await publishEventForTestHostWithAdmin({
      hostId: setup.host.userId,
      title: `Invite Probe For Free Co ${runId}`,
      eventDate: addDaysToDhakaDate(todayDhaka, 52),
      biddingDeadline: dhakaLocalDateTimeToIso(
        addDaysToDhakaDate(todayDhaka, 20),
        '18:00'
      )!,
      isInviteOnly: true,
    });
    await seedEventInvitationWithAdmin({
      eventId: openEvt.id,
      companyId: setup.company.companyId,
      hostId: setup.host.userId,
    });

    // Seed a verified vendor_free with 1 active service
    const freeVendor = await createThrowawayVerifiedVendor({
      email: buildTestEmail('s10gv.freev', runId),
      fullName: `Free Vend Owner ${runId}`,
      businessName: `S10 Free Catering ${runId}`,
      planCode: 'vendor_free',
      primaryCategorySlug: 'catering',
    });
    createdUserIds.push(freeVendor.userId);
    const catId = await getVendorCategoryIdBySlugWithAdmin('catering');
    await seedVendorServiceWithAdmin({
      vendorId: freeVendor.vendorId,
      categoryId: catId,
      title: `Free Catering Svc ${runId}`,
      isActive: true,
    });

    // Upgrade company temporarily? Wait: on /vendors/[slug], rfqEligibility requires >=1 awarded event; company already has 1!
    const compCtx = await browser.newContext();
    await attachThrowawaySessionCookies(compCtx, setup.company.email);
    const compPage = await compCtx.newPage();

    try {
      // 1. Free company sees paywall card + pending invitation note on /company/jobs
      await compPage.goto('/company/jobs');
      const card = compPage.getByTestId('subscription-required-card');
      await expect(card).toBeVisible();
      await expect(
        card.getByTestId('paywall-pending-invitations')
      ).toBeVisible();

      // 2. Existing awarded event workspace stays accessible
      await compPage.goto(`/company/events/${setup.event.id}`);
      await expect(compPage.getByRole('heading', { level: 1 })).toContainText(
        setup.event.title
      );

      // 3. Public vendor profile & directory show neutral non-accepting RFQ indicator for vendor_free
      await compPage.goto(`/vendors/${freeVendor.slug}`);
      await expect(
        compPage.getByTestId('public-vendor-not-accepting-badge')
      ).toBeVisible();
      await expect(
        compPage.getByTestId('public-vendor-send-rfq-btn')
      ).toBeDisabled();
      await expect(
        compPage.getByTestId('public-vendor-not-accepting-note')
      ).toBeVisible();

      const { client: compClient } = await createUserSupabaseTestClient(
        setup.company.email
      );
      const rfqRes = await sendRfqViaCompanyClient(compClient, {
        eventId: setup.event.id,
        vendorId: freeVendor.vendorId,
        categoryId: catId,
        title: `Blocked RFQ ${runId}`,
        requirements: 'Testing VENDOR_NOT_ACCEPTING_RFQS on vendor_free.',
        serviceDate: eventDate,
        guestOrUnitCount: 50,
        deliveryLocation: 'Dhaka',
        responseDeadlineIso: new Date(Date.now() + 72 * 3600_000).toISOString(),
      });
      expect(rfqRes.error?.message ?? '').toContain('VENDOR_NOT_ACCEPTING_RFQS');
    } finally {
      await compCtx.close();
    }
  });

  test('admin sets commission rate to 4.25% in UI; new award/booking snapshot 4.25% while prior contracts stay 3.00%', async ({
    browser,
  }, testInfo) => {
    test.setTimeout(150_000);
    const runId = createTestRunId(`s10comm-${testInfo.project.name}`);
    const todayDhaka = getTodayInDhaka();
    const eventDate = addDaysToDhakaDate(todayDhaka, 45);
    const deadlineIso = dhakaLocalDateTimeToIso(
      addDaysToDhakaDate(todayDhaka, 20),
      '18:00'
    )!;
    const validUntilIso = getSuggestedBidValidUntilIso(deadlineIso, eventDate);

    const adminCtx = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.admin,
    });
    const adminPage = await adminCtx.newPage();

    try {
      await setPlatformCommissionRateWithAdmin('company', 3);
      await setPlatformCommissionRateWithAdmin('vendor', 3);

      // 1. Old contract awarded at 3.00%
      const oldSetup = await createThrowawayAwardedCompanySetup({
        runId: `${runId}old`,
        eventDate,
        awardAmount: 400_000,
        companyPlanCode: 'company_pro',
      });
      createdUserIds.push(oldSetup.host.userId, oldSetup.company.userId);
      const oldMilestonesBefore = await readMilestonesForEventWithAdmin(
        oldSetup.event.id
      );
      expect(Number(oldMilestonesBefore[0]!.commission_rate_pct)).toBe(3);

      // 2. Admin changes both commission rates to 4.25% via UI
      await adminPage.goto('/admin/subscriptions');
      await adminPage.getByTestId('admin-commission-company-input').fill('4.25');
      await adminPage.getByTestId('admin-commission-company-save-btn').click();
      await expect(
        adminPage.getByText(/Commission rate updated to 4\.25%/i).first()
      ).toBeVisible();

      await adminPage.getByTestId('admin-commission-vendor-input').fill('4.25');
      await adminPage.getByTestId('admin-commission-vendor-save-btn').click();

      // 3. New contract award + new vendor booking snapshot 4.25%
      const newHost = await createThrowawayTestUser({
        email: buildTestEmail('s10comm.h2', runId),
        role: 'host',
        fullName: `S10 Comm H2 ${runId}`,
        planCode: 'host_monthly',
      });
      await setUserPhoneWithAdmin(newHost.userId, '+8801711777222');
      const newComp = await createThrowawayVerifiedCompany({
        email: buildTestEmail('s10comm.c2', runId),
        fullName: `S10 Comm C2 ${runId}`,
        businessName: `S10 Comm C2 ${runId}`,
        planCode: 'company_pro',
      });
      const newVend = await createThrowawayVerifiedVendor({
        email: buildTestEmail('s10comm.v2', runId),
        fullName: `S10 Comm V2 ${runId}`,
        businessName: `S10 Comm V2 ${runId}`,
        planCode: 'vendor_pro',
        primaryCategorySlug: 'catering',
      });
      createdUserIds.push(newHost.userId, newComp.userId, newVend.userId);

      const catId = await getFirstActiveEventCategoryIdWithAdmin();
      const vendorCatId = await getVendorCategoryIdBySlugWithAdmin('catering');
      const newEvent = await publishEventForTestHostWithAdmin({
        hostId: newHost.userId,
        categoryId: catId,
        title: `S10 4.25% Event ${runId}`,
        eventDate,
        biddingDeadline: deadlineIso,
        budgetMin: 300_000,
        budgetMax: 500_000,
      });

      const [hSess, cSess, vSess] = await Promise.all([
        createUserSupabaseTestClient(newHost.email),
        createUserSupabaseTestClient(newComp.email),
        createUserSupabaseTestClient(newVend.email),
      ]);

      const { data: bidId } = await submitBidViaCompanyClient(cSess.client, {
        eventId: newEvent.id,
        proposedAmount: 400_000,
        validUntilIso,
      });
      const { error: awErr } = await hSess.client.rpc('award_event_to_bid', {
        p_event_id: newEvent.id,
        p_bid_id: bidId!,
      });
      expect(awErr).toBeNull();

      const { data: rfqId } = await sendRfqViaCompanyClient(cSess.client, {
        eventId: newEvent.id,
        vendorId: newVend.vendorId,
        categoryId: vendorCatId,
        title: `S10 4.25% RFQ ${runId}`,
        requirements: 'Snapshot 4.25% commission check on Track 2 booking.',
        serviceDate: eventDate,
        guestOrUnitCount: 100,
        deliveryLocation: 'Dhaka',
        responseDeadlineIso: new Date(Date.now() + 72 * 3600_000).toISOString(),
      });
      const { data: qId } = await submitQuotationViaVendorClient(vSess.client, {
        rfqId: rfqId!,
        quotedAmount: 100_000,
        lineItems: [{ title: 'Catering', quantity: 1, unit_price: 100_000 }],
      });
      const { data: bookingRes, error: accErr } =
        await acceptQuotationViaCompanyClient(cSess.client, qId!);
      expect(accErr).toBeNull();
      const bookingId = (bookingRes as Record<string, unknown>).booking_id as string;

      const [newT1, newT2, oldAfter] = await Promise.all([
        readMilestonesForEventWithAdmin(newEvent.id),
        readTrack2MilestonesForBookingWithAdmin(bookingId),
        readMilestonesForEventWithAdmin(oldSetup.event.id),
      ]);

      expect(Number(newT1[0]!.commission_rate_pct)).toBe(4.25);
      expect(Number(newT2[0]!.commission_rate_pct)).toBe(4.25);
      // Old contract keeps 3.00% snapshot unchanged!
      expect(Number(oldAfter[0]!.commission_rate_pct)).toBe(3);
    } finally {
      await setPlatformCommissionRateWithAdmin('company', 3);
      await setPlatformCommissionRateWithAdmin('vendor', 3);
      await adminCtx.close();
    }
  });
});
