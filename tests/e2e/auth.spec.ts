import { expect, test } from '@playwright/test';
import { createAnonSupabaseTestClient } from './fixtures/supabase-client';
import {
  buildTestEmail,
  createTestRunId,
  createThrowawayTestUser,
  deleteThrowawayTestUsers,
  getSeedUserPasswordForTest,
  readProfileByEmailWithAdmin,
  readProfileByIdWithAdmin,
} from './fixtures/test-users';
import { AUTH_STORAGE_PATHS } from './helpers/auth-paths';
import { attachThrowawaySessionCookies } from './helpers/browser-session';

test.describe('S1 Auth & Session Guards', () => {
  const createdEmails: string[] = [];
  const createdUserIds: string[] = [];

  test.afterAll(async () => {
    await deleteThrowawayTestUsers({
      userIds: createdUserIds,
      emails: createdEmails,
    });
  });

  test('visitor sees public landing page', async ({ page }) => {
    await page.goto('/');

    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(
      page.getByRole('link', { name: /start free on plankori/i }).first()
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: /log in/i }).first()
    ).toBeVisible();
  });

  test('registers a new host through the UI and lands on /host/dashboard', async ({
    page,
  }, testInfo) => {
    const runId = createTestRunId(testInfo.project.name);
    const uniqueEmail = buildTestEmail('ui.host', runId);
    const password = getSeedUserPasswordForTest();
    createdEmails.push(uniqueEmail);

    await page.goto('/register');

    const hostRadio = page.getByRole('radio', { name: /event host/i });
    await expect(hostRadio).toHaveAttribute('aria-checked', 'true');

    await page.getByLabel('Full name').fill('Tahmid Host E2E');
    await page.getByLabel('Email address').fill(uniqueEmail);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Create account' }).click();

    const goToLoginLink = page.getByRole('link', { name: 'Go to login' });
    await expect(goToLoginLink).toBeVisible();
    await goToLoginLink.click();

    await expect(page).toHaveURL(/\/login$/);
    await page.getByLabel('Email address').fill(uniqueEmail);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Log in' }).click();

    await expect(page).toHaveURL(/\/host\/dashboard$/);
    await expect(
      page.getByRole('heading', { level: 1, name: /Tahmid Host E2E/i })
    ).toBeVisible();
  });

  test('wrong role redirect sends host from /admin/dashboard and /company/dashboard to /host/dashboard', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.host,
    });
    const page = await context.newPage();

    try {
      await page.goto('/admin/dashboard');
      await expect(page).toHaveURL(/\/host\/dashboard$/);

      await page.goto('/company/dashboard');
      await expect(page).toHaveURL(/\/host\/dashboard$/);
    } finally {
      await context.close();
    }
  });

  test('anonymous user is redirected to /login for protected routes', async ({
    page,
  }) => {
    const protectedRoutes = [
      '/host/dashboard',
      '/company/dashboard',
      '/vendor/dashboard',
      '/admin/dashboard',
      '/settings/profile',
    ];

    for (const route of protectedRoutes) {
      await page.goto(route);
      await expect(page).toHaveURL(/\/login(\?|$)/);
    }
  });

  test('logged-in user is redirected away from /login to their dashboard', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.host,
    });
    const page = await context.newPage();

    try {
      await page.goto('/login');
      await expect(page).toHaveURL(/\/host\/dashboard$/);
    } finally {
      await context.close();
    }
  });

  test('logout clears session and redirects to /login', async ({
    browser,
  }, testInfo) => {
    // Use an isolated throwaway user so signOut() does not revoke shared .auth/host.json
    const runId = createTestRunId(testInfo.project.name);
    const user = await createThrowawayTestUser({
      email: buildTestEmail('logout.host', runId),
      role: 'host',
      fullName: 'Rafiul Logout Host',
    });
    createdUserIds.push(user.userId);

    const context = await browser.newContext();
    await attachThrowawaySessionCookies(context, user.email);
    const page = await context.newPage();

    try {
      await page.goto('/host/dashboard');
      await expect(page).toHaveURL(/\/host\/dashboard$/);

      await page.getByRole('button', { name: user.fullName }).click();
      await page.getByRole('menuitem', { name: 'Log out' }).click();

      await expect(page).toHaveURL(/\/login$/);

      await page.goto('/host/dashboard');
      await expect(page).toHaveURL(/\/login(\?|$)/);
    } finally {
      await context.close();
    }
  });

  test('wrong password shows generic invalid credentials error', async ({
    page,
  }, testInfo) => {
    const runId = createTestRunId(testInfo.project.name);
    const unknownEmail = buildTestEmail('wrongpw', runId);

    await page.goto('/login');
    await page.getByLabel('Email address').fill(unknownEmail);
    await page.getByLabel('Password').fill('WrongPass999!');
    await page.getByRole('button', { name: 'Log in' }).click();

    await expect(
      page.locator('[role="alert"]:not(#__next-route-announcer__)')
    ).toContainText('Invalid email or password');
  });

  test('forgot-password always shows neutral success message', async ({
    page,
  }, testInfo) => {
    const runId = createTestRunId(testInfo.project.name);
    const nonexistentEmail = buildTestEmail('forgot', runId);

    await page.goto('/forgot-password');
    await page.getByLabel('Email address').fill(nonexistentEmail);
    await page.getByRole('button', { name: 'Send reset link' }).click();

    await expect(page.getByText('Check your inbox')).toBeVisible();
    await expect(
      page.getByText(
        'If an account exists for that email address, we have sent a password reset link.'
      )
    ).toBeVisible();
  });

  test('tampered signup with metadata role admin provisions profiles.role = host', async ({}, testInfo) => {
    const runId = createTestRunId(testInfo.project.name);
    const tamperedEmail = buildTestEmail('tampered.admin', runId);
    createdEmails.push(tamperedEmail);

    const anon = createAnonSupabaseTestClient();
    const { data, error } = await anon.auth.signUp({
      email: tamperedEmail,
      password: getSeedUserPasswordForTest(),
      options: {
        data: {
          role: 'admin',
          full_name: 'Tampered Admin Caller',
        },
      },
    });

    expect(error).toBeNull();
    expect(data.user).not.toBeNull();

    const profile = await readProfileByEmailWithAdmin(tamperedEmail);
    expect(profile).not.toBeNull();
    expect(profile?.role).toBe('host');
  });

  test('language switch to Bangla persists across reload and updates profiles.preferred_locale', async ({
    browser,
  }, testInfo) => {
    const runId = createTestRunId(testInfo.project.name);
    const user = await createThrowawayTestUser({
      email: buildTestEmail('locale.bn', runId),
      role: 'host',
      fullName: 'Samira Locale Host',
      preferredLocale: 'en',
    });
    createdUserIds.push(user.userId);

    const context = await browser.newContext();
    await attachThrowawaySessionCookies(context, user.email, 'en');
    const page = await context.newPage();

    try {
      await page.goto('/host/dashboard');
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');

      const switcher = page.getByTestId('locale-switcher');
      const banglaBtn = switcher.getByRole('button', { name: 'বাংলা' });
      await banglaBtn.click();

      await expect(banglaBtn).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('html')).toHaveAttribute('lang', 'bn');

      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
      await expect(
        page.getByTestId('locale-switcher').getByRole('button', { name: 'বাংলা' })
      ).toHaveAttribute('aria-pressed', 'true');

      const updatedProfile = await readProfileByIdWithAdmin(user.userId);
      expect(updatedProfile?.preferred_locale).toBe('bn');
    } finally {
      await context.close();
    }
  });
});
