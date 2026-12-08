import { expect, test, type Page } from '@playwright/test';
import { addDaysToDhakaDate, getTodayInDhaka } from '../../src/lib/utils/date';
import { ensureTestFixtureFiles } from './fixtures/files';
import {
  buildTestEmail,
  createTestRunId,
  createThrowawayTestUser,
  createThrowawayVerifiedVendor,
  deleteThrowawayTestUsers,
  listVendorAvailabilityWithAdmin,
  listVendorServicesWithAdmin,
  seedVendorAvailabilityWithAdmin,
} from './fixtures/test-users';
import { AUTH_STORAGE_PATHS } from './helpers/auth-paths';
import { attachThrowawaySessionCookies } from './helpers/browser-session';
import { selectComboboxOption } from './helpers/select';

async function navigateCalendarToDate(page: Page, dateStr: string) {
  const targetCell = page.locator(
    `[data-testid="cal-day-${dateStr}"][data-in-month="true"]`
  );
  const nextBtn = page.getByRole('button', { name: 'Next month' });

  for (let step = 0; step < 13; step += 1) {
    if ((await targetCell.count()) > 0) {
      await targetCell.scrollIntoViewIfNeeded();
      return targetCell;
    }
    await nextBtn.click();
  }

  throw new Error(`Calendar did not reach in-month cell for ${dateStr}`);
}

