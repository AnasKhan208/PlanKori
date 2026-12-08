import { expect, test } from '@playwright/test';
import { ensureTestFixtureFiles } from './fixtures/files';
import {
  buildTestEmail,
  cleanupSingleUserMedia,
  createTestRunId,
  createThrowawayVerifiedCompany,
  deleteThrowawayTestUsers,
  readProfileByEmailWithAdmin,
} from './fixtures/test-users';
import {
  AUTH_STORAGE_PATHS,
  SEEDED_ROLE_CREDENTIALS,
} from './helpers/auth-paths';
import { attachThrowawaySessionCookies } from './helpers/browser-session';
import { selectComboboxOption } from './helpers/select';

test.describe('S2 Role Profiles, Slugs & Media Quotas', () => {
  const fixtures = ensureTestFixtureFiles();
  const touchedSeedEmails = new Set<string>();

  test.afterAll(async () => {
    for (const email of touchedSeedEmails) {
      const profile = await readProfileByEmailWithAdmin(email);
      if (profile) {
        await cleanupSingleUserMedia(profile.id);
      }
    }
  });

  test('seeded host edits profile with +880 phone normalization and division/district cascade', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.host,
    });
    const page = await context.newPage();

    try {
      await page.goto('/settings/profile');

      const fullNameInput = page.getByLabel('Full name');
      const phoneInput = page.getByLabel('Bangladesh Mobile Number');

      await fullNameInput.fill('Farhana Rahman E2E');
      await phoneInput.fill('+880 1798-765432');

      // Cascade: changing Division from Dhaka -> Sylhet resets District
      await selectComboboxOption(page, 'Division', 'Sylhet');
      await expect(page.getByLabel('District')).toContainText(
        /Select district/i
      );
      await selectComboboxOption(page, 'District', 'Moulvibazar');

      await page.getByRole('button', { name: 'Save Host Profile' }).click();
      await expect(page.getByText('Host profile saved.')).toBeVisible();

      await page.reload();
      await expect(page.getByLabel('Full name')).toHaveValue(
        'Farhana Rahman E2E'
      );
      await expect(page.getByLabel('Bangladesh Mobile Number')).toHaveValue(
        '01798765432'
      );
      await expect(page.getByLabel('Division')).toContainText('Sylhet');
      await expect(page.getByLabel('District')).toContainText('Moulvibazar');

      // Restore canonical seed values for host.dhaka@plankori.test
      await page.getByLabel('Full name').fill('Farhana Rahman');
      await page.getByLabel('Bangladesh Mobile Number').fill('01711223344');
      await selectComboboxOption(page, /^Division$/, 'Dhaka');
      await selectComboboxOption(page, /^District$/, 'Dhaka');
      await page.getByRole('button', { name: 'Save Host Profile' }).click();
      await expect(page.getByText('Host profile saved.')).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test('host uploads an avatar image and removes it cleanly', async ({
    browser,
  }) => {
    touchedSeedEmails.add(SEEDED_ROLE_CREDENTIALS.host.email);

    const context = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.host,
    });
    const page = await context.newPage();

    try {
      await page.goto('/settings/profile');
      await expect(
        page.getByRole('button', { name: /Upload image|Replace image/ })
      ).toBeVisible();

      await page.getByLabel('Profile Photo').setInputFiles(fixtures.avatarPng);
      await expect(
        page.getByRole('button', { name: 'Replace image' })
      ).toBeVisible();
      await expect(page.getByText(/WebP .+ \(from /i)).toBeVisible();

      await page.getByRole('button', { name: 'Save Host Profile' }).click();
      await expect(page.getByText('Host profile saved.')).toBeVisible();

      await page.reload();
      await expect(
        page.getByRole('button', { name: 'Replace image' })
      ).toBeVisible();

      // Remove uploaded test avatar so storage and seed state stay clean
      await page.getByRole('button', { name: 'Remove', exact: true }).click();
      await page.getByRole('button', { name: 'Save Host Profile' }).click();
      await expect(page.getByText('Host profile saved.')).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test('seeded company edits profile & slug, rejects duplicate slug, and rejects reserved slug', async ({
    browser,
  }, testInfo) => {
    const runId = createTestRunId(testInfo.project.name);
    const tempSlug = `shonar-bangla-${runId}`.slice(0, 50);

    const context = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.company,
    });
    const page = await context.newPage();

    try {
      await page.goto('/company/profile');

      const slugInput = page.getByLabel('Public URL Slug');
      const saveBtn = page.getByRole('button', { name: 'Save Agency Profile' });

      // 1. Reserved slug rejected
      await slugInput.fill('admin');
      await saveBtn.click();
      await expect(
        page.getByText(/reserved by PlanKori/i)
      ).toBeVisible();

      // 2. Duplicate slug rejected (utsab-architects-bd belongs to company.utsab@plankori.test)
      await slugInput.fill('utsab-architects-bd');
      await saveBtn.click();
      await expect(
        page.getByText(/already taken/i).first()
      ).toBeVisible();

      // 3. Valid edit of tagline + slug
      await slugInput.fill(tempSlug);
      await page
        .getByLabel('Short Tagline')
        .fill('Updated Gazipur & Dhaka Biye Specialists');
      await saveBtn.click();
      await expect(page.getByText('Agency profile updated.')).toBeVisible();

      await page.reload();
      await expect(page.getByLabel('Public URL Slug')).toHaveValue(tempSlug);
      await expect(page.getByLabel('Short Tagline')).toHaveValue(
        'Updated Gazipur & Dhaka Biye Specialists'
      );

      // Restore canonical seed slug
      await page.getByLabel('Public URL Slug').fill('shonar-bangla-events');
      await page.getByRole('button', { name: 'Save Agency Profile' }).click();
      await expect(page.getByText('Agency profile updated.')).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test('seeded vendor edits profile with primary category', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.vendor,
    });
    const page = await context.newPage();

    try {
      await page.goto('/vendor/profile');

      await selectComboboxOption(
        page,
        'Primary Service Category',
        'Stage & Floral Decoration'
      );
      await page
        .getByLabel('Short Tagline')
        .fill('Chattogram Royal Stage & Mezbani Specialists');
      await page.getByRole('button', { name: 'Save Vendor Profile' }).click();
      await expect(page.getByText('Vendor profile updated.')).toBeVisible();

      await page.reload();
      await expect(page.getByLabel('Primary Service Category')).toContainText(
        'Stage & Floral Decoration'
      );

      // Restore canonical category
      await selectComboboxOption(
        page,
        'Primary Service Category',
        'Catering & Bawarchi'
      );
      await page.getByRole('button', { name: 'Save Vendor Profile' }).click();
      await expect(page.getByText('Vendor profile updated.')).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test('company_free uploads portfolio images and enforces max_portfolio_images cap (6 max, 7th rejected)', async ({
    browser,
  }, testInfo) => {
    const runId = createTestRunId(`profimg-${testInfo.project.name}`);
    const freeCompany = await createThrowawayVerifiedCompany({
      email: buildTestEmail('prof.freecomp', runId),
      fullName: `Portfolio Cap Comp ${runId}`,
      businessName: `Portfolio Cap Agency ${runId}`,
      planCode: 'company_free',
    });

    const context = await browser.newContext();
    await attachThrowawaySessionCookies(context, freeCompany.email);
    const page = await context.newPage();

    try {
      await page.goto('/company/profile');
      await expect(page.getByText(/\/ 6 images/)).toBeVisible();

      // Clear any leftover portfolio items if present before starting
      while (
        (await page
          .getByRole('button', { name: /Remove portfolio photo/i })
          .count()) > 0
      ) {
        await page
          .getByRole('button', { name: /Remove portfolio photo/i })
          .first()
          .click();
      }

      const portfolioInput = page.getByLabel('Portfolio Gallery');

      for (let i = 1; i <= 6; i += 1) {
        await portfolioInput.setInputFiles(fixtures.portfolioPng);
        await expect(page.getByText(`${i} / 6 images`)).toBeVisible();
      }

      // At 6 images (company_free cap), the add button is disabled with limit text
      const limitButton = page.getByRole('button', {
        name: 'Plan limit reached (6 photos)',
      });
      await expect(limitButton).toBeDisabled();
      await expect(portfolioInput).toBeDisabled();

      // Even if a caller bypasses the disabled attribute on the file input, the 7th image is rejected
      await portfolioInput.evaluate((el) => el.removeAttribute('disabled'));
      await portfolioInput.setInputFiles(fixtures.portfolioPng);
      await expect(
        page
          .locator('[role="alert"]:not(#__next-route-announcer__)')
          .filter({ hasText: 'Plan limit reached (6 photos)' })
      ).toBeVisible();
      await expect(page.getByText('6 / 6 images')).toBeVisible();

      // Fill required location fields and save the 6 valid images
      await selectComboboxOption(page, /^Division$/, 'Dhaka');
      await selectComboboxOption(page, /^District$/, 'Dhaka');
      await page.getByRole('checkbox', { name: 'Dhaka' }).check();
      await page.getByRole('button', { name: 'Save Agency Profile' }).click();
      await expect(page.getByText('Agency profile updated.')).toBeVisible();
    } finally {
      await deleteThrowawayTestUsers({ userIds: [freeCompany.userId] });
      await context.close();
    }
  });
});
