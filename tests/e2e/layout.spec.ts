import { expect, test, type Locator, type Page } from '@playwright/test';
import type { UserRole } from '../../src/lib/supabase/database.types';
import { AUTH_STORAGE_PATHS } from './helpers/auth-paths';

interface LayoutRouteCheck {
  name: string;
  path: string;
  role: UserRole | null;
  getPrimaryControl: (page: Page) => Locator | Promise<Locator>;
}

const LAYOUT_ROUTES: readonly LayoutRouteCheck[] = [
  {
    name: 'Public landing /',
    path: '/',
    role: null,
    getPrimaryControl: (page) =>
      page.getByRole('link', { name: 'Start Free on PlanKori' }).first(),
  },
  {
    name: 'Public /login',
    path: '/login',
    role: null,
    getPrimaryControl: (page) => page.getByRole('button', { name: 'Log in' }),
  },
  {
    name: 'Public /register',
    path: '/register',
    role: null,
    getPrimaryControl: (page) =>
      page.getByRole('button', { name: 'Create account' }),
  },
  {
    name: 'Public /companies',
    path: '/companies',
    role: null,
    getPrimaryControl: (page) => page.getByRole('button', { name: 'Search' }),
  },
  {
    name: 'Host /host/dashboard',
    path: '/host/dashboard',
    role: 'host',
    getPrimaryControl: (page) =>
      page.getByRole('link', { name: 'Open Profile & Language Settings' }),
  },
  {
    name: 'Host /settings/profile',
    path: '/settings/profile',
    role: 'host',
    getPrimaryControl: (page) =>
      page.getByRole('button', { name: 'Save Host Profile' }),
  },
  {
    name: 'Company /company/dashboard',
    path: '/company/dashboard',
    role: 'company',
    getPrimaryControl: (page) =>
      page.locator('main').getByRole('link', { name: 'Agency Profile' }),
  },
  {
    name: 'Company /company/profile',
    path: '/company/profile',
    role: 'company',
    getPrimaryControl: (page) =>
      page.getByRole('button', { name: 'Save Agency Profile' }),
  },
  {
    name: 'Vendor /vendor/dashboard',
    path: '/vendor/dashboard',
    role: 'vendor',
    getPrimaryControl: (page) =>
      page.locator('main').getByRole('link', { name: 'Vendor Profile' }),
  },
  {
    name: 'Vendor /vendor/profile',
    path: '/vendor/profile',
    role: 'vendor',
    getPrimaryControl: (page) =>
      page.getByRole('button', { name: 'Save Vendor Profile' }),
  },
  {
    name: 'Admin /admin/dashboard',
    path: '/admin/dashboard',
    role: 'admin',
    getPrimaryControl: (page) =>
      page.locator('main').getByRole('link', { name: 'KYC Queue' }),
  },
  {
    name: 'Admin /admin/verifications',
    path: '/admin/verifications',
    role: 'admin',
    getPrimaryControl: async (page) => {
      const approveBtn = page.getByRole('button', {
        name: 'Approve & Verify',
      });
      if ((await approveBtn.count()) > 0) {
        return approveBtn;
      }
      return page.getByRole('link', { name: 'KYC Queue' });
    },
  },
  {
    name: 'Admin /settings/profile',
    path: '/settings/profile',
    role: 'admin',
    getPrimaryControl: (page) =>
      page.locator('main').getByRole('link', { name: 'Open KYC Queue' }),
  },
];

test.describe('Responsive Layout & Mobile Touch Target Checks', () => {
  for (const routeCheck of LAYOUT_ROUTES) {
    test(`${routeCheck.name} has zero horizontal overflow and >= 44px mobile primary button`, async ({
      browser,
    }, testInfo) => {
      const context = await browser.newContext(
        routeCheck.role
          ? { storageState: AUTH_STORAGE_PATHS[routeCheck.role] }
          : undefined
      );
      const page = await context.newPage();

      try {
        await page.goto(routeCheck.path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

        const dimensions = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }));

        expect(dimensions.scrollWidth).toBeLessThanOrEqual(
          dimensions.clientWidth
        );

        const primaryControl = await routeCheck.getPrimaryControl(page);
        await primaryControl.scrollIntoViewIfNeeded();
        await expect(primaryControl).toBeVisible();

        if (testInfo.project.name === 'mobile-chrome') {
          const box = await primaryControl.boundingBox();
          expect(box).not.toBeNull();
          // Allow 0.2px subpixel DPR rounding on Pixel 5 (deviceScaleFactor 2.625)
          expect(box!.height).toBeGreaterThanOrEqual(43.8);
        }
      } finally {
        await context.close();
      }
    });
  }
});