test.describe('S6 Vendor Services & Availability Calendar', () => {
  const fixtures = ensureTestFixtureFiles();
  const createdUserIds: string[] = [];

  test.afterAll(async () => {
    await deleteThrowawayTestUsers({ userIds: createdUserIds });
  });

  test('verified vendor_free manages services with WebP cap (4 max, 5th rejected), active cap (3 max, 4th dialog + saved inactive), edit, deactivate, and archive', async ({
    browser,
  }, testInfo) => {
    test.setTimeout(120_000);
    const runId = createTestRunId(`vsvc-${testInfo.project.name}`);

    const vendor = await createThrowawayVerifiedVendor({
      email: buildTestEmail('vsvc.free', runId),
      fullName: `Vendor Free ${runId}`,
      businessName: `E2E Dhaka Catering ${runId}`,
      planCode: 'vendor_free',
      primaryCategorySlug: 'catering',
      division: 'Dhaka',
      district: 'Dhaka',
    });
    createdUserIds.push(vendor.userId);

    const context = await browser.newContext();
    await attachThrowawaySessionCookies(context, vendor.email);
    const page = await context.newPage();

    try {
      await page.goto('/vendor/services');
      await expect(page.getByText('0 / 3 active')).toBeVisible();

      // 1. Create Service 1 with 4 WebP images; 5th is rejected
      await page.getByRole('button', { name: 'Create First Package' }).click();
      await page
        .getByLabel('Package Title')
        .fill(`Old Dhaka Kacchi ${runId}`);
      await selectComboboxOption(
        page,
        'Service Category',
        'Catering & Bawarchi'
      );
      await selectComboboxOption(page, 'Pricing Unit', 'Per Plate');
      await page.getByLabel('Base Price (BDT)').fill('780');
      await page.getByLabel('Min Order Qty').fill('150');
      await page.getByLabel('Max Capacity (optional)').fill('1500');
      await page
        .getByLabel('Package Description')
        .fill(
          'Wood-fired mutton kacchi biryani with saffron, shahi borhani, and uniformed servers.'
        );
      await page
        .getByLabel('Package Inclusions')
        .fill('Mutton Kacchi & Borhani');
      await page.getByRole('button', { name: 'Add Item' }).click();

      // Upload 4 WebP images (vendor_free max_portfolio_images = 4)
      for (let i = 1; i <= 4; i += 1) {
        await page
          .getByLabel('Upload Service Photo (WebP)')
          .setInputFiles(fixtures.portfolioPng);
        await expect(page.getByText(`${i} / 4 images`)).toBeVisible();
      }

      // 5th image input is disabled; even bypassing disabled rejects the 5th image
      const imgInput = page.getByLabel('Upload Service Photo (WebP)');
      await expect(imgInput).toBeDisabled();
      await imgInput.evaluate((el) => el.removeAttribute('disabled'));
      await imgInput.setInputFiles(fixtures.portfolioPng);
      await expect(
        page
          .locator('[role="alert"]:not(#__next-route-announcer__)')
          .filter({ hasText: /Plan limit reached \(4 photos/i })
      ).toBeVisible();
      await expect(page.getByText('4 / 4 images')).toBeVisible();

      await page.getByRole('button', { name: 'Save Service Package' }).click();
      await expect(page.getByText('Service package saved.')).toBeVisible();
      await expect(page.getByText('1 / 3 active')).toBeVisible();

      // Edit Service 1 title & confirm persistence
      await page.getByRole('button', { name: 'Edit' }).first().click();
      await page
        .getByLabel('Package Title')
        .fill(`Royal Kacchi Updated ${runId}`);
      await page.getByRole('button', { name: 'Save Changes' }).click();
      await expect(page.getByText('Service package updated.')).toBeVisible();
      await expect(
        page.getByText(`Royal Kacchi Updated ${runId}`)
      ).toBeVisible();

      // 2. Create Service 2 (active = true) -> 2 of 2 active
      await page.getByRole('button', { name: 'Add Service Package' }).click();
      await page
        .getByLabel('Package Title')
        .fill(`Shahi Biye Stage ${runId}`);
      await selectComboboxOption(
        page,
        'Service Category',
        'Stage & Floral Decoration'
      );
      await selectComboboxOption(page, 'Pricing Unit', 'Per Event');
      await page.getByLabel('Base Price (BDT)').fill('65000');
      await page
        .getByLabel('Package Description')
        .fill(
          'Fresh marigold and rajnigandha stage setup with warm lighting and bridal sofa.'
        );
      await page.getByRole('button', { name: 'Save Service Package' }).click();
      await expect(page.getByText('2 / 3 active')).toBeVisible();

      // 3. Create Service 3 (active = true) -> 3 / 3 active
      await page.getByRole('button', { name: 'Add Service Package' }).click();
      await page
        .getByLabel('Package Title')
        .fill(`Mehendi & Floral Gate ${runId}`);
      await page.getByLabel('Base Price (BDT)').fill('35000');
      await page
        .getByLabel('Package Description')
        .fill(
          'Fresh marigold entrance gate and dedicated mehendi corner seating package.'
        );
      await page.getByRole('button', { name: 'Save Service Package' }).click();
      await expect(page.getByText('3 / 3 active')).toBeVisible();

      // 4. Create Service 4 with publish switch ON -> shows SubscriptionRequiredDialog & stays saved as Inactive
      await page.getByRole('button', { name: 'Add Service Package' }).click();
      await page
        .getByLabel('Package Title')
        .fill(`Holud Palki Addon ${runId}`);
      await page.getByLabel('Base Price (BDT)').fill('25000');
      await page
        .getByLabel('Package Description')
        .fill(
          'Traditional decorated ceremonial palki with marigold garlands and bearers.'
        );
      await page.getByRole('button', { name: 'Save Service Package' }).click();

      await expect(
        page.getByTestId('subscription-required-dialog')
      ).toBeVisible();
      await page
        .getByTestId('subscription-required-dialog')
        .getByRole('button', { name: 'Close' })
        .first()
        .click();

      await expect(
        page.getByText(`Holud Palki Addon ${runId}`)
      ).toBeVisible();
      await expect(page.getByText('3 / 3 active')).toBeVisible();

      const servicesBefore = await listVendorServicesWithAdmin(vendor.vendorId);
      const svc3 = servicesBefore.find((s) =>
        s.title.includes(`Holud Palki Addon ${runId}`)
      );
      const svc2 = servicesBefore.find((s) =>
        s.title.includes(`Shahi Biye Stage ${runId}`)
      );
      expect(svc3?.is_active).toBe(false);
      expect(svc2?.is_active).toBe(true);

      // 5. Deactivate Service 2, then activate Service 4
      await page
        .getByRole('switch', {
          name: `Toggle active status for ${svc2!.title}`,
        })
        .click();
      await expect(page.getByText('Service package paused.')).toBeVisible();
      await expect(page.getByText('2 / 3 active')).toBeVisible();

      await page
        .getByRole('switch', {
          name: `Toggle active status for ${svc3!.title}`,
        })
        .click();
      await expect(page.getByText('Service package activated.')).toBeVisible();
      await expect(page.getByText('3 / 3 active')).toBeVisible();

      // 5. Archive Service 2
      const svc2Card = page.getByTestId(`vendor-service-card-${svc2!.id}`);
      await svc2Card.getByRole('button', { name: 'Archive' }).click();
      await page.getByRole('button', { name: 'Archive Package' }).click();
      await expect(page.getByText('Service package archived.')).toBeVisible();
      await expect(page.getByTestId(`vendor-service-card-${svc2!.id}`)).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test('unverified vendor can create draft service but it never appears publicly', async ({
    browser,
  }, testInfo) => {
    const runId = createTestRunId(`unvv-${testInfo.project.name}`);
    const unvVendor = await createThrowawayTestUser({
      email: buildTestEmail('vsvc.unv', runId),
      role: 'vendor',
      fullName: `Unverified Owner ${runId}`,
      businessName: `Unverified Secret Vendor ${runId}`,
    });
    createdUserIds.push(unvVendor.userId);

    const vendorContext = await browser.newContext();
    await attachThrowawaySessionCookies(vendorContext, unvVendor.email);
    const vendorPage = await vendorContext.newPage();

    const visitorContext = await browser.newContext();
    const visitorPage = await visitorContext.newPage();

    try {
      await vendorPage.goto('/vendor/services');
      await expect(
        vendorPage.getByText(
          /Complete KYC Verification to Unlock Transactions|KYC Verification Submitted/i
        )
      ).toBeVisible();

      await vendorPage.getByRole('button', { name: 'Create First Package' }).click();
      await vendorPage
        .getByLabel('Package Title')
        .fill(`Hidden Draft Service ${runId}`);
      await vendorPage.getByLabel('Base Price (BDT)').fill('18000');
      await vendorPage
        .getByLabel('Package Description')
        .fill(
          'Unverified vendor draft package that must remain hidden from public directory.'
        );
      await vendorPage.getByRole('button', { name: 'Save Service Package' }).click();
      await expect(vendorPage.getByText('Service package saved.')).toBeVisible();

      await visitorPage.goto(
        `/vendors?q=${encodeURIComponent(`Unverified Secret Vendor ${runId}`)}`
      );
      await expect(
        visitorPage.getByText('No matching verified vendors found')
      ).toBeVisible();
    } finally {
      await vendorContext.close();
      await visitorContext.close();
    }
  });

  test('vendor manages availability calendar (range block, tentative note, available, locked booked date, and mobile touch targets)', async ({
    browser,
  }, testInfo) => {
    test.setTimeout(90_000);
    const runId = createTestRunId(`vcal-${testInfo.project.name}`);
    const todayDhaka = getTodayInDhaka();
    const rangeStart = addDaysToDhakaDate(todayDhaka, 5);
    const rangeEnd = addDaysToDhakaDate(todayDhaka, 7);
    const bookedDate = addDaysToDhakaDate(todayDhaka, 40);

    const vendor = await createThrowawayVerifiedVendor({
      email: buildTestEmail('vcal.vend', runId),
      fullName: `Cal Vendor ${runId}`,
      businessName: `Cal Studio ${runId}`,
    });
    createdUserIds.push(vendor.userId);

    await seedVendorAvailabilityWithAdmin({
      vendorId: vendor.vendorId,
      availableDate: bookedDate,
      status: 'booked',
      note: 'Confirmed S8 lock simulation',
    });

    const context = await browser.newContext();
    await attachThrowawaySessionCookies(context, vendor.email);
    const page = await context.newPage();

    try {
      await page.goto('/vendor/availability');
      await expect(page.getByTestId('vendor-calendar-grid')).toBeVisible();

      // Mobile touch target check >= 44px on day cell & weekday button
      const firstCell = await navigateCalendarToDate(page, rangeStart);
      if (testInfo.project.name === 'mobile-chrome') {
        const box = await firstCell.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.height).toBeGreaterThanOrEqual(43.8);
      }

      // Select range mode -> mark Blocked
      await page.getByRole('button', { name: 'Select Range' }).click();
      await firstCell.click();
      const endCell = await navigateCalendarToDate(page, rangeEnd);
      await endCell.click();

      await expect(page.getByText('3 date(s) selected')).toBeVisible();
      await page.getByRole('button', { name: 'Mark Blocked' }).click();
      await expect(
        page.getByText('Availability calendar updated.').first()
      ).toBeVisible();

      await expect(firstCell).toHaveAttribute('data-status', 'blocked');

      // Exit range mode, select middle date, mark Tentative with private note
      const midDate = addDaysToDhakaDate(todayDhaka, 6);
      await page.getByRole('button', { name: 'Select Range' }).click();
      const midCell = await navigateCalendarToDate(page, midDate);
      await midCell.click();
      await page
        .getByLabel('Internal Note (Optional, private to you)')
        .fill(`Private client hold ${runId}`);
      await page.getByRole('button', { name: 'Mark Tentative' }).click();
      await expect(
        page.getByText('Availability calendar updated.').first()
      ).toBeVisible();
      await expect(midCell).toHaveAttribute('data-status', 'tentative');

      // Change middle date back to Available
      await midCell.click();
      await page.getByRole('button', { name: 'Mark Available' }).click();
      await expect(
        page.getByText('Availability calendar updated.').first()
      ).toBeVisible();
      await expect(midCell).toHaveAttribute('data-status', 'available');

      // Verify booked date is locked & cannot be selected
      const bookedCell = await navigateCalendarToDate(page, bookedDate);
      await expect(bookedCell).toHaveAttribute('data-status', 'booked');
      await expect(bookedCell).toBeDisabled();

      const persisted = await listVendorAvailabilityWithAdmin(vendor.vendorId);
      expect(persisted.find((a) => a.available_date === rangeStart)?.status).toBe(
        'blocked'
      );
      expect(persisted.find((a) => a.available_date === midDate)).toBeUndefined();
      expect(persisted.find((a) => a.available_date === bookedDate)?.status).toBe(
        'booked'
      );
    } finally {
      await context.close();
    }
  });

  test('host and company users accessing /vendor/services are redirected to their own dashboards', async ({
    browser,
  }) => {
    const hostCtx = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.host,
    });
    const hostPage = await hostCtx.newPage();

    const compCtx = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.company,
    });
    const compPage = await compCtx.newPage();

    try {
      await hostPage.goto('/vendor/services');
      await expect(hostPage).toHaveURL(/\/host\/dashboard/);

      await compPage.goto('/vendor/services');
      await expect(compPage).toHaveURL(/\/company\/dashboard/);
    } finally {
      await hostCtx.close();
      await compCtx.close();
    }
  });
});
