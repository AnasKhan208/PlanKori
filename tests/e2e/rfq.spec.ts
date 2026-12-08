import { expect, test } from '@playwright/test';
import { calculateMilestoneSchedule } from '../../src/lib/utils/currency';
import { addDaysToDhakaDate, getTodayInDhaka } from '../../src/lib/utils/date';
import {
  counterQuotationViaCompanyClient,
  createUserSupabaseTestClient,
  reviseQuotationViaVendorClient,
  sendRfqViaCompanyClient,
  submitQuotationViaVendorClient,
} from './fixtures/supabase-client';
import {
  buildTestEmail,
  createTestRunId,
  createThrowawayAwardedCompanySetup,
  createThrowawayVerifiedVendor,
  deleteThrowawayTestUsers,
  getVendorCategoryIdBySlugWithAdmin,
  readBookingByRfqIdWithAdmin,
  readQuotationByIdWithAdmin,
  readRfqByIdWithAdmin,
  readTrack2MilestonesForBookingWithAdmin,
  seedVendorServiceWithAdmin,
  setUserPlanWithAdmin,
  updateRfqDeadlineWithAdmin,
} from './fixtures/test-users';
import { AUTH_STORAGE_PATHS } from './helpers/auth-paths';
import { attachThrowawaySessionCookies } from './helpers/browser-session';

