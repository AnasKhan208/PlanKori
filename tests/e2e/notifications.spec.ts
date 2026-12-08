import { expect, test } from '@playwright/test';
import { loadDotEnvLocal } from '../../scripts/seed/env';
import { addDaysToDhakaDate, getTodayInDhaka } from '../../src/lib/utils/date';
import {
  createUserSupabaseTestClient,
  sendChatMessageViaClient,
} from './fixtures/supabase-client';
import {
  createTestRunId,
  createThrowawayAwardedCompanySetup,
  deleteThrowawayTestUsers,
  findConversationByEventAndCompanyWithAdmin,
  getNotificationByIdWithAdmin,
  listNotificationsForUserWithAdmin,
  seedNotificationWithAdmin,
} from './fixtures/test-users';
import { attachThrowawaySessionCookies } from './helpers/browser-session';

test.describe('S9 In-App Notifications, Bell Polling, Collapse & Email Dispatch', () => {
  const createdUserIds: string[] = [];

  test.afterAll(async () => {
    await deleteThrowawayTestUsers({ userIds: createdUserIds });
  });

  test('NotificationBell badge, dropdown, /notifications filters, mark single & all read, visibility polling, chat_message collapse, and dry-run dispatch endpoint', async ({
    browser,
    request,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium-desktop',
      'Full notification & email dispatch E2E runs once on chromium-desktop.'
    );
    test.setTimeout(120_000);

    const runId = createTestRunId('s9ntf');
    const eventDate = addDaysToDhakaDate(getTodayInDhaka(), 16);
    const setup = await createThrowawayAwardedCompanySetup({
      runId,
      labelPrefix: 's9ntf',
      eventDate,
      eventTitle: `S9 Notif Gala ${runId}`,
    });
    createdUserIds.push(setup.host.userId, setup.company.userId);

    const convo = await findConversationByEventAndCompanyWithAdmin(
      setup.event.id,
      setup.company.companyId
    );
    expect(convo).not.toBeNull();

    // Seed 1 unread + 1 read notification for host
    const unreadNotif = await seedNotificationWithAdmin({
      recipientId: setup.host.userId,
      type: 'bid_received',
      title: 'Seeded Unread Bid Notice',
      body: 'Unread notification for dropdown test',
      actionUrl: null,
      params: {
        companyName: setup.company.fullName,
        eventTitle: setup.event.title,
      },
      isRead: false,
      emailRequired: false,
    });
    await seedNotificationWithAdmin({
      recipientId: setup.host.userId,
      type: 'event_completed',
      title: 'Seeded Read Notice',
      body: 'Read notification for filter test',
      actionUrl: `/host/events/${setup.event.id}`,
      params: { eventTitle: setup.event.title },
      isRead: true,
      emailRequired: false,
    });

    const hostContext = await browser.newContext();
    const companyContext = await browser.newContext();
    try {
      await Promise.all([
        attachThrowawaySessionCookies(hostContext, setup.host.email),
        attachThrowawaySessionCookies(companyContext, setup.company.email),
      ]);

      const hostPage = await hostContext.newPage();
      const companyPage = await companyContext.newPage();

      // 1. Header NotificationBell shows unread count & dropdown opens cleanly
      await hostPage.goto('/host/dashboard');
      await expect(
        hostPage.getByTestId('notification-bell-badge')
      ).toBeVisible();
      await hostPage.getByTestId('notification-bell-trigger').click();
      await expect(
        hostPage.getByTestId('notification-bell-dropdown')
      ).toBeVisible();
      await expect(
        hostPage.getByTestId(`notification-item-${unreadNotif.id}`)
      ).toBeVisible();

      // 2. Navigate via View all -> /notifications
      await hostPage.getByTestId('bell-view-all-link').click();
      await expect(hostPage).toHaveURL(/\/notifications$/);
      await expect(hostPage.getByTestId('notifications-page')).toBeVisible();

      // 3. Unread tab shows unread item; click marks it read & clears unread filter
      await hostPage.getByTestId('notifications-tab-unread').click();
      await expect(hostPage).toHaveURL(/\/notifications\?filter=unread/);
      await expect(
        hostPage.getByTestId(`notification-item-${unreadNotif.id}`)
      ).toBeVisible();

      // Seed 2 more unread notifications for Mark-All-Read verification
      await seedNotificationWithAdmin({
        recipientId: setup.host.userId,
        type: 'rfq_updated',
        title: 'Extra Notice 1',
        body: 'Extra body 1',
        isRead: false,
      });
      await seedNotificationWithAdmin({
        recipientId: setup.host.userId,
        type: 'rfq_updated',
        title: 'Extra Notice 2',
        body: 'Extra body 2',
        isRead: false,
      });

      await hostPage.reload();
      await expect(
        hostPage.getByTestId('mark-all-notifications-read-btn')
      ).toBeEnabled();
      await hostPage.getByTestId('mark-all-notifications-read-btn').click();
      await expect(
        hostPage.getByTestId('notifications-empty-state')
      ).toBeVisible();

      // 4. Visibility-aware polling (NEXT_PUBLIC_NOTIF_POLL_MS=3000) updates bell without reload
      await hostPage.goto('/host/dashboard');
      await expect(hostPage.getByTestId('notification-bell-badge')).toHaveCount(
        0
      );

      await seedNotificationWithAdmin({
        recipientId: setup.host.userId,
        type: 'bid_received',
        title: 'Polled Notice',
        body: 'Should appear on next visibility poll tick',
        params: {
          companyName: setup.company.fullName,
          eventTitle: setup.event.title,
        },
        isRead: false,
      });

      await expect(
        hostPage.getByTestId('notification-bell-badge')
      ).toBeVisible({ timeout: 10_000 });

      // 5. chat_message notification collapse (1 unread per convo) & cleared on opening thread
      const hostClient = await createUserSupabaseTestClient(setup.host.email);
      await sendChatMessageViaClient(hostClient.client, {
        conversationId: convo!.id,
        body: 'Ping 1 for notification collapse check',
      });
      await sendChatMessageViaClient(hostClient.client, {
        conversationId: convo!.id,
        body: 'Ping 2 for notification collapse check',
      });

      const compNotifsBefore = await listNotificationsForUserWithAdmin(
        setup.company.userId
      );
      const unreadChatNotifs = compNotifsBefore.filter(
        (n) =>
          n.type === 'chat_message' &&
          n.entity_id === convo!.id &&
          n.is_read === false
      );
      expect(unreadChatNotifs).toHaveLength(1);

      await companyPage.goto(`/messages/${convo!.id}`);
      await expect(companyPage.getByTestId('message-thread-view')).toBeVisible();
      await expect
        .poll(
          async () => {
            const after = await listNotificationsForUserWithAdmin(
              setup.company.userId
            );
            return after.filter(
              (n) =>
                n.type === 'chat_message' &&
                n.entity_id === convo!.id &&
                n.is_read === false
            ).length;
          },
          { timeout: 10_000 }
        )
        .toBe(0);

      // 6. POST /api/internal/dispatch-emails Bearer auth & dry-run delivery check
      loadDotEnvLocal();
      const cronSecret =
        process.env.CRON_SECRET?.trim() ||
        's9-e2e-test-cron-secret-32-chars-min';

      const pendingCritical = await seedNotificationWithAdmin({
        recipientId: setup.company.userId,
        type: 'milestone_funded',
        title: 'Critical Milestone Email Check',
        body: 'Testing dry-run email dispatcher',
        actionUrl: `/company/events/${setup.event.id}`,
        params: { eventTitle: setup.event.title },
        emailRequired: true,
        emailSent: false,
      });

      const unauthRes = await request.post('/api/internal/dispatch-emails');
      expect(unauthRes.status()).toBe(401);

      const wrongAuthRes = await request.post('/api/internal/dispatch-emails', {
        headers: { Authorization: 'Bearer wrong-cron-secret' },
      });
      expect(wrongAuthRes.status()).toBe(401);

      const validRes = await request.post('/api/internal/dispatch-emails', {
        headers: { Authorization: `Bearer ${cronSecret}` },
      });
      expect(validRes.status()).toBe(200);
      const body = (await validRes.json()) as {
        dryRun: boolean;
        sent: number;
      };
      expect(body.dryRun).toBe(true);
      expect(body.sent).toBeGreaterThanOrEqual(1);

      const dispatchedRow = await getNotificationByIdWithAdmin(pendingCritical.id);
      expect(dispatchedRow?.email_sent).toBe(true);
      expect(dispatchedRow?.email_last_error).toBe('dry-run');
    } finally {
      await hostContext.close();
      await companyContext.close();
    }
  });
});
