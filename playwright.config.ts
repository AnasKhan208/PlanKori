import { defineConfig, devices } from '@playwright/test';
import { loadDotEnvLocal } from './scripts/seed/env';

loadDotEnvLocal();

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 120_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
  ],
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'setup',
      testMatch: /setup\/.*\.setup\.ts/,
    },
    {
      name: 'chromium-desktop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
      },
      dependencies: ['setup'],
      testIgnore: /setup\/.*\.setup\.ts/,
    },
    {
      name: 'mobile-chrome',
      use: {
        ...devices['Pixel 5'],
      },
      dependencies: ['setup'],
      testIgnore: /setup\/.*\.setup\.ts/,
    },
  ],
  webServer: [
    {
      command: 'pnpm exec tsx tests/e2e/mock-gateway/server.ts',
      url: 'http://127.0.0.1:4100/health',
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      command: 'pnpm dev',
      url: 'http://localhost:3000',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        ...process.env,
        NEXT_PUBLIC_E2E: 'true',
        EMAIL_DRY_RUN: 'true',
        NEXT_PUBLIC_NOTIF_POLL_MS: '3000',
        CRON_SECRET:
          process.env.CRON_SECRET?.trim() || 's9-e2e-test-cron-secret-32-chars-min',
        GATEWAY_MOCK_BASE_URL:
          process.env.GATEWAY_MOCK_BASE_URL?.trim() || 'http://127.0.0.1:4100',
        PAYMENT_GATEWAYS_ENABLED:
          process.env.PAYMENT_GATEWAYS_ENABLED?.trim() || 'sslcommerz,bkash',
        SSLCOMMERZ_STORE_ID:
          process.env.SSLCOMMERZ_STORE_ID?.trim() || 'plankori_mock_store',
        SSLCOMMERZ_STORE_PASSWORD:
          process.env.SSLCOMMERZ_STORE_PASSWORD?.trim() || 'plankori_mock_pass',
        SSLCOMMERZ_IS_LIVE: 'false',
        BKASH_APP_KEY: process.env.BKASH_APP_KEY?.trim() || 'mock_bkash_key',
        BKASH_APP_SECRET:
          process.env.BKASH_APP_SECRET?.trim() || 'mock_bkash_secret',
        BKASH_USERNAME: process.env.BKASH_USERNAME?.trim() || 'mock_bkash_user',
        BKASH_PASSWORD: process.env.BKASH_PASSWORD?.trim() || 'mock_bkash_pass',
        BKASH_BASE_URL:
          process.env.BKASH_BASE_URL?.trim() || 'http://127.0.0.1:4100/bkash',
      },
    },
  ],
});
