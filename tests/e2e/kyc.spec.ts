import { expect, test } from '@playwright/test';
import { ensureTestFixtureFiles } from './fixtures/files';
import {
  buildTestEmail,
  createTestRunId,
  createThrowawayTestUser,
  deleteThrowawayTestUsers,
  readCompanyByOwnerWithAdmin,
} from './fixtures/test-users';
import { AUTH_STORAGE_PATHS } from './helpers/auth-paths';
import { attachThrowawaySessionCookies } from './helpers/browser-session';

test.describe('S2 KYC Golden Path & Rejection Resubmission', () => {
  const fixtures = ensureTestFixtureFiles();
  const createdUserIds: string[] = [];

  test.afterAll(async () => {
    await deleteThrowawayTestUsers({ userIds: createdUserIds });
  });

  test('throwaway company uploads required KYC docs, submits, admin approves, and company appears on public /companies and /companies/[slug]', async ({
    browser,
  }, testInfo) => {
    test.setTimeout(90_000);
    const runId = createTestRunId(testInfo.project.name);
    const companyName = `Padma Heritage Events ${runId}`;
    const companyUser = await createThrowawayTestUser({
      email: buildTestEmail('kyc.approve', runId),
      role: 'company',
      fullName: 'Mahmudul KYC Owner',
      businessName: companyName,
    });
    createdUserIds.push(companyUser.userId);

    const companyRow = await readCompanyByOwnerWithAdmin(companyUser.userId);
    expect(companyRow).not.toBeNull();
    const companySlug = companyRow!.slug;

    const companyContext = await browser.newContext();
    await attachThrowawaySessionCookies(companyContext, companyUser.email);
    const companyPage = await companyContext.newPage();

    const adminContext = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.admin,
    });
    const adminPage = await adminContext.newPage();

    const visitorContext = await browser.newContext();
    const visitorPage = await visitorContext.newPage();

    try {
      await companyPage.goto('/company/verification');

      const submitBtn = companyPage.getByRole('button', {
        name: 'Submit for Review',
      });
      await expect(submitBtn).toBeDisabled();

      // Upload 1 of 3: nid_front -> still disabled
      await companyPage
        .locator('#kyc-slot-nid_front')
        .setInputFiles(fixtures.nidFrontPng);
      await expect(
        companyPage.getByText('sample-nid-front.png')
      ).toBeVisible();
      await expect(submitBtn).toBeDisabled();

      // Upload 2 of 3: nid_back -> still disabled
      await companyPage
        .locator('#kyc-slot-nid_back')
        .setInputFiles(fixtures.nidBackPng);
      await expect(
        companyPage.getByText('sample-nid-back.png')
      ).toBeVisible();
      await expect(submitBtn).toBeDisabled();

      // Upload 3 of 3: trade_license (PDF) -> Submit for Review becomes enabled
      await companyPage
        .locator('#kyc-slot-trade_license')
        .setInputFiles(fixtures.tradeLicensePdf);
      await expect(
        companyPage.getByText('sample-trade-license.pdf')
      ).toBeVisible();
      await expect(submitBtn).toBeEnabled();

      await submitBtn.click();
      await expect(companyPage.getByRole('status')).toContainText(
        /Pending Review/i
      );

      // Admin opens /admin/verifications, selects this company, and approves
      await adminPage.goto('/admin/verifications');
      const queueItemLink = adminPage.getByRole('link', {
        name: new RegExp(companyName),
      });
      await expect(queueItemLink).toBeVisible();
      await queueItemLink.click();
      await expect(adminPage).toHaveURL(/type=company&id=/);
      await expect(
        adminPage.locator('[data-slot="card-title"]', { hasText: companyName })
      ).toBeVisible();

      await expect(
        adminPage.getByText('sample-trade-license.pdf')
      ).toBeVisible();
      await adminPage
        .getByRole('button', { name: 'Approve & Verify' })
        .click();
      await expect(
        adminPage.getByText('Provider verified and logged to audit trail.')
      ).toBeVisible();

      // Company banner updates to verified
      await companyPage.reload();
      await expect(companyPage.getByRole('status')).toContainText(
        /KYC Verified/i
      );

      // Anonymous visitor sees verified company on /companies and /companies/[slug]
      await visitorPage.goto(
        `/companies?q=${encodeURIComponent(companyName)}`
      );
      const directoryCardLink = visitorPage.getByRole('link', {
        name: new RegExp(companyName),
      });
      await expect(directoryCardLink).toBeVisible();

      await visitorPage.goto(`/companies/${companySlug}`);
      await expect(
        visitorPage.getByRole('heading', { level: 1, name: companyName })
      ).toBeVisible();
    } finally {
      await companyContext.close();
      await adminContext.close();
      await visitorContext.close();
    }
  });

  test('admin reject form blocks empty reason, rejects with reason visible in banner, and company re-uploads & gets approved', async ({
    browser,
  }, testInfo) => {
    test.setTimeout(90_000);
    const runId = createTestRunId(testInfo.project.name);
    const companyName = `Meghna Crest Planners ${runId}`;
    const rejectionReason = `Trade license scan blurry — upload renewal (${runId})`;

    const companyUser = await createThrowawayTestUser({
      email: buildTestEmail('kyc.reject', runId),
      role: 'company',
      fullName: 'Nadia KYC Owner',
      businessName: companyName,
    });
    createdUserIds.push(companyUser.userId);

    const companyContext = await browser.newContext();
    await attachThrowawaySessionCookies(companyContext, companyUser.email);
    const companyPage = await companyContext.newPage();

    const adminContext = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.admin,
    });
    const adminPage = await adminContext.newPage();

    try {
      await companyPage.goto('/company/verification');
      await expect(companyPage.locator('#kyc-slot-nid_front')).toBeEnabled();

      await companyPage
        .locator('#kyc-slot-nid_front')
        .setInputFiles(fixtures.nidFrontPng);
      await expect(
        companyPage.getByText('sample-nid-front.png')
      ).toBeVisible();

      await companyPage
        .locator('#kyc-slot-nid_back')
        .setInputFiles(fixtures.nidBackPng);
      await expect(
        companyPage.getByText('sample-nid-back.png')
      ).toBeVisible();

      await companyPage
        .locator('#kyc-slot-trade_license')
        .setInputFiles(fixtures.tradeLicensePdf);
      await expect(
        companyPage.getByText('sample-trade-license.pdf')
      ).toBeVisible();

      await companyPage
        .getByRole('button', { name: 'Submit for Review' })
        .click();
      await expect(companyPage.getByRole('status')).toContainText(
        /Pending Review/i
      );

      // Admin opens submission: empty rejection reason must be blocked
      await adminPage.goto('/admin/verifications');
      await adminPage
        .getByRole('link', { name: new RegExp(companyName) })
        .click();
      await expect(adminPage).toHaveURL(/type=company&id=/);
      await expect(
        adminPage.locator('[data-slot="card-title"]', { hasText: companyName })
      ).toBeVisible();

      await adminPage
        .getByRole('button', { name: 'Reject Submission' })
        .click();
      await expect(
        adminPage
          .locator('[role="alert"]:not(#__next-route-announcer__)')
          .filter({ hasText: /at least 3 characters/i })
      ).toBeVisible();

      // Reject with clear reason
      await adminPage
        .getByLabel(/Rejection Reason/i)
        .fill(rejectionReason);
      await adminPage
        .getByRole('button', { name: 'Reject Submission' })
        .click();
      await expect(
        adminPage.getByText(
          'Submission rejected with reason and logged to audit trail.'
        )
      ).toBeVisible();

      // Company sees rejection reason in its banner on dashboard and verification page
      await companyPage.goto('/company/dashboard');
      const dashboardAlert = companyPage.locator(
        '[role="alert"]:not(#__next-route-announcer__)'
      );
      await expect(dashboardAlert).toContainText(rejectionReason);

      await companyPage.goto('/company/verification');
      await expect(
        companyPage
          .locator('[role="alert"]:not(#__next-route-announcer__)')
          .first()
      ).toContainText(rejectionReason);
      await expect(
        companyPage.locator('#kyc-slot-trade_license')
      ).toBeEnabled();

      // Re-upload trade_license and resubmit
      await companyPage
        .locator('#kyc-slot-trade_license')
        .setInputFiles(fixtures.replacementLicensePng);
      await expect(
        companyPage.getByText('sample-license-clear.png')
      ).toBeVisible();

      await companyPage
        .getByRole('button', { name: 'Submit for Review' })
        .click();
      await expect(companyPage.getByRole('status')).toContainText(
        /Pending Review/i
      );

      // Admin approves resubmitted company
      await adminPage.goto('/admin/verifications');
      await adminPage
        .getByRole('link', { name: new RegExp(companyName) })
        .click();
      await expect(adminPage).toHaveURL(/type=company&id=/);
      await expect(
        adminPage.locator('[data-slot="card-title"]', { hasText: companyName })
      ).toBeVisible();
      await adminPage
        .getByRole('button', { name: 'Approve & Verify' })
        .click();
      await expect(
        adminPage.getByText('Provider verified and logged to audit trail.')
      ).toBeVisible();

      await companyPage.reload();
      await expect(companyPage.getByRole('status')).toContainText(
        /KYC Verified/i
      );
    } finally {
      await companyContext.close();
      await adminContext.close();
    }
  });
});