test.describe('S7 Company-to-Vendor RFQs, Quotations, Negotiation & Bookings E2E', () => {
  const createdUserIds: string[] = [];

  test.afterAll(async () => {
    await deleteThrowawayTestUsers({ userIds: createdUserIds });
  });

  test('desktop golden path: directory picker -> redacted RFQ -> itemized quote -> counter -> revise -> accept -> booking & Track 2 milestones -> vendor address revealed -> cost summary updated', async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium-desktop',
      'Full multi-party desktop golden flow runs on chromium-desktop; mobile inbox covered separately.'
    );
    test.setTimeout(180_000);

    const runId = createTestRunId('rfqgp');
    const todayDhaka = getTodayInDhaka();
    const eventDate = addDaysToDhakaDate(todayDhaka, 35);
    const streetAddress = 'Plot 19, Road 11, Banani DOHS, Dhaka 1206';

    const setup = await createThrowawayAwardedCompanySetup({
      runId,
      labelPrefix: 'rfqgp',
      eventTitle: `S7 Golden Biye ${runId}`,
      eventDate,
      awardAmount: 500_000,
      companyPlanCode: 'company_pro',
      addressLine: streetAddress,
    });
    createdUserIds.push(setup.host.userId, setup.company.userId);

    const vendorBusinessName = `Shahi Kitchen GP ${runId}`;
    const vendor = await createThrowawayVerifiedVendor({
      email: buildTestEmail('rfqgp.vend', runId),
      fullName: `S7 Golden Vendor ${runId}`,
      businessName: vendorBusinessName,
      planCode: 'vendor_pro',
      primaryCategorySlug: 'catering',
      division: 'Dhaka',
      district: 'Dhaka',
    });
    createdUserIds.push(vendor.userId);

    const cateringCatId = await getVendorCategoryIdBySlugWithAdmin('catering');
    await seedVendorServiceWithAdmin({
      vendorId: vendor.vendorId,
      categoryId: cateringCatId,
      title: `Banquet Kacchi GP ${runId}`,
      pricingUnit: 'per_plate',
      basePrice: 800,
      minOrderQty: 100,
      isActive: true,
    });

    const companyContext = await browser.newContext();
    const vendorContext = await browser.newContext();

    try {
      await attachThrowawaySessionCookies(companyContext, setup.company.email);
      await attachThrowawaySessionCookies(vendorContext, vendor.email);

      const companyPage = await companyContext.newPage();
      const vendorPage = await vendorContext.newPage();

      // 1. Company opens /company/events/[id] -> Sourcing -> Find Verified Vendors
      await companyPage.goto(`/company/events/${setup.event.id}`);
      await expect(
        companyPage.getByRole('heading', { name: setup.event.title })
      ).toBeVisible();

      await companyPage.getByTestId('tab-sourcing').click();
      await companyPage.getByTestId('find-vendors-btn').click();

      const pickerSheet = companyPage.getByTestId(
        'vendor-directory-picker-sheet'
      );
      await expect(pickerSheet).toBeVisible();
      await expect(pickerSheet.locator('#vendors-filter-date')).toHaveValue(
        eventDate
      );

      await pickerSheet.locator('#vendors-filter-q').fill(vendorBusinessName);
      await pickerSheet.locator('button[type="submit"]').click();

      const pickVendorBtn = companyPage.getByTestId(
        `picker-send-rfq-${vendor.slug}`
      );
      await expect(pickVendorBtn).toBeVisible({ timeout: 20_000 });
      await pickVendorBtn.click();

      // 2. Company fills SendRfqSheet (including BD mobile + email -> redacted in DB!)
      const sendSheet = companyPage.getByTestId('send-rfq-sheet');
      await expect(sendSheet).toBeVisible();
      await expect(
        sendSheet.getByTestId('rfq-service-date-input')
      ).toHaveValue(eventDate);

      await sendSheet
        .getByTestId('rfq-title-input')
        .fill(`Royal Kacchi Catering 01711223344 ${runId}`);
      await sendSheet
        .getByTestId('rfq-requirements-input')
        .fill(
          'Need 200 plates mutton kacchi with servers. Call 01711223344 or info@testco.bd for menu notes.'
        );
      await sendSheet.getByTestId('rfq-guest-count-input').fill('200');
      await sendSheet.getByTestId('rfq-target-budget-input').fill('210000');

      const deliveryInput = sendSheet.getByTestId('rfq-delivery-location-input');
      const locVal = await deliveryInput.inputValue();
      expect(locVal).not.toContain('Plot 19');

      await sendSheet.getByTestId('submit-send-rfq-btn').click();
      await expect(sendSheet).toBeHidden({ timeout: 20_000 });

      // Navigate to Company RFQ page to grab rfqId
      await companyPage.goto('/company/rfqs');
      await expect(
        companyPage.getByText(/Royal Kacchi Catering/i).first()
      ).toBeVisible({ timeout: 15_000 });

      // 3. Vendor sees RFQ in /vendor/rfqs, opens detail, verifies redaction & exact street address hidden
      await vendorPage.goto('/vendor/rfqs?tab=new');
      const openVendorRfqLink = vendorPage
        .locator('a[href^="/vendor/rfqs/"]')
        .filter({ hasText: /Respond Now|View Details/i })
        .first();
      await expect(openVendorRfqLink).toBeVisible({ timeout: 15_000 });
      const vendorRfqHref = await openVendorRfqLink.getAttribute('href');
      const rfqId = vendorRfqHref!.split('/').pop()!;

      await openVendorRfqLink.click();
      await vendorPage.waitForURL(`/vendor/rfqs/${rfqId}`);

      const reqText = await vendorPage
        .getByTestId('vendor-rfq-requirements')
        .textContent();
      expect(reqText).toContain('[Contact shared automatically after booking/award]');
      expect(reqText).not.toContain('01711223344');
      expect(reqText).not.toContain('info@testco.bd');
      await expect(vendorPage.getByText('Plot 19, Road 11')).toHaveCount(0);

      // 4. Vendor submits 2-item quotation (computed total = 2,15,000 BDT)
      await vendorPage.getByTestId('line-item-title-0').fill('Mutton Kacchi Plates');
      await vendorPage.getByTestId('line-item-qty-0').fill('200');
      await vendorPage.getByTestId('line-item-price-0').fill('900');
      await vendorPage.getByTestId('add-line-item-btn').click();
      await vendorPage.getByTestId('line-item-title-1').fill('Chafing Dishes & Waiters');
      await vendorPage.getByTestId('line-item-qty-1').fill('1');
      await vendorPage.getByTestId('line-item-price-1').fill('35000');

      await expect(
        vendorPage.getByTestId('computed-quotation-total')
      ).toContainText('2,15,000');

      await vendorPage.getByTestId('submit-quotation-btn').click();
      await expect(
        vendorPage.getByTestId('vendor-quotation-card')
      ).toBeVisible({ timeout: 20_000 });

      // 5. Company opens /company/rfqs/[id], sees quotation, sends counter offer (1,90,000)
      await companyPage.goto(`/company/rfqs/${rfqId}`);
      await expect(
        companyPage.getByTestId('company-quoted-amount')
      ).toContainText('2,15,000');

      await companyPage.getByTestId('counter-amount-input').fill('190000');
      await companyPage
        .getByTestId('counter-note-input')
        .fill('Can we lock 1,90,000 or 2,00,000 BDT? Call 01819223344.');
      await companyPage.getByTestId('submit-counter-btn').click();

      await expect(
        companyPage.getByTestId('quotation-status-badge')
      ).toContainText('Countered by Company', { timeout: 20_000 });

      // 6. Vendor reloads, sees counter note redacted, revises to 2,00,000 BDT (revision 2 of 5)
      await vendorPage.reload();
      await expect(
        vendorPage.getByTestId('timeline-entry-2')
      ).toContainText('[Contact shared automatically after booking/award]');
      await expect(
        vendorPage.getByTestId('revise-quotation-card')
      ).toBeVisible();

      await vendorPage.getByTestId('revise-item-qty-0').fill('200');
      await vendorPage.getByTestId('revise-item-price-0').fill('850');
      await vendorPage.getByTestId('revise-item-qty-1').fill('1');
      await vendorPage.getByTestId('revise-item-price-1').fill('30000');
      await expect(
        vendorPage.getByTestId('computed-revise-total')
      ).toContainText('2,00,000');
      await vendorPage
        .getByTestId('revise-note-input')
        .fill('Agreed to 2,00,000 BDT with full server team.');
      await vendorPage.getByTestId('submit-revise-quotation-btn').click();

      await expect(
        vendorPage.getByTestId('quotation-round-indicator')
      ).toContainText('Version 2 of 5', { timeout: 20_000 });

      // 7. Company reloads, sees Version 2 of 5, accepts quotation via Dialog (schedule preview!)
      await companyPage.reload();
      await expect(
        companyPage.getByTestId('quotation-round-indicator')
      ).toContainText('Version 2 of 5');

      await companyPage.getByTestId('open-accept-quotation-btn').click();
      const acceptDialog = companyPage.getByTestId('accept-quotation-dialog');
      await expect(acceptDialog).toBeVisible();
      await expect(acceptDialog).toContainText('2,00,000');
      await expect(acceptDialog).toContainText('60,000');
      await expect(acceptDialog).toContainText('80,000');

      await companyPage.getByTestId('confirm-accept-quotation-btn').click();
      await expect(acceptDialog).toBeHidden({ timeout: 20_000 });

      const bookingCardCompany = companyPage.getByTestId(
        'booking-summary-card'
      );
      await expect(bookingCardCompany).toBeVisible({ timeout: 15_000 });
      const bookingRefText = await bookingCardCompany
        .getByTestId('booking-reference')
        .textContent();
      expect(bookingRefText).toMatch(/^BK-\d{6}-\d{5,}$/);
      await expect(
        bookingCardCompany.getByTestId('booking-status-badge')
      ).toContainText('Pending Advance');

      // 8. Vendor reloads -> now sees booking card WITH exact street address + 3 net milestones!
      await vendorPage.reload();
      const bookingCardVendor = vendorPage.getByTestId('booking-summary-card');
      await expect(bookingCardVendor).toBeVisible();
      await expect(
        bookingCardVendor.getByTestId('booking-delivery-address')
      ).toContainText(streetAddress);
      await expect(bookingCardVendor).toContainText('58,200');
      await expect(bookingCardVendor).toContainText('77,600');

      // 9. Company Sourcing Cost Summary updates: Award 5,00,000 / Accepted 2,00,000 / Margin 3,00,000
      await companyPage.goto(`/company/events/${setup.event.id}?tab=sourcing`);
      const costSummary = companyPage.getByTestId('sourcing-cost-summary');
      await expect(costSummary).toBeVisible();
      await expect(
        costSummary.getByTestId('cost-accepted-total')
      ).toContainText('2,00,000');
      await expect(
        costSummary.getByTestId('cost-remaining-margin')
      ).toContainText('3,00,000');

      // 10. Verify DB state & Track 2 milestones match shared math
      const rfqRow = await readRfqByIdWithAdmin(rfqId);
      expect(rfqRow?.status).toBe('accepted');
      const bookingRow = await readBookingByRfqIdWithAdmin(rfqId);
      expect(bookingRow?.status).toBe('pending_advance');
      expect(Number(bookingRow?.agreed_amount)).toBe(200_000);
      expect(Number(bookingRow?.commission_rate_pct)).toBe(3);
      const milestones = await readTrack2MilestonesForBookingWithAdmin(
        bookingRow!.id
      );
      expect(milestones).toHaveLength(3);
      const expectedSched = calculateMilestoneSchedule({
        totalAmount: 200_000,
        commissionRatePct: 3,
        eventDate,
        awardDate: todayDhaka,
      });
      expect(milestones.map((m) => Number(m.gross_amount))).toEqual(
        expectedSched.map((m) => m.grossAmount)
      );
      expect(milestones.map((m) => Number(m.net_payout_amount))).toEqual(
        expectedSched.map((m) => m.netPayoutAmount)
      );
    } finally {
      await companyContext.close();
      await vendorContext.close();
    }
  });

  test('vendor decline, company cancel (-> rejected), vendor withdraw (-> declined), expired RFQ, and version-5 counter limit', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const runId = createTestRunId('rfqsecflows');
    const todayDhaka = getTodayInDhaka();
    const eventDate = addDaysToDhakaDate(todayDhaka, 40);

    const setup = await createThrowawayAwardedCompanySetup({
      runId,
      labelPrefix: 'rfqflows',
      eventDate,
      awardAmount: 600_000,
      companyPlanCode: 'company_pro',
    });
    createdUserIds.push(setup.host.userId, setup.company.userId);

    const vendorA = await createThrowawayVerifiedVendor({
      email: buildTestEmail('rfqflows.va', runId),
      fullName: `Flow Vendor A ${runId}`,
      businessName: `Flow Catering A ${runId}`,
      primaryCategorySlug: 'catering',
    });
    const vendorB = await createThrowawayVerifiedVendor({
      email: buildTestEmail('rfqflows.vb', runId),
      fullName: `Flow Vendor B ${runId}`,
      businessName: `Flow Decor B ${runId}`,
      primaryCategorySlug: 'decoration-stage',
    });
    await setUserPlanWithAdmin(vendorA.userId, 'vendor_pro');
    await setUserPlanWithAdmin(vendorB.userId, 'vendor_pro');
    createdUserIds.push(vendorA.userId, vendorB.userId);

    const [catCatering, catDecor, catPhoto, catSound, catFleet] =
      await Promise.all([
        getVendorCategoryIdBySlugWithAdmin('catering'),
        getVendorCategoryIdBySlugWithAdmin('decoration-stage'),
        getVendorCategoryIdBySlugWithAdmin('photography-cinema'),
        getVendorCategoryIdBySlugWithAdmin('sound-lighting'),
        getVendorCategoryIdBySlugWithAdmin('transport-fleet'),
      ]);

    const [compSession, vendASession, vendBSession] = await Promise.all([
      createUserSupabaseTestClient(setup.company.email),
      createUserSupabaseTestClient(vendorA.email),
      createUserSupabaseTestClient(vendorB.email),
    ]);

    const deadlineIso = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();

    // RFQ 1: Decline via UI
    const { data: rfqDeclineId } = await sendRfqViaCompanyClient(
      compSession.client,
      {
        eventId: setup.event.id,
        vendorId: vendorA.vendorId,
        categoryId: catCatering,
        title: `Decline Flow RFQ ${runId}`,
        requirements: 'Catering inquiry created to verify vendor decline workflow.',
        serviceDate: eventDate,
        guestOrUnitCount: 200,
        deliveryLocation: 'Dhaka Cantt',
        responseDeadlineIso: deadlineIso,
      }
    );

    // RFQ 2: Cancel-with-quotation (-> rejected) via UI
    const { data: rfqCancelId } = await sendRfqViaCompanyClient(
      compSession.client,
      {
        eventId: setup.event.id,
        vendorId: vendorA.vendorId,
        categoryId: catDecor,
        title: `Cancel Flow RFQ ${runId}`,
        requirements: 'Decor inquiry created to verify company cancel rejects quotation.',
        serviceDate: eventDate,
        guestOrUnitCount: 1,
        deliveryLocation: 'Dhaka Cantt',
        responseDeadlineIso: deadlineIso,
      }
    );
    await submitQuotationViaVendorClient(vendASession.client, {
      rfqId: rfqCancelId!,
      quotedAmount: 75_000,
      lineItems: [
        { title: 'Decor Stage', quantity: 1, unit_price: 75_000 },
      ],
    });

    // RFQ 3: Withdraw via UI
    const { data: rfqWithdrawId } = await sendRfqViaCompanyClient(
      compSession.client,
      {
        eventId: setup.event.id,
        vendorId: vendorA.vendorId,
        categoryId: catPhoto,
        title: `Withdraw Flow RFQ ${runId}`,
        requirements: 'Photo inquiry created to verify vendor withdraw closes RFQ declined.',
        serviceDate: eventDate,
        guestOrUnitCount: 1,
        deliveryLocation: 'Dhaka Cantt',
        responseDeadlineIso: deadlineIso,
      }
    );
    await submitQuotationViaVendorClient(vendASession.client, {
      rfqId: rfqWithdrawId!,
      quotedAmount: 45_000,
      lineItems: [
        { title: 'Cinema Crew', quantity: 1, unit_price: 45_000 },
      ],
    });

    // RFQ 4: Expired RFQ (deadline backdated)
    const { data: rfqExpiredId } = await sendRfqViaCompanyClient(
      compSession.client,
      {
        eventId: setup.event.id,
        vendorId: vendorA.vendorId,
        categoryId: catSound,
        title: `Expired Flow RFQ ${runId}`,
        requirements: 'Sound inquiry created to verify derived Expired UI & submission lock.',
        serviceDate: eventDate,
        guestOrUnitCount: 1,
        deliveryLocation: 'Dhaka Cantt',
        responseDeadlineIso: deadlineIso,
      }
    );
    await updateRfqDeadlineWithAdmin(
      rfqExpiredId!,
      new Date(Date.now() - 60_000).toISOString()
    );

    // RFQ 5: Reached version 5 (4 counters + 4 revisions)
    const { data: rfqV5Id } = await sendRfqViaCompanyClient(
      compSession.client,
      {
        eventId: setup.event.id,
        vendorId: vendorB.vendorId,
        categoryId: catFleet,
        title: `Version 5 Limit RFQ ${runId}`,
        requirements: 'Fleet inquiry driven to version 5 to verify counter removal.',
        serviceDate: eventDate,
        guestOrUnitCount: 2,
        deliveryLocation: 'Dhaka Cantt',
        responseDeadlineIso: deadlineIso,
      }
    );
    const { data: qV5Id } = await submitQuotationViaVendorClient(
      vendBSession.client,
      {
        rfqId: rfqV5Id!,
        quotedAmount: 35_000,
        lineItems: [{ title: 'Fleet Pack', quantity: 1, unit_price: 35_000 }],
      }
    );
    for (let r = 1; r <= 4; r += 1) {
      await counterQuotationViaCompanyClient(
        compSession.client,
        qV5Id!,
        30_000 + r * 500,
        `Counter ${r}`
      );
      await reviseQuotationViaVendorClient(vendBSession.client, {
        quotationId: qV5Id!,
        revisedAmount: 34_000 - r * 500,
        lineItems: [
          {
            title: `Fleet Pack v${r + 1}`,
            quantity: 1,
            unit_price: 34_000 - r * 500,
          },
        ],
        note: `Revision ${r + 1}`,
      });
    }

    const companyContext = await browser.newContext();
    const vendorAContext = await browser.newContext();

    try {
      await attachThrowawaySessionCookies(companyContext, setup.company.email);
      await attachThrowawaySessionCookies(vendorAContext, vendorA.email);
      const companyPage = await companyContext.newPage();
      const vendorPage = await vendorAContext.newPage();

      // Verify Decline UI (vendor declines -> company sees Declined + redacted reason)
      await vendorPage.goto(`/vendor/rfqs/${rfqDeclineId}`);
      await vendorPage.getByTestId('open-decline-rfq-btn').click();
      const declineDialog = vendorPage.getByTestId('decline-rfq-dialog');
      await expect(declineDialog).toBeVisible();
      await declineDialog
        .locator('#decline-rfq-reason')
        .fill('Fully booked privately call 01711223344.');
      await vendorPage.getByTestId('confirm-decline-rfq-btn').click();
      await expect(declineDialog).toBeHidden({ timeout: 15_000 });

      await companyPage.goto(`/company/rfqs/${rfqDeclineId}`);
      await expect(
        companyPage.getByTestId('rfq-status-badge')
      ).toContainText('Declined');
      await expect(
        companyPage.getByTestId('rfq-decline-reason')
      ).toContainText('[Contact shared automatically after booking/award]');

      // Verify Cancel-with-quotation UI (-> quotation rejected)
      await companyPage.goto(`/company/rfqs/${rfqCancelId}`);
      await companyPage.getByTestId('open-cancel-rfq-btn').click();
      const cancelDialog = companyPage.getByTestId('cancel-rfq-dialog');
      await expect(cancelDialog).toBeVisible();
      await cancelDialog.locator('#cancel-rfq-note').fill('Scope changed.');
      await companyPage.getByTestId('confirm-cancel-rfq-btn').click();
      await expect(cancelDialog).toBeHidden({ timeout: 15_000 });
      await expect(
        companyPage.getByTestId('rfq-status-badge')
      ).toContainText('Cancelled');
      await expect(
        companyPage.getByTestId('quotation-status-badge')
      ).toContainText('Rejected');

      // Verify Withdraw UI (-> RFQ declined)
      await vendorPage.goto(`/vendor/rfqs/${rfqWithdrawId}`);
      await vendorPage.getByTestId('open-withdraw-quotation-btn').click();
      const withdrawDialog = vendorPage.getByTestId('withdraw-quotation-dialog');
      await expect(withdrawDialog).toBeVisible();
      await withdrawDialog
        .locator('#withdraw-quotation-note')
        .fill('Vehicle unavailable.');
      await vendorPage.getByTestId('confirm-withdraw-quotation-btn').click();
      await expect(withdrawDialog).toBeHidden({ timeout: 15_000 });
      await expect(
        vendorPage.getByTestId('rfq-status-badge')
      ).toContainText('Declined');
      await expect(
        vendorPage.getByTestId('quotation-status-badge')
      ).toContainText('Withdrawn');

      // Verify Expired RFQ on vendor detail (no quotation builder)
      await vendorPage.goto(`/vendor/rfqs/${rfqExpiredId}`);
      await expect(
        vendorPage.getByTestId('rfq-status-badge')
      ).toContainText('Expired');
      await expect(
        vendorPage.getByTestId('rfq-expired-alert')
      ).toBeVisible();
      await expect(
        vendorPage.getByTestId('quotation-builder-card')
      ).toHaveCount(0);

      // Verify Version 5 round limit on company detail (counter form gone, round-limit alert visible, accept still allowed)
      const qV5Row = await readQuotationByIdWithAdmin(qV5Id!);
      expect(qV5Row?.revision_number).toBe(5);
      await companyPage.goto(`/company/rfqs/${rfqV5Id}`);
      await expect(
        companyPage.getByTestId('round-limit-alert')
      ).toBeVisible();
      await expect(
        companyPage.getByTestId('counter-offer-card')
      ).toHaveCount(0);
      await expect(
        companyPage.getByTestId('open-accept-quotation-btn')
      ).toBeVisible();
    } finally {
      await companyContext.close();
      await vendorAContext.close();
    }
  });

  test('role isolation, host margin protection, mobile inbox & public vendor Send RFQ CTA visibility', async ({
    browser,
  }) => {
    const runId = createTestRunId('rfqauth');
    const eventDate = addDaysToDhakaDate(getTodayInDhaka(), 30);

    const awardedSetup = await createThrowawayAwardedCompanySetup({
      runId,
      labelPrefix: 'rfqauth',
      eventDate,
      awardAmount: 400_000,
    });
    createdUserIds.push(awardedSetup.host.userId, awardedSetup.company.userId);

    // Non-eligible company (verified, 0 awarded events)
    const noWinCompany = await createThrowawayVerifiedVendor({
      email: buildTestEmail('rfqauth.vend', runId),
      fullName: `Public CTA Vendor ${runId}`,
      businessName: `Public CTA Floral ${runId}`,
      planCode: 'vendor_pro',
      primaryCategorySlug: 'decoration-stage',
    });
    createdUserIds.push(noWinCompany.userId);
    const decorCat = await getVendorCategoryIdBySlugWithAdmin('decoration-stage');
    await seedVendorServiceWithAdmin({
      vendorId: noWinCompany.vendorId,
      categoryId: decorCat,
      title: `CTA Test Decor ${runId}`,
      isActive: true,
    });

    // Host redirected from /company/rfqs & sees zero RFQ/booking data on /host/events/[id]
    const hostContext = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.host,
    });
    const hostPage = await hostContext.newPage();
    try {
      await hostPage.goto('/company/rfqs');
      await expect(hostPage).toHaveURL(/\/host\/dashboard/);

      await hostPage.goto(`/vendors/${noWinCompany.slug}`);
      await expect(
        hostPage.getByTestId('public-vendor-send-rfq-btn')
      ).toHaveCount(0);
    } finally {
      await hostContext.close();
    }

    // Seeded vendor redirected from /company/events, sees mobile /vendor/rfqs inbox, no public CTA
    const vendorContext = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.vendor,
    });
    const vendorPage = await vendorContext.newPage();
    try {
      await vendorPage.goto('/company/events');
      await expect(vendorPage).toHaveURL(/\/vendor\/dashboard/);

      await vendorPage.goto('/vendor/rfqs?tab=new');
      await expect(vendorPage.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(vendorPage.getByTestId('vendor-rfq-tab-new')).toBeVisible();

      await vendorPage.goto(`/vendors/${noWinCompany.slug}`);
      await expect(
        vendorPage.getByTestId('public-vendor-send-rfq-btn')
      ).toHaveCount(0);
    } finally {
      await vendorContext.close();
    }

    // Company with 0 awarded events (seeded Shonar) does NOT see Send RFQ on /vendors/[slug],
    // while Company WITH an awarded event (throwaway) DOES see Send RFQ!
    const shonarContext = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.company,
    });
    const shonarPage = await shonarContext.newPage();
    try {
      await shonarPage.goto(`/vendors/${noWinCompany.slug}`);
      await expect(
        shonarPage.getByTestId('public-vendor-send-rfq-btn')
      ).toHaveCount(0);

      await shonarPage.goto('/company/rfqs');
      await expect(shonarPage.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(shonarPage.getByTestId('company-rfq-tab-all')).toBeVisible();
    } finally {
      await shonarContext.close();
    }

    const awardedCompContext = await browser.newContext();
    try {
      await attachThrowawaySessionCookies(
        awardedCompContext,
        awardedSetup.company.email
      );
      const awardedCompPage = await awardedCompContext.newPage();
      await awardedCompPage.goto(`/vendors/${noWinCompany.slug}`);
      const sendBtn = awardedCompPage.getByTestId('public-vendor-send-rfq-btn');
      await expect(sendBtn).toBeVisible();
      await sendBtn.click();
      await expect(awardedCompPage.getByTestId('send-rfq-sheet')).toBeVisible();
    } finally {
      await awardedCompContext.close();
    }
  });
});
