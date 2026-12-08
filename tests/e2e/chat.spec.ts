import { expect, test } from '@playwright/test';
import { addDaysToDhakaDate, getTodayInDhaka } from '../../src/lib/utils/date';
import {
  createUserSupabaseTestClient,
  submitBidViaCompanyClient,
} from './fixtures/supabase-client';
import {
  createTestRunId,
  createThrowawayPendingBookingSetup,
  createThrowawayVerifiedCompany,
  deleteThrowawayTestUsers,
  findConversationByEventAndCompanyWithAdmin,
  findConversationByRfqWithAdmin,
  listMessagesForConversationWithAdmin,
  publishEventForTestHostWithAdmin,
  seedBulkMessagesWithAdmin,
  simulateAdvanceFunded,
  simulateEventInProgressWithAdmin,
} from './fixtures/test-users';
import { attachThrowawaySessionCookies } from './helpers/browser-session';

const TINY_WEBP_BYTES = Buffer.from(
  'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=',
  'base64'
);
const TINY_PDF_BYTES = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n',
  'utf8'
);

test.describe('S9 Realtime Chat, Redaction, Attachments, Pagination & Hygiene E2E', () => {
  const createdUserIds: string[] = [];

  test.afterAll(async () => {
    await deleteThrowawayTestUsers({ userIds: createdUserIds });
  });

  test('desktop chat lifecycle: Open chat entry points, pre-award Host label, Realtime live sync, pre/post unlock redaction, attachments + signed URL, pagination, locked thread & channel cleanup', async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium-desktop',
      'Full 2-context Realtime & storage chat E2E runs on chromium-desktop.'
    );
    test.setTimeout(240_000);

    const runId = createTestRunId('s9chat');
    const eventDate = addDaysToDhakaDate(getTodayInDhaka(), 15);
    const setup = await createThrowawayPendingBookingSetup({
      runId,
      labelPrefix: 's9chat',
      eventDate,
      eventTitle: `S9 Chat Gala ${runId}`,
      serviceDate: eventDate,
    });
    createdUserIds.push(
      setup.host.userId,
      setup.company.userId,
      setup.vendor.userId
    );

    // Second verified company bids & is shortlisted -> tests pre-award "Host" label
    // and later locked thread when rejected!
    const secondComp = await createThrowawayVerifiedCompany({
      email: `e2e.s9chat.c2.${runId}@plankori.test`,
      fullName: 'Second Bidder Lead',
      businessName: `Second Bidder Co ${runId}`,
      planCode: 'company_pro',
    });
    createdUserIds.push(secondComp.userId);

    // Extra open event for pre-award shortlist chat test
    const hostClient = await createUserSupabaseTestClient(setup.host.email);
    const secondCompClient = await createUserSupabaseTestClient(secondComp.email);
    const openEvt = await publishEventForTestHostWithAdmin({
      hostId: setup.host.userId,
      categoryId: setup.event.category_id,
      title: `PreAward Shortlist Chat ${runId}`,
      description:
        'Pre-award event to verify masked Host counterpart label and bid-page Open chat button.',
      eventDate,
      biddingDeadline: new Date(Date.now() + 5 * 24 * 3600_000).toISOString(),
    });
    const openEvtId = openEvt.id;

    const { data: c2BidId } = await submitBidViaCompanyClient(
      secondCompClient.client,
      {
        eventId: openEvtId,
        proposedAmount: 190_000,
        validUntilIso: new Date(Date.now() + 6 * 24 * 3600_000).toISOString(),
      }
    );
    expect(c2BidId).toBeTruthy();

    const { error: slErr } = await hostClient.client.rpc(
      'shortlist_or_reject_bid',
      {
        p_bid_id: c2BidId!,
        p_decision: 'shortlisted',
      }
    );
    expect(slErr).toBeNull();

    const [hcAwardedConvo, hcPreAwardConvo, cvConvo] = await Promise.all([
      findConversationByEventAndCompanyWithAdmin(
        setup.event.id,
        setup.company.companyId
      ),
      findConversationByEventAndCompanyWithAdmin(openEvtId, secondComp.companyId),
      findConversationByRfqWithAdmin(setup.rfqId),
    ]);
    expect(hcAwardedConvo).not.toBeNull();
    expect(hcPreAwardConvo).not.toBeNull();
    expect(cvConvo).not.toBeNull();

    const hostContext = await browser.newContext();
    const companyContext = await browser.newContext();
    const vendorContext = await browser.newContext();
    const secondCompContext = await browser.newContext();

    try {
      await Promise.all([
        attachThrowawaySessionCookies(hostContext, setup.host.email),
        attachThrowawaySessionCookies(companyContext, setup.company.email),
        attachThrowawaySessionCookies(vendorContext, setup.vendor.email),
        attachThrowawaySessionCookies(secondCompContext, secondComp.email),
      ]);

      const hostPage = await hostContext.newPage();
      const companyPage = await companyContext.newPage();
      const vendorPage = await vendorContext.newPage();
      const secondCompPage = await secondCompContext.newPage();

      // 1. Pre-award company sees "Host" masked label in /messages and can open chat from /company/bids
      await secondCompPage.goto('/company/bids');
      await expect(
        secondCompPage.getByTestId(`open-chat-btn-${openEvtId}`)
      ).toBeVisible();
      await secondCompPage.goto('/messages');
      await expect
        .poll(async () =>
          secondCompPage.evaluate(
            () =>
              (
                window as unknown as {
                  __plankoriRealtimeChannelCount?: number;
                }
              ).__plankoriRealtimeChannelCount ?? 0
          )
        )
        .toBe(0);
      await expect(
        secondCompPage.getByTestId(`conversation-item-${hcPreAwardConvo!.id}`)
      ).toContainText('Host');

      // 2. Host can open shortlisted chat from /host/events/[id]/bids
      await hostPage.goto(`/host/events/${openEvtId}/bids`);
      await expect(
        hostPage.getByTestId(`open-chat-btn-${secondComp.companyId}`)
      ).toBeVisible();

      // 3. Awarded event, booking & vendor booking "Open chat" buttons work
      await hostPage.goto(`/host/events/${setup.event.id}`);
      await expect(hostPage.getByTestId('open-chat-btn')).toBeVisible();
      await companyPage.goto(`/company/events/${setup.event.id}`);
      await expect(companyPage.getByTestId('open-chat-btn')).toBeVisible();
      await vendorPage.goto(`/vendor/bookings/${setup.booking.id}`);
      await expect(vendorPage.getByTestId('open-chat-btn')).toBeVisible();

      // 4. Open awarded host_company thread in BOTH host & company pages -> verify Realtime
      await hostPage.getByTestId('open-chat-btn').click();
      await companyPage.getByTestId('open-chat-btn').click();

      await expect(hostPage).toHaveURL(
        new RegExp(`/messages/${hcAwardedConvo!.id}$`)
      );
      await expect(companyPage).toHaveURL(
        new RegExp(`/messages/${hcAwardedConvo!.id}$`)
      );
      await expect(hostPage.getByTestId('contacts-locked-banner')).toBeVisible();

      // Wait until both Realtime subscriptions are mounted
      await expect
        .poll(async () =>
          companyPage.evaluate(
            () =>
              (
                window as unknown as {
                  __plankoriRealtimeChannelCount?: number;
                }
              ).__plankoriRealtimeChannelCount ?? 0
          )
        )
        .toBe(1);
      await expect
        .poll(async () =>
          hostPage.evaluate(
            () =>
              (
                window as unknown as {
                  __plankoriRealtimeChannelCount?: number;
                }
              ).__plankoriRealtimeChannelCount ?? 0
          )
        )
        .toBe(1);

      await expect(
        companyPage.getByTestId('message-thread-view')
      ).toHaveAttribute('data-realtime-status', 'POSTGRES_SUBSCRIBED', {
        timeout: 20_000,
      });
      await expect(
        hostPage.getByTestId('message-thread-view')
      ).toHaveAttribute('data-realtime-status', 'POSTGRES_SUBSCRIBED', {
        timeout: 20_000,
      });

      // Host sends EN + BN message -> company sees it live via Realtime without reload
      const liveText = `Live check ${runId} — আমন্ত্রণ ও সমন্বয় বার্তা`;
      await hostPage.getByTestId('chat-message-input').fill(liveText);
      await hostPage.getByTestId('chat-send-btn').click();

      await expect(
        hostPage.getByTestId('chat-bubble-own').filter({ hasText: liveText })
      ).toBeVisible();
      await expect(
        companyPage
          .getByTestId('chat-bubble-other')
          .filter({ hasText: liveText })
      ).toBeVisible({ timeout: 15_000 });

      // 5. Pre-unlock contact redaction (awarded, NOT in_progress)
      const leakyBody =
        'Call 01711223344 or ০১৮১৯৩৩৪৪৫৫ or mail test@dhaka.bd or https://wa.me/8801711223344';
      await companyPage.getByTestId('chat-message-input').fill(leakyBody);
      await companyPage.getByTestId('chat-send-btn').click();

      const redactedBubble = companyPage
        .getByTestId('chat-bubble-own')
        .filter({ hasText: '[Contact shared automatically after booking/award]' })
        .last();
      await expect(redactedBubble).toBeVisible();
      await expect(redactedBubble.getByTestId('redacted-hint')).toBeVisible();
      await expect(
        companyPage.getByText('01711223344', { exact: false })
      ).toHaveCount(0);

      // 6. Post-unlock unredacted sharing after event enters in_progress
      await simulateEventInProgressWithAdmin(setup.event.id);
      await companyPage.reload();
      await expect(
        companyPage.getByTestId('contacts-unlocked-badge')
      ).toBeVisible();
      await expect(companyPage.getByTestId('contacts-locked-banner')).toHaveCount(
        0
      );

      const directPhoneBody = `Unlocked site contact ${runId}: 01711223344`;
      await companyPage.getByTestId('chat-message-input').fill(directPhoneBody);
      await companyPage.getByTestId('chat-send-btn').click();
      await expect(
        companyPage
          .getByTestId('chat-bubble-own')
          .filter({ hasText: directPhoneBody })
      ).toBeVisible();

      const storedMsgs = await listMessagesForConversationWithAdmin(
        hcAwardedConvo!.id
      );
      const lastStored = storedMsgs.find((m) => m.body === directPhoneBody);
      expect(lastStored?.is_redacted).toBe(false);

      // 7. Attachments (WebP image + PDF) + 300s signed URL download check
      await companyPage.getByTestId('chat-attachment-input').setInputFiles({
        name: 'stage-photo.webp',
        mimeType: 'image/webp',
        buffer: TINY_WEBP_BYTES,
      });
      await expect(
        companyPage.getByTestId('pending-attachment-chip')
      ).toContainText('stage-photo.webp');
      await companyPage.getByTestId('chat-message-input').fill('Stage photo');
      await companyPage.getByTestId('chat-send-btn').click();
      await expect(
        companyPage
          .getByTestId('chat-attachment-link')
          .filter({ hasText: 'stage-photo.webp' })
      ).toBeVisible();

      await companyPage.getByTestId('chat-attachment-input').setInputFiles({
        name: 'floor-plan.pdf',
        mimeType: 'application/pdf',
        buffer: TINY_PDF_BYTES,
      });
      await expect(
        companyPage.getByTestId('pending-attachment-chip')
      ).toContainText('floor-plan.pdf');
      await companyPage.getByTestId('chat-send-btn').click();
      const pdfLink = companyPage
        .getByTestId('chat-attachment-link')
        .filter({ hasText: 'floor-plan.pdf' });
      await expect(pdfLink).toBeVisible();

      const [signedResp, popup] = await Promise.all([
        companyContext.waitForEvent('response', {
          predicate: (res) =>
            res.url().includes('/storage/v1/object/sign/chat-attachments/'),
          timeout: 15_000,
        }),
        companyPage.waitForEvent('popup'),
        pdfLink.click(),
      ]);
      expect(signedResp.status()).toBe(200);
      await popup.close().catch(() => {});

      // 8. Cursor pagination: seed 32 older messages & verify "Load older messages"
      await seedBulkMessagesWithAdmin({
        conversationId: hcAwardedConvo!.id,
        senderId: setup.host.userId,
        count: 32,
        prefix: `OlderHistory-${runId}`,
      });
      await hostPage.reload();
      await expect(
        hostPage.getByTestId('load-older-messages-btn')
      ).toBeVisible();
      await hostPage.getByTestId('load-older-messages-btn').click();
      await expect(
        hostPage
          .getByTestId('chat-bubble-own')
          .filter({ hasText: `OlderHistory-${runId} #01` })
      ).toBeVisible();

      // 9. Leaving thread tears down Realtime channel cleanly -> 0 channels on /notifications
      await hostPage.goto('/notifications');
      await expect
        .poll(async () =>
          hostPage.evaluate(
            () =>
              (
                window as unknown as {
                  __plankoriRealtimeChannelCount?: number;
                }
              ).__plankoriRealtimeChannelCount ?? 0
          )
        )
        .toBe(0);

      // 10. Company-Vendor pre-unlock -> advance funded -> unlocked; cancelled locks thread
      await simulateAdvanceFunded(setup.event.id);
      await vendorPage.goto(`/messages/${cvConvo!.id}`);
      await expect(
        vendorPage.getByTestId('contacts-unlocked-badge')
      ).toBeVisible();

      // Reject shortlisted pre-award bid -> locks hcPreAwardConvo
      await hostClient.client.rpc('shortlist_or_reject_bid', {
        p_bid_id: c2BidId!,
        p_decision: 'rejected',
      });
      await secondCompPage.goto(`/messages/${hcPreAwardConvo!.id}`);
      await expect(
        secondCompPage.getByTestId('thread-locked-badge')
      ).toBeVisible();
      await expect(
        secondCompPage.getByTestId('thread-locked-banner')
      ).toBeVisible();
      await expect(
        secondCompPage.getByTestId('chat-message-input')
      ).toHaveCount(0);
    } finally {
      await hostContext.close();
      await companyContext.close();
      await vendorContext.close();
      await secondCompContext.close();
    }
  });
});
