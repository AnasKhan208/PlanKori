import { expect, test } from '@playwright/test';
import {
  addDaysToDhakaDate,
  dhakaLocalDateTimeToIso,
  getTodayInDhaka,
} from '../../src/lib/utils/date';
import { CONTACT_REDACTION_PLACEHOLDER } from '../../src/lib/utils/sanitize';
import {
  buildTestEmail,
  createTestRunId,
  createThrowawayTestUser,
  createThrowawayVerifiedCompany,
  deleteThrowawayTestUsers,
  getFirstActiveEventCategoryIdWithAdmin,
  publishEventForTestHostWithAdmin,
  readProfileByEmailWithAdmin,
  setEventBiddingDeadlineWithAdmin,
  type ThrowawayTestUser,
  type ThrowawayVerifiedCompany,
} from './fixtures/test-users';
import { attachThrowawaySessionCookies } from './helpers/browser-session';
import { selectComboboxOption } from './helpers/select';

test.describe('S4 Company Job Board, Brief Viewer, Structured Bidding & Tracker', () => {
  const createdUserIds: string[] = [];

  test.afterAll(async () => {
    await deleteThrowawayTestUsers({ userIds: createdUserIds });
  });

  test('verified company filters jobs, verifies brief masking, submits bid with contact redaction, edits, withdraws, and cannot re-bid; host sees bid count & edit lock, then cancels to expire active bid', async ({
    browser,
  }, testInfo) => {
    const runId = createTestRunId(`bid-${testInfo.project.name}`);
    const todayDhaka = getTodayInDhaka();
    const eventDate = addDaysToDhakaDate(todayDhaka, 60);
    const deadlineIso = dhakaLocalDateTimeToIso(
      addDaysToDhakaDate(todayDhaka, 25),
      '18:00'
    )!;

    const secretHostName = `SecretHostName_${runId}`;
    const secretAddress = `SECRET_STREET_404_${runId}`;

    const hostUser: ThrowawayTestUser = await createThrowawayTestUser({
      email: buildTestEmail('bid.host', runId),
      role: 'host',
      fullName: secretHostName,
    });
    createdUserIds.push(hostUser.userId);

    const companyUser: ThrowawayVerifiedCompany =
      await createThrowawayVerifiedCompany({
        email: buildTestEmail('bid.comp', runId),
        fullName: 'Verified Agency Rep',
        businessName: `Bid Test Agency ${runId}`,
      });
    createdUserIds.push(companyUser.userId);

    const catId = await getFirstActiveEventCategoryIdWithAdmin();

    const mainEventTitle = `Dhaka Royal Biye ${runId}`;
    const mainEvent = await publishEventForTestHostWithAdmin({
      hostId: hostUser.userId,
      categoryId: catId,
      title: mainEventTitle,
      eventDate,
      biddingDeadline: deadlineIso,
      division: 'Dhaka',
      district: 'Dhaka',
      venueName: 'Sena Malancha Hall',
      addressLine: secretAddress,
      guestCount: 400,
      budgetMin: 500000,
      budgetMax: 850000,
    });

    // Second event to test cancelling after an active bid expires the bid
    const cancelTargetTitle = `Cancel Flow Event ${runId}`;
    const cancelTargetEvent = await publishEventForTestHostWithAdmin({
      hostId: hostUser.userId,
      categoryId: catId,
      title: cancelTargetTitle,
      eventDate: addDaysToDhakaDate(todayDhaka, 62),
      biddingDeadline: deadlineIso,
      division: 'Dhaka',
      district: 'Dhaka',
      budgetMin: 400000,
      budgetMax: 700000,
    });

    // Deadline-passed event (invisible on job board & 404 on direct URL)
    const expiredEventTitle = `Expired Deadline Job ${runId}`;
    const expiredEvent = await publishEventForTestHostWithAdmin({
      hostId: hostUser.userId,
      categoryId: catId,
      title: expiredEventTitle,
      eventDate: addDaysToDhakaDate(todayDhaka, 65),
      biddingDeadline: new Date(Date.now() - 3600_000).toISOString(),
      division: 'Dhaka',
      district: 'Dhaka',
    });

    const hostContext = await browser.newContext();
    const companyContext = await browser.newContext();
    await attachThrowawaySessionCookies(hostContext, hostUser.email);
    await attachThrowawaySessionCookies(companyContext, companyUser.email);

    const hostPage = await hostContext.newPage();
    const companyPage = await companyContext.newPage();

    try {
      // 1) Host sees unlocked hint when 0 active bids exist
      await hostPage.goto(`/host/events/${mainEvent.id}`);
      await expect(hostPage.getByTestId('host-bids-unlocked-hint')).toBeVisible();
      await expect(
        hostPage.getByRole('link', { name: 'Edit Details' })
      ).toBeVisible();

      // 2) Company browses /company/jobs, filters by keyword/division/category/budget,
      //    and confirms deadline-passed event is NOT listed
      await companyPage.goto('/company/jobs');
      await expect(
        companyPage.getByRole('heading', {
          level: 1,
          name: 'Open Event Job Board',
        })
      ).toBeVisible();

      await expect(companyPage.getByText(expiredEventTitle)).toHaveCount(0);

      await companyPage.getByLabel('Search Event Title').fill(mainEventTitle);
      await selectComboboxOption(
        companyPage,
        'Event Category',
        'Biye & Reception'
      );
      await selectComboboxOption(companyPage, 'Division', 'Dhaka');
      await companyPage.getByLabel('Min Budget (৳)').fill('400000');
      await companyPage.getByLabel('Max Budget (৳)').fill('900000');
      await companyPage.getByRole('button', { name: 'Apply Filters' }).click();

      await expect(companyPage.getByText(mainEventTitle)).toBeVisible();

      // Direct URL to deadline-passed event must render not-found
      await companyPage.goto(`/company/jobs/${expiredEvent.id}`);
      await expect(
        companyPage.getByRole('heading', { name: 'Page not found' })
      ).toBeVisible();

      // 3) Company opens masked brief and verifies zero street address or host identity
      await companyPage.goto(`/company/jobs/${mainEvent.id}`);
      await expect(
        companyPage.getByRole('heading', { level: 1, name: mainEventTitle })
      ).toBeVisible();
      const bodyText = await companyPage.locator('main').innerText();
      expect(bodyText).not.toContain(secretAddress);
      expect(bodyText).not.toContain(secretHostName);
      expect(bodyText).not.toContain(hostUser.email);

      // 4) Submit structured bid with 2 line items + phone, email & Bengali phone
      await companyPage
        .locator('#pkg-title-0')
        .fill('Shahi Floral Stage & Entrance');
      await companyPage.locator('#pkg-qty-0').fill('1');
      await companyPage.locator('#pkg-price-0').fill('400000');

      await companyPage.getByRole('button', { name: 'Add Line Item' }).click();
      await companyPage.locator('#pkg-title-1').fill('Guest Hospitality Crew');
      await companyPage.locator('#pkg-qty-1').fill('2');
      await companyPage.locator('#pkg-price-1').fill('125000');

      // Subtotal 400000 + 250000 = 650000 auto-fills proposedAmount
      await expect(companyPage.locator('#bid-proposed-amount')).toHaveValue(
        '650000'
      );

      await companyPage
        .locator('#bid-cover-letter')
        .fill(
          'Full Dhaka wedding execution proposal for 400 guests. Call 01711223344, email sales@agency.bd, or call ০১৮১৯৩৩৪৪৫৫ for details.'
        );
      await expect(
        companyPage.getByTestId('redaction-preview-warning')
      ).toBeVisible();

      await companyPage.getByRole('button', { name: 'Submit Bid' }).click();
      await expect(
        companyPage.getByText('Bid submitted! Monthly quota updated.')
      ).toBeVisible();
      await expect(companyPage.getByTestId('bid-summary-card')).toBeVisible();

      // 5) Check /company/bids shows redacted cover letter (no raw phone/email)
      await companyPage.goto('/company/bids');
      await expect(companyPage.getByText(mainEventTitle)).toBeVisible();
      const trackerText = await companyPage.locator('main').innerText();
      expect(trackerText).toContain(CONTACT_REDACTION_PLACEHOLDER);
      expect(trackerText).not.toContain('01711223344');
      expect(trackerText).not.toContain('sales@agency.bd');
      expect(trackerText).not.toContain('০১৮১৯৩৩৪৪৫৫');

      // 6) Host sees bid count on /host/events, /host/events/[id], real KPI on /host/dashboard, and edit lock
      await hostPage.goto('/host/dashboard');
      await expect(
        hostPage.getByTestId('host-bids-locked-alert')
      ).toHaveCount(0);
      await expect(
        hostPage.getByText('Submitted & shortlisted bids across your events')
      ).toBeVisible();

      await hostPage.goto('/host/events');
      await expect(
        hostPage.getByText('1 bids received').first()
      ).toBeVisible();

      await hostPage.goto(`/host/events/${mainEvent.id}`);
      await expect(
        hostPage.getByTestId('host-event-detail-bids-count')
      ).toContainText('1 bids received');
      await expect(hostPage.getByTestId('host-bids-locked-alert')).toBeVisible();
      await expect(
        hostPage.getByRole('link', { name: 'Edit Details' })
      ).toHaveCount(0);

      // 7) Company edits bid, then withdraws it, and confirms cannot bid again
      await companyPage.goto(`/company/jobs/${mainEvent.id}`);
      await companyPage.getByRole('button', { name: 'Edit Bid' }).click();
      await companyPage.locator('#bid-proposed-amount').fill('675000');
      await companyPage
        .getByRole('button', { name: 'Save Bid Changes' })
        .click();
      await expect(
        companyPage.getByText('Bid updated successfully.')
      ).toBeVisible();
      await expect(companyPage.getByTestId('bid-summary-card')).toContainText(
        '৳ 6,75,000'
      );

      await companyPage.getByRole('button', { name: 'Withdraw Bid' }).click();
      await expect(
        companyPage.getByTestId('withdraw-bid-dialog')
      ).toBeVisible();
      await companyPage
        .getByRole('button', { name: 'Confirm Withdrawal' })
        .click();
      await expect(companyPage.getByText('Bid withdrawn.')).toBeVisible();
      await expect(
        companyPage.getByText(/Withdrawn bids are final/i)
      ).toBeVisible();
      await expect(companyPage.getByTestId('bid-form-card')).toHaveCount(0);

      // 8) Company submits a bid on cancelTargetEvent, then Host cancels event -> bid becomes Expired
      await companyPage.goto(`/company/jobs/${cancelTargetEvent.id}`);
      await companyPage.locator('#pkg-title-0').fill('Full Stage Production');
      await companyPage
        .locator('#bid-cover-letter')
        .fill(
          'Complete event production and management proposal tailored for your Dhaka event timeline and budget.'
        );
      await companyPage.getByRole('button', { name: 'Submit Bid' }).click();
      await expect(companyPage.getByTestId('bid-summary-card')).toBeVisible();

      await hostPage.goto(`/host/events/${cancelTargetEvent.id}`);
      await hostPage.getByRole('button', { name: 'Cancel Event' }).click();
      await hostPage
        .getByLabel('Cancellation Reason')
        .fill('Family schedule moved to next quarter');
      await hostPage
        .getByRole('button', { name: 'Confirm Cancellation' })
        .click();
      await expect(hostPage.getByText('Event cancelled.')).toBeVisible();

      await companyPage.goto('/company/bids?status=expired');
      await expect(companyPage.getByText(cancelTargetTitle)).toBeVisible();
    } finally {
      await hostContext.close();
      await companyContext.close();
    }
  });

  test('unverified company sees KYC verification gate on /company/jobs and /company/jobs/[eventId]', async ({
    browser,
  }, testInfo) => {
    const runId = createTestRunId(`bidunv-${testInfo.project.name}`);
    const todayDhaka = getTodayInDhaka();
    const eventDate = addDaysToDhakaDate(todayDhaka, 60);
    const deadlineIso = dhakaLocalDateTimeToIso(
      addDaysToDhakaDate(todayDhaka, 25),
      '18:00'
    )!;

    const hostProfile = await readProfileByEmailWithAdmin(
      'host.dhaka@plankori.test'
    );
    expect(hostProfile).not.toBeNull();

    const unverifiedCompany = await createThrowawayTestUser({
      email: buildTestEmail('bid.unv', runId),
      role: 'company',
      fullName: 'Unverified Company Rep',
      businessName: `Unverified Agency ${runId}`,
    });
    createdUserIds.push(unverifiedCompany.userId);

    const openEvent = await publishEventForTestHostWithAdmin({
      hostId: hostProfile!.id,
      title: `Unverified Gate Probe ${runId}`,
      eventDate,
      biddingDeadline: deadlineIso,
    });

    const context = await browser.newContext();
    await attachThrowawaySessionCookies(context, unverifiedCompany.email);
    const page = await context.newPage();

    try {
      await page.goto('/company/jobs');
      await expect(
        page.getByTestId('verification-required-card')
      ).toBeVisible();
      await expect(page.getByTestId('company-job-card')).toHaveCount(0);

      await page.goto(`/company/jobs/${openEvent.id}`);
      await expect(
        page.getByTestId('verification-required-card')
      ).toBeVisible();
      await expect(page.getByTestId('bid-form-card')).toHaveCount(0);
    } finally {
      await context.close();
      // Remove probe event so seeded host stays clean
      await setEventBiddingDeadlineWithAdmin(
        openEvent.id,
        new Date(Date.now() - 60_000).toISOString()
      );
    }
  });

  test('verified company_free hitting 3/3 monthly bids sees quota exhausted gate and upgrade dialog on 4th event', async ({
    browser,
  }, testInfo) => {
    const runId = createTestRunId(`bidq-${testInfo.project.name}`);
    const todayDhaka = getTodayInDhaka();
    const deadlineIso = dhakaLocalDateTimeToIso(
      addDaysToDhakaDate(todayDhaka, 25),
      '18:00'
    )!;

    const hostUser = await createThrowawayTestUser({
      email: buildTestEmail('bidq.host', runId),
      role: 'host',
      fullName: 'Quota Probe Host',
    });
    createdUserIds.push(hostUser.userId);

    const companyUser = await createThrowawayVerifiedCompany({
      email: buildTestEmail('bidq.comp', runId),
      fullName: 'Quota Probe Company',
      businessName: `Quota Free Agency ${runId}`,
    });
    createdUserIds.push(companyUser.userId);

    const events = await Promise.all(
      [1, 2, 3, 4].map((idx) =>
        publishEventForTestHostWithAdmin({
          hostId: hostUser.userId,
          title: `Quota Event #${idx} ${runId}`,
          eventDate: addDaysToDhakaDate(todayDhaka, 60 + idx),
          biddingDeadline: deadlineIso,
        })
      )
    );

    const context = await browser.newContext();
    await attachThrowawaySessionCookies(context, companyUser.email);
    const page = await context.newPage();

    try {
      for (let i = 0; i < 3; i += 1) {
        await page.goto(`/company/jobs/${events[i]!.id}`);
        await page.locator('#pkg-title-0').fill(`Package Item ${i + 1}`);
        await page
          .locator('#bid-cover-letter')
          .fill(
            `Comprehensive event planning proposal #${i + 1} with full decor, sound, and hospitality coordination.`
          );
        await page.getByRole('button', { name: 'Submit Bid' }).click();
        await expect(page.getByTestId('bid-summary-card')).toBeVisible();
      }

      // 4th event displays quota exhausted gate & opens CompanyUpgradeDialog
      await page.goto(`/company/jobs/${events[3]!.id}`);
      await expect(
        page.getByTestId('bid-quota-exhausted-alert')
      ).toBeVisible();
      await expect(page.getByTestId('bid-form-card')).toHaveCount(0);

      await page.getByRole('button', { name: 'Compare Plans' }).click();
      await expect(
        page.getByTestId('company-upgrade-dialog')
      ).toBeVisible();
      await expect(
        page.getByTestId('company-upgrade-dialog')
      ).toContainText('Company Basic');
    } finally {
      await context.close();
    }
  });
});
