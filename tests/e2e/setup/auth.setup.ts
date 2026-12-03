import fs from 'node:fs';
import { expect, test as setup } from '@playwright/test';
import { loadSeedEnv } from '../../../scripts/seed/env';
import type { UserRole } from '../../../src/lib/supabase/database.types';
import { ensureTestFixtureFiles } from '../fixtures/files';
import {
  AUTH_DIR,
  AUTH_STORAGE_PATHS,
  isSavedAuthStateFresh,
  SEEDED_ROLE_CREDENTIALS,
} from '../helpers/auth-paths';

const ROLES_TO_SETUP: readonly UserRole[] = [
  'host',
  'company',
  'vendor',
  'admin',
];

setup('authenticate seeded roles once via UI and cache storageState (D3)', async ({
  browser,
  baseURL,
}) => {
  setup.setTimeout(180_000);
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  console.log(`[auth.setup] Target Supabase host: ${env.supabaseHost}`);

  fs.mkdirSync(AUTH_DIR, { recursive: true });
  ensureTestFixtureFiles();

  const resolvedBaseUrl = baseURL ?? env.appUrl ?? 'http://localhost:3000';

  for (const role of ROLES_TO_SETUP) {
    const statePath = AUTH_STORAGE_PATHS[role];
    const roleConfig = SEEDED_ROLE_CREDENTIALS[role];

    if (isSavedAuthStateFresh(statePath)) {
      console.log(
        `[auth.setup] Reusing cached storageState (< 30m old) for role: ${role}`
      );
      continue;
    }

    const context = await browser.newContext();
    await context.addCookies([
      {
        name: 'NEXT_LOCALE',
        value: 'en',
        url: resolvedBaseUrl,
        sameSite: 'Lax',
      },
    ]);

    const page = await context.newPage();
    await page.goto('/login');

    await page.getByLabel('Email address').fill(roleConfig.email);
    await page.getByLabel('Password').fill(env.seedUserPassword);
    await page.getByRole('button', { name: 'Log in' }).click();

    await expect(page).toHaveURL(new RegExp(`${roleConfig.dashboardPath}$`), {
      timeout: 45_000,
    });
    await expect(page.locator('h1')).toBeVisible();

    await context.storageState({ path: statePath });
    await context.close();

    console.log(`[auth.setup] Saved storageState for role: ${role}`);
  }
});
