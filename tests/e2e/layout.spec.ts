import { expect, test, type Locator, type Page } from '@playwright/test';
import type { UserRole } from '../../src/lib/supabase/database.types';
import {
  buildTestEmail,
  createTestRunId,
  createThrowawayPendingBookingSetup,
  createThrowawayVerifiedCompany,
  deleteThrowawayTestUsers,
  fundMilestoneViaMockCompleteWithAdmin,
  listBookingsForCompanyWithAdmin,
  listBookingsForVendorWithAdmin,
  listConversationsForUserWithAdmin,
  listEventsForHostWithAdmin,
  listRfqsForCompanyWithAdmin,
  listRfqsForVendorWithAdmin,
  readCompanyByOwnerWithAdmin,
  readMilestonesForEventWithAdmin,
  readPaymentsForMilestoneWithAdmin,
  readProfileByEmailWithAdmin,
  readVendorByOwnerWithAdmin,
} from './fixtures/test-users';
import { AUTH_STORAGE_PATHS } from './helpers/auth-paths';
import { attachThrowawaySessionCookies } from './helpers/browser-session';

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
    name: 'Public /pricing',
    path: '/pricing',
    role: null,
    getPrimaryControl: (page) =>
      page.getByTestId('pricing-toggle-annual'),
  },
  {
    name: 'Public /vendors',
    path: '/vendors',
    role: null,
    getPrimaryControl: (page) =>
      page.getByRole('button', { name: 'Apply Filters' }),
  },
  {
    name: 'Public /vendors/[slug]',
    path: '/vendors/chaya-chobi-wedding-films',
    role: null,
    getPrimaryControl: (page) =>
      page.getByRole('link', { name: 'Back to Vendor Directory' }),
  },
  {
    name: 'Host /host/dashboard',
    path: '/host/dashboard',
    role: 'host',
    getPrimaryControl: (page) =>
      page.locator('main').getByRole('link', { name: 'Post New Event' }).first(),
  },
  {
    name: 'Host /host/events',
    path: '/host/events',
    role: 'host',
    getPrimaryControl: (page) =>
      page.locator('main').getByRole('link', { name: 'Post New Event' }).first(),
  },
  {
    name: 'Host /host/events/new',
    path: '/host/events/new',
    role: 'host',
    getPrimaryControl: (page) =>
      page.getByRole('button', { name: 'Save & Continue' }),
  },
  {
    name: 'Host /host/payments',
    path: '/host/payments',
    role: 'host',
    getPrimaryControl: (page) => page.getByTestId('ledger-totals-cards'),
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
      page.locator('main').getByRole('link', { name: 'Browse Open Jobs' }),
  },
  {
    name: 'Company /company/jobs',
    path: '/company/jobs',
    role: 'company',
    getPrimaryControl: (page) =>
      page.getByRole('button', { name: 'Apply Filters' }),
  },
  {
    name: 'Company /company/jobs?tab=invited',
    path: '/company/jobs?tab=invited',
    role: 'company',
    getPrimaryControl: (page) =>
      page.getByRole('button', { name: 'Apply Filters' }),
  },
  {
    name: 'Company /company/bids',
    path: '/company/bids',
    role: 'company',
    getPrimaryControl: (page) =>
      page.locator('main').getByRole('link', { name: 'Browse Open Jobs' }),
  },
  {
    name: 'Company /company/events',
    path: '/company/events',
    role: 'company',
    getPrimaryControl: (page) =>
      page.locator('main').getByRole('link', { name: 'All Company RFQs' }),
  },
  {
    name: 'Company /company/rfqs',
    path: '/company/rfqs',
    role: 'company',
    getPrimaryControl: (page) =>
      page.locator('main').getByRole('link', { name: 'Awarded Events' }).first(),
  },
  {
    name: 'Company /company/bookings',
    path: '/company/bookings',
    role: 'company',
    getPrimaryControl: (page) =>
      page.locator('main').getByRole('link', { name: 'Awarded Events' }).first(),
  },
  {
    name: 'Company /company/payments',
    path: '/company/payments',
    role: 'company',
    getPrimaryControl: (page) => page.getByTestId('ledger-totals-cards'),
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
      page.locator('main').getByRole('link', { name: 'Manage Services' }),
  },
  {
    name: 'Vendor /vendor/rfqs',
    path: '/vendor/rfqs',
    role: 'vendor',
    getPrimaryControl: (page) =>
      page
        .locator('main')
        .getByRole('link', { name: 'Manage Services' })
        .first(),
  },
  {
    name: 'Vendor /vendor/services',
    path: '/vendor/services',
    role: 'vendor',
    getPrimaryControl: (page) =>
      page.locator('main').getByRole('button', { name: 'Add Service Package' }),
  },
  {
    name: 'Vendor /vendor/availability',
    path: '/vendor/availability',
    role: 'vendor',
    getPrimaryControl: (page) =>
      page.locator('main').getByRole('button', { name: 'Select Range' }),
  },
  {
    name: 'Vendor /vendor/bookings',
    path: '/vendor/bookings',
    role: 'vendor',
    getPrimaryControl: (page) =>
      page.locator('main').getByRole('link', { name: 'RFQ Inbox' }).first(),
  },
  {
    name: 'Vendor /vendor/payments',
    path: '/vendor/payments',
    role: 'vendor',
    getPrimaryControl: (page) => page.getByTestId('ledger-totals-cards'),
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
    name: 'Admin /admin/subscriptions',
    path: '/admin/subscriptions',
    role: 'admin',
    getPrimaryControl: (page) =>
      page.getByTestId('admin-commission-company-save-btn'),
  },
  {
    name: 'Company /settings/subscription',
    path: '/settings/subscription',
    role: 'company',
    getPrimaryControl: (page) =>
      page.getByTestId('open-cancel-subscription-dialog-btn'),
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

  test('Host /host/events/[id] has zero horizontal overflow and >= 44px mobile primary button', async ({
    browser,
  }, testInfo) => {
    const hostProfile = await readProfileByEmailWithAdmin(
      'host.dhaka@plankori.test'
    );
    expect(hostProfile).not.toBeNull();
    const hostEvents = await listEventsForHostWithAdmin(hostProfile!.id);
    expect(hostEvents.length).toBeGreaterThan(0);
    const targetEvent =
      hostEvents.find((e) => e.status === 'published') ?? hostEvents[0]!;

    const context = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.host,
    });
    const page = await context.newPage();

    try {
      await page.goto(`/host/events/${targetEvent.id}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

      const dimensions = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(dimensions.scrollWidth).toBeLessThanOrEqual(
        dimensions.clientWidth
      );

      const primaryControl = page
        .locator('main')
        .getByRole('button', { name: 'Close Bidding' })
        .or(
          page
            .locator('main')
            .getByRole('link', { name: /Edit Details|Edit Draft/i })
        )
        .first();
      await primaryControl.scrollIntoViewIfNeeded();
      await expect(primaryControl).toBeVisible();

      if (testInfo.project.name === 'mobile-chrome') {
        const box = await primaryControl.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.height).toBeGreaterThanOrEqual(43.8);
      }
    } finally {
      await context.close();
    }
  });

  test('Company /company/jobs/[eventId] has zero horizontal overflow and >= 44px mobile primary button', async ({
    browser,
  }, testInfo) => {
    const hostProfile = await readProfileByEmailWithAdmin(
      'host.dhaka@plankori.test'
    );
    expect(hostProfile).not.toBeNull();
    const hostEvents = await listEventsForHostWithAdmin(hostProfile!.id);
    const nowMs = Date.now();
    const targetEvent =
      hostEvents.find(
        (e) =>
          e.title.startsWith('Biye & Reception') &&
          e.status === 'published' &&
          !e.is_invite_only &&
          Date.parse(e.bidding_deadline) > nowMs
      ) ??
      hostEvents.find(
        (e) =>
          e.status === 'published' &&
          !e.is_invite_only &&
          Date.parse(e.bidding_deadline) > nowMs
      );
    expect(targetEvent).toBeDefined();

    const context = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.company,
    });
    const page = await context.newPage();

    try {
      await page.goto(`/company/jobs/${targetEvent!.id}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

      const dimensions = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(dimensions.scrollWidth).toBeLessThanOrEqual(
        dimensions.clientWidth
      );

      const primaryControl = page
        .locator('main')
        .getByRole('button', { name: /Edit Bid|Submit Bid|Compare Plans/i })
        .or(
          page
            .locator('main')
            .getByRole('link', { name: 'Back to Job Board' })
        )
        .first();
      await primaryControl.scrollIntoViewIfNeeded();
      await expect(primaryControl).toBeVisible();

      if (testInfo.project.name === 'mobile-chrome') {
        const box = await primaryControl.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.height).toBeGreaterThanOrEqual(43.8);
      }
    } finally {
      await context.close();
    }
  });

  test('Host /host/events/[id]/bids and awarded /host/events/[id] have zero horizontal overflow and >= 44px mobile controls', async ({
    browser,
  }, testInfo) => {
    const hostProfile = await readProfileByEmailWithAdmin(
      'host.dhaka@plankori.test'
    );
    expect(hostProfile).not.toBeNull();
    const hostEvents = await listEventsForHostWithAdmin(hostProfile!.id);
    const nowMs = Date.now();
    const openEvent =
      hostEvents.find(
        (e) =>
          e.title.startsWith('Biye & Reception') &&
          e.status === 'published' &&
          Date.parse(e.bidding_deadline) > nowMs
      ) ??
      hostEvents.find(
        (e) => e.status === 'published' && Date.parse(e.bidding_deadline) > nowMs
      );
    const awardedEvent = hostEvents.find((e) => e.status === 'awarded');
    expect(openEvent).toBeDefined();
    expect(awardedEvent).toBeDefined();

    const context = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.host,
    });
    const page = await context.newPage();

    try {
      await page.goto(`/host/events/${openEvent!.id}/bids`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

      const bidsDim = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(bidsDim.scrollWidth).toBeLessThanOrEqual(bidsDim.clientWidth);

      const compareBtn = page.getByTestId('compare-selected-btn');
      await compareBtn.scrollIntoViewIfNeeded();
      await expect(compareBtn).toBeVisible();
      if (testInfo.project.name === 'mobile-chrome') {
        const box = await compareBtn.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.height).toBeGreaterThanOrEqual(43.8);
      }

      // Seeded Event 2 (awarded) milestone schedule layout check
      await page.goto(`/host/events/${awardedEvent!.id}`);
      await expect(page.getByTestId('milestone-schedule-host')).toBeVisible();
      const awardDim = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(awardDim.scrollWidth).toBeLessThanOrEqual(awardDim.clientWidth);
    } finally {
      await context.close();
    }
  });

  test('S7 dynamic routes (/company/events/[id], /company/rfqs/[id], /vendor/rfqs/[id]) have zero horizontal overflow and >= 44px mobile controls', async ({
    browser,
  }, testInfo) => {
    const [utsabProfile, nawabProfile] = await Promise.all([
      readProfileByEmailWithAdmin('company.utsab@plankori.test'),
      readProfileByEmailWithAdmin('vendor.nawab@plankori.test'),
    ]);
    expect(utsabProfile).not.toBeNull();
    expect(nawabProfile).not.toBeNull();

    const [utsabComp, nawabVendor] = await Promise.all([
      readCompanyByOwnerWithAdmin(utsabProfile!.id),
      readVendorByOwnerWithAdmin(nawabProfile!.id),
    ]);
    expect(utsabComp).not.toBeNull();
    expect(nawabVendor).not.toBeNull();

    const [compRfqs, vendRfqs] = await Promise.all([
      listRfqsForCompanyWithAdmin(utsabComp!.id),
      listRfqsForVendorWithAdmin(nawabVendor!.id),
    ]);
    expect(compRfqs.length).toBeGreaterThan(0);
    expect(vendRfqs.length).toBeGreaterThan(0);

    const targetCompRfq =
      compRfqs.find((r) => r.status === 'negotiating') ?? compRfqs[0]!;
    const targetVendorRfq = vendRfqs[0]!;

    const compContext = await browser.newContext();
    await attachThrowawaySessionCookies(compContext, 'company.utsab@plankori.test');
    const compPage = await compContext.newPage();

    try {
      await compPage.goto(`/company/events/${targetCompRfq.event_id}`);
      await expect(compPage.getByRole('heading', { level: 1 })).toBeVisible();
      const evtDim = await compPage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(evtDim.scrollWidth).toBeLessThanOrEqual(evtDim.clientWidth);

      const evtBtn = compPage.getByTestId('tab-sourcing');
      await evtBtn.scrollIntoViewIfNeeded();
      if (testInfo.project.name === 'mobile-chrome') {
        const box = await evtBtn.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.height).toBeGreaterThanOrEqual(43.8);
      }

      await compPage.goto(`/company/rfqs/${targetCompRfq.id}`);
      await expect(compPage.getByRole('heading', { level: 1 })).toBeVisible();
      const compRfqDim = await compPage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(compRfqDim.scrollWidth).toBeLessThanOrEqual(compRfqDim.clientWidth);

      const compBack = compPage
        .locator('main')
        .getByRole('link', { name: 'Back to Company RFQs' });
      await compBack.scrollIntoViewIfNeeded();
      if (testInfo.project.name === 'mobile-chrome') {
        const box = await compBack.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.height).toBeGreaterThanOrEqual(43.8);
      }
    } finally {
      await compContext.close();
    }

    const vendContext = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.vendor,
    });
    const vendPage = await vendContext.newPage();

    try {
      await vendPage.goto(`/vendor/rfqs/${targetVendorRfq.id}`);
      await expect(vendPage.getByRole('heading', { level: 1 })).toBeVisible();
      const vendRfqDim = await vendPage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(vendRfqDim.scrollWidth).toBeLessThanOrEqual(vendRfqDim.clientWidth);

      const vendBack = vendPage
        .locator('main')
        .getByRole('link', { name: 'Back to RFQ Inbox' });
      await vendBack.scrollIntoViewIfNeeded();
      if (testInfo.project.name === 'mobile-chrome') {
        const box = await vendBack.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.height).toBeGreaterThanOrEqual(43.8);
      }
    } finally {
      await vendContext.close();
    }
  });

  test('S8 dynamic routes (/company/bookings/[id], /vendor/bookings/[id], /company/events/[id]?tab=checklist|bookings, /host/events/[id] progress) have zero overflow and >= 44px mobile controls', async ({
    browser,
  }, testInfo) => {
    const [hostDhaka, utsabProfile, nawabProfile] = await Promise.all([
      readProfileByEmailWithAdmin('host.dhaka@plankori.test'),
      readProfileByEmailWithAdmin('company.utsab@plankori.test'),
      readProfileByEmailWithAdmin('vendor.nawab@plankori.test'),
    ]);
    expect(hostDhaka).not.toBeNull();
    expect(utsabProfile).not.toBeNull();
    expect(nawabProfile).not.toBeNull();

    const [utsabComp, nawabVendor, hostEvents] = await Promise.all([
      readCompanyByOwnerWithAdmin(utsabProfile!.id),
      readVendorByOwnerWithAdmin(nawabProfile!.id),
      listEventsForHostWithAdmin(hostDhaka!.id),
    ]);
    expect(utsabComp).not.toBeNull();
    expect(nawabVendor).not.toBeNull();

    const [compBookings, vendBookings] = await Promise.all([
      listBookingsForCompanyWithAdmin(utsabComp!.id),
      listBookingsForVendorWithAdmin(nawabVendor!.id),
    ]);
    expect(compBookings.length).toBeGreaterThan(0);
    expect(vendBookings.length).toBeGreaterThan(0);

    const targetCompBkg = compBookings[0]!;
    const targetVendBkg = vendBookings[0]!;
    const awardedHostEvent = hostEvents.find(
      (e) =>
        e.status === 'awarded' ||
        e.status === 'in_progress' ||
        e.status === 'completed'
    );
    expect(awardedHostEvent).toBeDefined();

    const assertNoOverflowAndTapHeight = async (
      page: Page,
      control: Locator
    ) => {
      const dim = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(dim.scrollWidth).toBeLessThanOrEqual(dim.clientWidth);
      await control.scrollIntoViewIfNeeded();
      await expect(control).toBeVisible();
      if (testInfo.project.name === 'mobile-chrome') {
        const box = await control.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.height).toBeGreaterThanOrEqual(43.8);
      }
    };

    const compContext = await browser.newContext();
    await attachThrowawaySessionCookies(compContext, 'company.utsab@plankori.test');
    const compPage = await compContext.newPage();

    try {
      await compPage.goto(`/company/bookings/${targetCompBkg.id}`);
      await expect(compPage.getByRole('heading', { level: 1 })).toBeVisible();
      await assertNoOverflowAndTapHeight(
        compPage,
        compPage.locator('main').getByRole('link', { name: 'Back to Bookings' })
      );

      await compPage.goto(`/company/events/${targetCompBkg.event_id}?tab=checklist`);
      await expect(compPage.getByTestId('checklist-builder')).toBeVisible();
      await assertNoOverflowAndTapHeight(
        compPage,
        compPage.getByTestId('tab-checklist')
      );

      await compPage.goto(`/company/events/${targetCompBkg.event_id}?tab=bookings`);
      await expect(
        compPage.getByTestId('event-bookings-tab-panel')
      ).toBeVisible();
      await assertNoOverflowAndTapHeight(
        compPage,
        compPage.getByTestId('tab-bookings')
      );
    } finally {
      await compContext.close();
    }

    const vendContext = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.vendor,
    });
    const vendPage = await vendContext.newPage();
    try {
      await vendPage.goto(`/vendor/bookings/${targetVendBkg.id}`);
      await expect(vendPage.getByRole('heading', { level: 1 })).toBeVisible();
      await assertNoOverflowAndTapHeight(
        vendPage,
        vendPage.locator('main').getByRole('link', { name: 'Back to Bookings' })
      );
    } finally {
      await vendContext.close();
    }

    const hostContext = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.host,
    });
    const hostPage = await hostContext.newPage();
    try {
      await hostPage.goto(`/host/events/${awardedHostEvent!.id}`);
      await expect(hostPage.getByTestId('host-progress-section')).toBeVisible();
      await assertNoOverflowAndTapHeight(
        hostPage,
        hostPage.locator('main').getByRole('link', { name: 'Back to My Events' })
      );
    } finally {
      await hostContext.close();
    }
  });

  test('S9 /messages, /messages/[id], /notifications and NotificationBell dropdown fit cleanly with >=44px mobile tap targets', async ({
    browser,
  }, testInfo) => {
    const utsabProfile = await readProfileByEmailWithAdmin(
      'company.utsab@plankori.test'
    );
    expect(utsabProfile).not.toBeNull();
    const convos = await listConversationsForUserWithAdmin(utsabProfile!.id);
    expect(convos.length).toBeGreaterThan(0);
    const activeConvo = convos.find((c) => !c.is_locked) ?? convos[0]!;

    const ctx = await browser.newContext();
    await attachThrowawaySessionCookies(ctx, 'company.utsab@plankori.test');
    const page = await ctx.newPage();

    try {
      // /messages inbox
      await page.goto('/messages');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      let dim = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(dim.scrollWidth).toBeLessThanOrEqual(dim.clientWidth);

      // Header NotificationBell dropdown fit
      const bellTrigger = page.getByTestId('notification-bell-trigger');
      await expect(bellTrigger).toBeVisible();
      if (testInfo.project.name === 'mobile-chrome') {
        const bellBox = await bellTrigger.boundingBox();
        expect(bellBox).not.toBeNull();
        expect(bellBox!.height).toBeGreaterThanOrEqual(43.8);
      }
      await bellTrigger.click();
      const dropdown = page.getByTestId('notification-bell-dropdown');
      await expect(dropdown).toBeVisible();
      const dropdownBox = await dropdown.boundingBox();
      expect(dropdownBox).not.toBeNull();
      expect(dropdownBox!.x).toBeGreaterThanOrEqual(0);
      expect(dropdownBox!.x + dropdownBox!.width).toBeLessThanOrEqual(
        dim.clientWidth + 1
      );
      await page.keyboard.press('Escape');

      // /messages/[conversationId]
      await page.goto(`/messages/${activeConvo.id}`);
      await expect(page.getByTestId('message-thread-view')).toBeVisible();
      dim = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(dim.scrollWidth).toBeLessThanOrEqual(dim.clientWidth);
      if (!activeConvo.is_locked && testInfo.project.name === 'mobile-chrome') {
        const sendBtnBox = await page.getByTestId('chat-send-btn').boundingBox();
        expect(sendBtnBox).not.toBeNull();
        expect(sendBtnBox!.height).toBeGreaterThanOrEqual(43.8);
      }

      // /notifications
      await page.goto('/notifications');
      await expect(page.getByTestId('notifications-page')).toBeVisible();
      dim = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(dim.scrollWidth).toBeLessThanOrEqual(dim.clientWidth);
      if (testInfo.project.name === 'mobile-chrome') {
        const allTabBox = await page
          .getByTestId('notifications-tab-all')
          .boundingBox();
        expect(allTabBox).not.toBeNull();
        expect(allTabBox!.height).toBeGreaterThanOrEqual(43.8);
      }
    } finally {
      await ctx.close();
    }
  });

  test('S10 paywall card on /company/jobs fits mobile/desktop without overflow and meets 44px tap targets', async ({
    browser,
  }, testInfo) => {
    const runId = createTestRunId(`s10lay-${testInfo.project.name}`);
    const freeCo = await createThrowawayVerifiedCompany({
      email: buildTestEmail('s10lay.co', runId),
      fullName: `S10 Layout Co ${runId}`,
      businessName: `S10 Layout Co ${runId}`,
      planCode: 'company_free',
    });

    const ctx = await browser.newContext();
    await attachThrowawaySessionCookies(ctx, freeCo.email);
    const page = await ctx.newPage();

    try {
      await page.goto('/company/jobs');
      const card = page.getByTestId('subscription-required-card');
      await expect(card).toBeVisible();

      const dim = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(dim.scrollWidth).toBeLessThanOrEqual(dim.clientWidth);

      const manageLink = card.getByRole('link').first();
      await manageLink.scrollIntoViewIfNeeded();
      if (testInfo.project.name === 'mobile-chrome') {
        const box = await manageLink.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.height).toBeGreaterThanOrEqual(43.8);
      }
    } finally {
      await deleteThrowawayTestUsers({ userIds: [freeCo.userId] });
      await ctx.close();
    }
  });

  test('S11a milestone funding UI, Track 2 booking pay button, and subscription checkout fit mobile/desktop with >=44px tap targets', async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const runId = createTestRunId(`s11lay-${testInfo.project.name}`);
    const futureDate = new Date(Date.now() + 28 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const setup = await createThrowawayPendingBookingSetup({
      runId,
      eventDate: futureDate,
    });

    const hostCtx = await browser.newContext();
    const compCtx = await browser.newContext();
    await attachThrowawaySessionCookies(hostCtx, setup.host.email);
    await attachThrowawaySessionCookies(compCtx, setup.company.email);
    const hostPage = await hostCtx.newPage();
    const compPage = await compCtx.newPage();

    try {
      // 1. Host event Escrow card
      await hostPage.goto(`/host/events/${setup.event.id}`);
      await expect(
        hostPage.getByTestId('host-escrow-protection-banner')
      ).toBeVisible();
      const payHostBtn = hostPage.getByTestId('pay-milestone-btn-1');
      await expect(payHostBtn).toBeVisible();

      let dim = await hostPage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(dim.scrollWidth).toBeLessThanOrEqual(dim.clientWidth);

      if (testInfo.project.name === 'mobile-chrome') {
        const box = await payHostBtn.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.height).toBeGreaterThanOrEqual(43.8);
      }

      // 2. Host /settings/subscription checkout panel
      await hostPage.goto('/settings/subscription');
      await expect(
        hostPage.getByTestId('subscription-checkout-card')
      ).toBeVisible();
      dim = await hostPage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(dim.scrollWidth).toBeLessThanOrEqual(dim.clientWidth);
      const sslBtn = hostPage.getByTestId('sub-checkout-gateway-sslcommerz');
      const bkashBtn = hostPage.getByTestId('sub-checkout-gateway-bkash');
      await expect(sslBtn).toBeVisible();
      await expect(bkashBtn).toBeVisible();
      if (testInfo.project.name === 'mobile-chrome') {
        for (const btn of [sslBtn, bkashBtn]) {
          const box = await btn.boundingBox();
          expect(box).not.toBeNull();
          expect(box!.height).toBeGreaterThanOrEqual(43.8);
        }
      }

      // 3. Company Track 2 bookings list & booking detail pay controls
      await compPage.goto('/company/bookings');
      const cardPayBtn = compPage.getByTestId(
        `booking-card-pay-btn-${setup.booking.id}`
      );
      await expect(cardPayBtn).toBeVisible();
      dim = await compPage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(dim.scrollWidth).toBeLessThanOrEqual(dim.clientWidth);
      if (testInfo.project.name === 'mobile-chrome') {
        const box = await cardPayBtn.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.height).toBeGreaterThanOrEqual(43.8);
      }

      await compPage.goto(`/company/bookings/${setup.booking.id}`);
      const detailPayBtn = compPage.getByTestId('pay-milestone-btn-1');
      await expect(detailPayBtn).toBeVisible();
      dim = await compPage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(dim.scrollWidth).toBeLessThanOrEqual(dim.clientWidth);
      if (testInfo.project.name === 'mobile-chrome') {
        const box = await detailPayBtn.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.height).toBeGreaterThanOrEqual(43.8);
      }

      // 4. /payments/result page mobile & desktop fit
      const t1Milestones = await readMilestonesForEventWithAdmin(setup.event.id);
      const t1Advance = t1Milestones.find((m) => m.sequence_order === 1);
      expect(t1Advance).toBeDefined();
      await fundMilestoneViaMockCompleteWithAdmin({
        milestoneId: t1Advance!.id,
        payerEmail: setup.host.email,
        gateway: 'sslcommerz',
      });
      const t1Payments = await readPaymentsForMilestoneWithAdmin(t1Advance!.id);
      expect(t1Payments.length).toBeGreaterThan(0);

      await hostPage.goto(`/payments/result?ref=${t1Payments[0]!.payment_reference}`);
      await expect(hostPage.getByTestId('payment-result-card')).toBeVisible();
      dim = await hostPage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(dim.scrollWidth).toBeLessThanOrEqual(dim.clientWidth);
      const backLink = hostPage.getByTestId('payment-back-link');
      await expect(backLink).toBeVisible();
      if (testInfo.project.name === 'mobile-chrome') {
        const box = await backLink.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.height).toBeGreaterThanOrEqual(43.8);
      }

      // 5. /payments/receipt/[paymentId] mobile & desktop fit
      await hostPage.goto(`/payments/receipt/${t1Payments[0]!.id}`);
      await expect(hostPage.getByTestId('receipt-card')).toBeVisible();
      dim = await hostPage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(dim.scrollWidth).toBeLessThanOrEqual(dim.clientWidth);
      const printBtn = hostPage.getByTestId('print-receipt-btn');
      await expect(printBtn).toBeVisible();
      if (testInfo.project.name === 'mobile-chrome') {
        const box = await printBtn.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.height).toBeGreaterThanOrEqual(43.8);
      }

      // 6. S11c cancellation dialog & cancelled outcome mobile & desktop fit
      await hostPage.goto(`/host/events/${setup.event.id}`);
      const openCancelBtn = hostPage.getByTestId('open-cancel-event-dialog');
      if (await openCancelBtn.isVisible()) {
        await openCancelBtn.click();
        await expect(hostPage.getByTestId('cancellation-dialog')).toBeVisible();
        dim = await hostPage.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }));
        expect(dim.scrollWidth).toBeLessThanOrEqual(dim.clientWidth);
        if (testInfo.project.name === 'mobile-chrome') {
          const confirmBtn = hostPage.getByTestId('confirm-cancellation-btn');
          if (await confirmBtn.isVisible()) {
            const box = await confirmBtn.boundingBox();
            expect(box).not.toBeNull();
            expect(box!.height).toBeGreaterThanOrEqual(43.8);
          }
        }
        await hostPage.keyboard.press('Escape');
      }
    } finally {
      await hostCtx.close();
      await compCtx.close();
      await deleteThrowawayTestUsers({
        userIds: [setup.host.userId, setup.company.userId, setup.vendor.userId],
      });
    }
  });
});
