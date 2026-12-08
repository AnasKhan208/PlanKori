import { expect, test } from '@playwright/test';

test.describe('Public /pricing Page (EN & BN, Monthly/Annual Toggle, Live Commission)', () => {
  test('renders 6-plan structure, 10x annual toggle, live commission examples, and BN locale numerals anonymously', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    try {
      await page.goto('/pricing');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

      const bodyText = await page.locator('main').innerText();
      // Zero legacy tier copy
      expect(bodyText).not.toMatch(/Basic|Premium/);

      // Monthly prices: 100, 3,000, 2,500
      await expect(page.getByText('৳ 100').first()).toBeVisible();
      await expect(page.getByText('৳ 3,000').first()).toBeVisible();
      await expect(page.getByText('৳ 2,500').first()).toBeVisible();

      // Commission explainer with default 3.00%
      const commCard = page.getByTestId('commission-explainer-card');
      await expect(commCard).toBeVisible();
      await expect(commCard).toContainText('3.00%');

      // Toggle Annual -> 10x prices (2 months free): 1,000, 30,000, 25,000
      await page.getByTestId('pricing-toggle-annual').click();
      await expect(page.getByText('৳ 1,000').first()).toBeVisible();
      await expect(page.getByText('৳ 30,000').first()).toBeVisible();
      await expect(page.getByText('৳ 25,000').first()).toBeVisible();

      // Switch to Bangla (NEXT_LOCALE = 'bn') and reload -> Bengali numerals
      await context.addCookies([
        {
          name: 'NEXT_LOCALE',
          value: 'bn',
          domain: '127.0.0.1',
          path: '/',
        },
        {
          name: 'NEXT_LOCALE',
          value: 'bn',
          domain: 'localhost',
          path: '/',
        },
      ]);
      await page.reload();
      await expect(page.getByText('৳ ১০০').first()).toBeVisible();
      await expect(page.getByText('৳ ৩,০০০').first()).toBeVisible();
      await expect(page.getByText('৳ ২,৫০০').first()).toBeVisible();
    } finally {
      await context.close();
    }
  });
});
