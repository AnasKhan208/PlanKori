import { expect, test } from '@playwright/test';
import {
  addDaysToDhakaDate,
  dhakaLocalDateTimeToIso,
  getTodayInDhaka,
} from '../../src/lib/utils/date';
import { ensureTestFixtureFiles } from './fixtures/files';
import {
  buildTestEmail,
  createTestRunId,
  createThrowawayTestUser,
  deleteThrowawayTestUsers,
  listEventsForHostWithAdmin,
  readEventByIdWithAdmin,
  readProfileByEmailWithAdmin,
  seedEventForTestUserWithAdmin,
  type ThrowawayTestUser,
} from './fixtures/test-users';
import { AUTH_STORAGE_PATHS } from './helpers/auth-paths';
import { attachThrowawaySessionCookies } from './helpers/browser-session';
import { selectComboboxOption } from './helpers/select';

test.describe('S3 Host Events Creation, Attachments, Publishing & Dashboard', () => {
  const createdUserIds: string[] = [];

  test.afterAll(async () => {
    await deleteThrowawayTestUsers({ userIds: createdUserIds });
  });

  test('throwaway host completes 5-step event wizard, attachments (image + PDF + 6th rejected), invalid dates rejected, publishes, hits 6th-publish subscription dialog, edits published, closes & cancels', async ({
    browser,
  }, testInfo) => {
    test.setTimeout(90_000);
    const files = ensureTestFixtureFiles();
    const runId = createTestRunId(`evt-${testInfo.project.name}`);
    const hostUser: ThrowawayTestUser = await createThrowawayTestUser({
      email: buildTestEmail('evt.host', runId),
      role: 'host',
      fullName: 'Farhan Event Host',
    });
    createdUserIds.push(hostUser.userId);

    const todayDhaka = getTodayInDhaka();
    const validEventDate = addDaysToDhakaDate(todayDhaka, 60);
    const validDeadlineDate = addDaysToDhakaDate(todayDhaka, 30);

    // Seed 3 historical published events (so wizard publish = 4/5, secondDraft = 5/5, thirdDraft = 6th triggers paywall)
    await Promise.all(
      [1, 2, 3].map((idx) =>
        seedEventForTestUserWithAdmin({
          hostId: hostUser.userId,
          title: `Prior Published Event #${idx} ${runId}`,
          eventDate: addDaysToDhakaDate(todayDhaka, 60 + idx),
          biddingDeadline: dhakaLocalDateTimeToIso(
            addDaysToDhakaDate(todayDhaka, 30 + idx),
            '18:00'
          )!,
          status: 'published',
        })
      )
    );

    const secondDraft = await seedEventForTestUserWithAdmin({
      hostId: hostUser.userId,
      title: `Second Draft Event ${runId}`,
      eventDate: addDaysToDhakaDate(todayDhaka, 70),
      biddingDeadline: dhakaLocalDateTimeToIso(
        addDaysToDhakaDate(todayDhaka, 35),
        '18:00'
      )!,
      status: 'draft',
    });
    const thirdDraft = await seedEventForTestUserWithAdmin({
      hostId: hostUser.userId,
      title: `Third Draft Event ${runId}`,
      eventDate: addDaysToDhakaDate(todayDhaka, 75),
      biddingDeadline: dhakaLocalDateTimeToIso(
        addDaysToDhakaDate(todayDhaka, 40),
        '18:00'
      )!,
      status: 'draft',
    });

    const context = await browser.newContext();
    await attachThrowawaySessionCookies(context, hostUser.email);
    const page = await context.newPage();

    try {
      await page.goto('/host/events/new');
      await expect(
        page.getByRole('heading', { level: 1, name: /Post a New Event/i })
      ).toBeVisible();

      // Step 1: Basics
      await selectComboboxOption(page, 'Event Category', 'Biye & Reception');
      const eventTitle = `Dhanmondi Biye Gala ${runId}`;
      await page.getByLabel('Event Title').fill(eventTitle);
      await page
        .getByLabel('Event Brief & Requirements')
        .fill(
          'Full Biye and Bou Bhat reception in Dhanmondi with marigold stage decor, banquet catering, and ambient lighting.'
        );
      await page.getByRole('button', { name: 'Save & Continue' }).click();

      // Step 2: Date & Place — first test invalid past eventDate
      await expect(page.getByLabel('Event Date (Asia/Dhaka)')).toBeVisible();
      await page.getByLabel('Event Date (Asia/Dhaka)').fill(todayDhaka);
      await page.getByRole('button', { name: 'Save & Continue' }).click();
      await expect(
        page.getByText(/Event date must be after today/i)
      ).toBeVisible();

      // Fix date & place
      await page.getByLabel('Event Date (Asia/Dhaka)').fill(validEventDate);
      await selectComboboxOption(page, 'Division', 'Dhaka');
      await selectComboboxOption(page, 'District', 'Dhaka');
      await page
        .getByLabel('Venue Name (Optional)')
        .fill('Sena Malancha Convention Hall');
      await page.getByRole('button', { name: 'Save & Continue' }).click();

      // Step 3: Budget & Bidding — first test deadline >= eventDate rejection
      await expect(page.getByLabel('Estimated Guest Count')).toBeVisible();
      await page
        .getByLabel('Bidding Deadline Date (Asia/Dhaka)')
        .fill(validEventDate);
      await page
        .getByLabel('Bidding Deadline Time (Asia/Dhaka)')
        .fill('00:00');
      await page.getByRole('button', { name: 'Save & Continue' }).click();
      await expect(
        page.getByText(/Bidding deadline must be before 00:00/i)
      ).toBeVisible();

      // Fix budget & deadline
      await page.getByLabel('Estimated Guest Count').fill('350');
      await page.getByLabel('Minimum Budget (BDT)').fill('600000');
      await page.getByLabel('Maximum Budget (BDT)').fill('900000');
      await page
        .getByLabel('Bidding Deadline Date (Asia/Dhaka)')
        .fill(validDeadlineDate);
      await page
        .getByLabel('Bidding Deadline Time (Asia/Dhaka)')
        .fill('18:00');
      await page.getByRole('button', { name: 'Save & Continue' }).click();

      // Step 4: Attachments (1 image compressed to WebP + 1 PDF + 3 more, then 6th rejected)
      const fileInput = page.getByLabel('Select event attachment files');
      await expect(fileInput).toBeEnabled();

      await fileInput.setInputFiles(files.portfolioPng);
      const attachmentsList = page.getByTestId('event-attachments-list');
      await expect(attachmentsList).toContainText('sample-portfolio.png');
      await expect(attachmentsList).toContainText('image/webp');

      await fileInput.setInputFiles(files.tradeLicensePdf);
      await expect(attachmentsList).toContainText('sample-trade-license.pdf');
      await expect(attachmentsList).toContainText('application/pdf');

      // Upload 3 more files to reach max 5
      await fileInput.setInputFiles([
        files.nidFrontPng,
        files.nidBackPng,
        files.replacementLicensePng,
      ]);
      await expect(page.getByText('5 / 5 files')).toBeVisible({
        timeout: 20_000,
      });

      // Attempt 6th attachment -> rejected cleanly
      await fileInput.setInputFiles(files.avatarPng);
      await expect(
        page.getByText(/Maximum of 5 attachments allowed/i).first()
      ).toBeVisible();

      await page.getByRole('button', { name: 'Save & Continue' }).click();

      // Step 5: Review & Publish
      await expect(page.getByText(eventTitle)).toBeVisible();
      await expect(page.getByText('৳ 6,00,000 – ৳ 9,00,000')).toBeVisible();

      await page.getByRole('button', { name: 'Publish Event' }).click();

      // Lands on /host/events/[id]
      await expect(page).toHaveURL(/\/host\/events\/[0-9a-f-]+$/);
      const firstEventUrl = page.url();
      const firstEventId = firstEventUrl.split('/').pop()!;
      await expect(
        page.getByRole('heading', { level: 1, name: eventTitle })
      ).toBeVisible();
      await expect(page.getByText('Published', { exact: true })).toBeVisible();

      // Verify on /host/events list
      await page.goto('/host/events');
      await expect(page.getByText(eventTitle)).toBeVisible();

      // Verify on /host/dashboard with 4 / 5 free lifetime events meter
      await page.goto('/host/dashboard');
      const quotaMeter = page.getByTestId('free-events-meter');
      await expect(quotaMeter).toContainText('4 / 5 free lifetime events published');

      // Publish 5th draft -> succeeds (5 / 5)
      await page.goto(`/host/events/${secondDraft.id}`);
      await page.getByRole('button', { name: 'Publish Event' }).click();
      await expect(page.getByText('Published', { exact: true })).toBeVisible();

      // Try publishing 6th draft -> SubscriptionRequiredDialog appears!
      await page.goto(`/host/events/${thirdDraft.id}`);
      await page.getByRole('button', { name: 'Publish Event' }).click();
      const upgradeDialog = page.getByTestId('subscription-required-dialog');
      await expect(upgradeDialog).toBeVisible();
      await expect(upgradeDialog).toContainText('Host Monthly');
      // Close dialog
      await upgradeDialog.getByRole('button', { name: 'Close' }).first().click();

      // Limited edit of published first event (budget locked, title editable)
      await page.goto(`/host/events/new?eventId=${firstEventId}`);
      await expect(
        page.getByText('Limited Edit Mode (Published Event)')
      ).toBeVisible();
      await expect(
        page.getByLabel(/Minimum Budget \(BDT\) \(Locked\)/i)
      ).toBeDisabled();
      const updatedTitle = `${eventTitle} Edited`;
      await page.getByLabel('Event Title').fill(updatedTitle);
      await page.getByRole('button', { name: 'Save Changes' }).click();
      await expect(page).toHaveURL(new RegExp(`/host/events/${firstEventId}$`));
      await expect(
        page.getByRole('heading', { level: 1, name: updatedTitle })
      ).toBeVisible();

      // Close bidding
      await page.getByRole('button', { name: 'Close Bidding' }).click();
      await expect(
        page.getByText('Bidding Closed', { exact: true })
      ).toBeVisible();

      // Cancel event: short reason rejected, valid reason succeeds
      await page.getByRole('button', { name: 'Cancel Event' }).click();
      await page.getByLabel('Cancellation Reason').fill('short');
      await page.getByRole('button', { name: 'Confirm Cancellation' }).click();
      await expect(
        page.getByText(/Cancellation reason must be at least 10 characters/i)
      ).toBeVisible();

      await page
        .getByLabel('Cancellation Reason')
        .fill('Family dates shifted to next winter season');
      await page.getByRole('button', { name: 'Confirm Cancellation' }).click();
      await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
      await expect(
        page.getByText('Family dates shifted to next winter season')
      ).toBeVisible();

      const finalDb = await readEventByIdWithAdmin(firstEventId);
      expect(finalDb?.status).toBe('cancelled');
      expect(finalDb?.title).toBe(updatedTitle);
    } finally {
      await context.close();
    }
  });

  test('seeded host.dhaka sees seeded events and cannot open another host event detail', async ({
    browser,
  }) => {
    const corpProfile = await readProfileByEmailWithAdmin(
      'host.corp@plankori.test'
    );
    expect(corpProfile).not.toBeNull();
    const corpEvents = await listEventsForHostWithAdmin(corpProfile!.id);
    expect(corpEvents.length).toBeGreaterThan(0);
    const corpEventId = corpEvents[0]!.id;

    const context = await browser.newContext({
      storageState: AUTH_STORAGE_PATHS.host,
    });
    const page = await context.newPage();

    try {
      await page.goto('/host/events?status=published');
      await expect(
        page.getByText('Biye & Reception — Dhanmondi / Sena Malancha, Dhaka')
      ).toBeVisible();

      // Cross-host event detail access is denied (404 Not Found)
      await page.goto(`/host/events/${corpEventId}`);
      await expect(page.getByText('Page not found')).toBeVisible();
    } finally {
      await context.close();
    }
  });
});
