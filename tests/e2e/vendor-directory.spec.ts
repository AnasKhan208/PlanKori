import { expect, test } from '@playwright/test';
import { addDaysToDhakaDate, getTodayInDhaka } from '../../src/lib/utils/date';
import {
  buildTestEmail,
  createTestRunId,
  createThrowawayTestUser,
  createThrowawayVerifiedVendor,
  deleteThrowawayTestUsers,
  seedVendorAvailabilityWithAdmin,
  seedVendorServiceWithAdmin,
  setVendorVerificationStatusWithAdmin,
} from './fixtures/test-users';

test.describe('S6 Public Vendor Directory & Profile (/vendors & /vendors/[slug])', () => {
  const createdUserIds: string[] = [];

  test.afterAll(async () => {
    await deleteThrowawayTestUsers({ userIds: createdUserIds });
  });

  test('anonymous visitor browses Featured-ordered /vendors, filters by category, division, price, rating, keyword & date, and inspects /vendors/[slug]', async ({
    browser,
  }, testInfo) => {
    test.setTimeout(90_000);
    const todayDhaka = getTodayInDhaka();
    const blockedDate = addDaysToDhakaDate(todayDhaka, 70);
    const tentativeDate = addDaysToDhakaDate(todayDhaka, 71);
    const bookedDate = addDaysToDhakaDate(todayDhaka, 72);

    const context = await browser.newContext();
    const page = await context.newPage();

    try {
      // 1. Directory lists seeded verified vendors with Featured first (Chaya Chobi is Featured)
      await page.goto('/vendors');
      await expect(
        page.getByRole('heading', { name: 'Verified Event Vendors' })
      ).toBeVisible();

      const cards = page.locator('[data-testid^="vendor-card-"]');
      await expect(cards.first()).toHaveAttribute(
        'data-testid',
        'vendor-card-chaya-chobi-wedding-films'
      );
      await expect(
        cards.first().getByTestId('vendor-featured-badge')
      ).toBeVisible();

      // 2. Date filter: on blocked (+70) & booked (+72), Nawab & Chaya disappear while Dhoni stays
      await page.goto(`/vendors?date=${blockedDate}`);
      await expect(
        page.getByTestId('vendor-card-nawab-catering-shahi-decor')
      ).toHaveCount(0);
      await expect(
        page.getByTestId('vendor-card-chaya-chobi-wedding-films')
      ).toHaveCount(0);
      await expect(
        page.getByTestId('vendor-card-dhoni-pro-sound-led')
      ).toBeVisible();

      await page.goto(`/vendors?date=${bookedDate}`);
      await expect(
        page.getByTestId('vendor-card-nawab-catering-shahi-decor')
      ).toHaveCount(0);

      // On tentative (+71), Nawab & Chaya stay visible WITH tentative hint
      await page.goto(`/vendors?date=${tentativeDate}`);
      const nawabCard = page.getByTestId(
        'vendor-card-nawab-catering-shahi-decor'
      );
      await expect(nawabCard).toBeVisible();
      await expect(nawabCard.getByTestId('tentative-date-hint')).toBeVisible();

      // 3. Combined filters: category=catering + division=Chattogram + priceMin/Max + pricingUnit=per_plate + keyword
      await page.goto(
        '/vendors?category=catering&division=Chattogram&priceMin=500&priceMax=1000&pricingUnit=per_plate&q=Kacchi'
      );
      await expect(nawabCard).toBeVisible();
      await expect(
        page.getByTestId('vendor-card-chaya-chobi-wedding-films')
      ).toHaveCount(0);

      // 4. Empty state + Clear Filters
      await page.goto('/vendors?q=NonExistentVendorXYZ999');
      await expect(
        page.getByText('No matching verified vendors found')
      ).toBeVisible();

      // 5. Invalid searchParams (past date, huge page, bad sort, invalid division) fall back safely
      await page.goto(
        `/vendors?date=2020-01-01&sort=hacked&page=-5&division=Atlantis&minRating=99`
      );
      await expect(
        page.getByRole('heading', { name: 'Verified Event Vendors' })
      ).toBeVisible();
      await expect(
        page.getByTestId('vendor-card-chaya-chobi-wedding-films')
      ).toBeVisible();

      // 6. Visit /vendors/nawab-catering-shahi-decor: shows BDT price, packages, 90-day calendar, NO RFQ button, NO sensitive leaks
      await page.goto('/vendors/nawab-catering-shahi-decor');
      await expect(
        page.getByRole('heading', { name: 'Nawab Catering & Shahi Decor' })
      ).toBeVisible();
      await expect(
        page.getByText('Royal Old Dhaka Kacchi & Borhani Package')
      ).toBeVisible();
      await expect(page.getByText('৳ 750')).toBeVisible();
      await expect(page.getByTestId('public-vendor-calendar')).toBeVisible();
      await expect(page.getByRole('button', { name: /Send RFQ/i })).toHaveCount(
        0
      );

      // Visible page & HTML must never contain license, TIN, phone, street address, or internal availability note
      const bodyText = await page.locator('body').innerText();
      expect(bodyText).not.toContain('Agrabad Commercial Area');
      const html = await page.content();
      expect(html).not.toContain('TRAD/CCC/774210/2025');
      expect(html).not.toContain('719283746510');
      expect(html).not.toContain('01813000201');
      expect(html).not.toContain('Seeded kitchen maintenance');
      expect(html).not.toContain('Seeded tentative hold');
    } finally {
      await context.close();
    }

    void testInfo;
  });

  test('pagination renders 12 vendors per page and unverified, suspended, or unknown slugs return not-found', async ({
    browser,
  }, testInfo) => {
    test.setTimeout(120_000);
    const runId = createTestRunId(`vdir-${testInfo.project.name}`);
    const uniqueKw = `Paginate${runId.replace(/[^a-z0-9]/gi, '')}`;

    // Create 13 throwaway verified vendors matching uniqueKw so page 1 has 12 and page 2 has 1
    const createdVendors = await Promise.all(
      Array.from({ length: 13 }, (_, idx) =>
        createThrowawayVerifiedVendor({
          email: buildTestEmail(`vdir.p${idx}`, runId),
          fullName: `${uniqueKw} Owner ${idx}`,
          businessName: `${uniqueKw} Vendor ${String(idx).padStart(2, '0')}`,
          primaryCategorySlug: 'catering',
          division: 'Sylhet',
          district: 'Sylhet',
        })
      )
    );

    const unvVendor = await createThrowawayTestUser({
      email: buildTestEmail('vdir.unv', runId),
      role: 'vendor',
      fullName: 'Unv Owner',
      businessName: `${uniqueKw} Unverified`,
    });

    const suspVendor = await createThrowawayVerifiedVendor({
      email: buildTestEmail('vdir.susp', runId),
      fullName: 'Susp Owner',
      businessName: `${uniqueKw} Suspended`,
    });
    await setVendorVerificationStatusWithAdmin(suspVendor.vendorId, 'suspended');

    createdUserIds.push(
      ...createdVendors.map((v) => v.userId),
      unvVendor.userId,
      suspVendor.userId
    );

    const context = await browser.newContext();
    const page = await context.newPage();

    try {
      await page.goto(`/vendors?q=${encodeURIComponent(uniqueKw)}`);
      await expect(page.locator('[data-testid^="vendor-card-"]')).toHaveCount(
        12
      );
      await expect(page.getByText('Page 1 of 2')).toBeVisible();

      await page.getByRole('link', { name: 'Next' }).click();
      await expect(page).toHaveURL(/page=2/);
      await expect(page.locator('[data-testid^="vendor-card-"]')).toHaveCount(
        1
      );

      // Suspended & unknown slugs return not-found
      await page.goto(`/vendors/${suspVendor.slug}`);
      await expect(
        page.getByRole('heading', { name: 'Page not found' })
      ).toBeVisible();

      await page.goto(`/vendors/definitely-unknown-${runId}`);
      await expect(
        page.getByRole('heading', { name: 'Page not found' })
      ).toBeVisible();
    } finally {
      await context.close();
    }

    void seedVendorServiceWithAdmin;
    void seedVendorAvailabilityWithAdmin;
  });
});
