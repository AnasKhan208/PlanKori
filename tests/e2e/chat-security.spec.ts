import { expect, test } from '@playwright/test';
import { loadDotEnvLocal } from '../../scripts/seed/env';
import { addDaysToDhakaDate, getTodayInDhaka } from '../../src/lib/utils/date';
import {
  createAnonSupabaseTestClient,
  createUserSupabaseTestClient,
  markConversationReadViaClient,
  markNotificationsReadViaClient,
  sendChatMessageViaClient,
  sendRfqViaCompanyClient,
  submitBidViaCompanyClient,
} from './fixtures/supabase-client';
import {
  createTestRunId,
  createThrowawayAwardedCompanySetup,
  createThrowawayVerifiedCompany,
  createThrowawayVerifiedVendor,
  deleteThrowawayTestUsers,
  findConversationByEventAndCompanyWithAdmin,
  getNotificationByIdWithAdmin,
  getVendorCategoryIdBySlugWithAdmin,
  listConversationsForUserWithAdmin,
  listMessagesForConversationWithAdmin,
  publishEventForTestHostWithAdmin,
  resetUserChatRateLimitsWithAdmin,
  seedNotificationWithAdmin,
} from './fixtures/test-users';
import { attachThrowawaySessionCookies } from './helpers/browser-session';

test.describe('S9 Chat & Notifications Security, Privileges & Concurrency Tests', () => {
  const createdUserIds: string[] = [];

  test.afterAll(async () => {
    await deleteThrowawayTestUsers({ userIds: createdUserIds });
  });

  test('D1/D2/D5/D6 security invariants: non-participant isolation, no client DML, spoofed paths blocked, internal email columns/RPCs denied', async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium-desktop',
      'S9 DB/RLS security invariants run once on chromium-desktop.'
    );
    test.setTimeout(120_000);

    const runId = createTestRunId('s9sec');
    const eventDate = addDaysToDhakaDate(getTodayInDhaka(), 20);
    const setup = await createThrowawayAwardedCompanySetup({
      runId,
      labelPrefix: 's9sec',
      eventDate,
      eventTitle: `S9 Security Gala ${runId}`,
    });
    createdUserIds.push(setup.host.userId, setup.company.userId);

    const outsider = await createThrowawayVerifiedCompany({
      email: `e2e.s9sec.out.${runId}@plankori.test`,
      fullName: 'Outsider Owner',
      businessName: `Outsider Co ${runId}`,
    });
    createdUserIds.push(outsider.userId);

    const convo = await findConversationByEventAndCompanyWithAdmin(
      setup.event.id,
      setup.company.companyId
    );
    expect(convo).not.toBeNull();

    const [hostSession, compSession, outsiderSession] = await Promise.all([
      createUserSupabaseTestClient(setup.host.email),
      createUserSupabaseTestClient(setup.company.email),
      createUserSupabaseTestClient(outsider.email),
    ]);
    const anonClient = createAnonSupabaseTestClient();

    // Send a legitimate message so messages exist
    await sendChatMessageViaClient(hostSession.client, {
      conversationId: convo!.id,
      body: 'Confidential coordination note',
    });

    // 1. Non-participant & anon get 0 rows on conversations, participants, messages, my_conversations
    const [outConvo, outParts, outMsgs, outView, anonMsgs] = await Promise.all([
      outsiderSession.client
        .from('conversations')
        .select('id')
        .eq('id', convo!.id),
      outsiderSession.client
        .from('conversation_participants')
        .select('conversation_id')
        .eq('conversation_id', convo!.id),
      outsiderSession.client
        .from('messages')
        .select('id')
        .eq('conversation_id', convo!.id),
      outsiderSession.client
        .from('my_conversations')
        .select('id')
        .eq('id', convo!.id),
      anonClient.from('messages').select('id').eq('conversation_id', convo!.id),
    ]);
    expect(outConvo.data ?? []).toHaveLength(0);
    expect(outParts.data ?? []).toHaveLength(0);
    expect(outMsgs.data ?? []).toHaveLength(0);
    expect(outView.data ?? []).toHaveLength(0);
    expect(anonMsgs.data ?? []).toHaveLength(0);

    // Non-participant opening /messages/[id] in browser gets Not Found
    const outsiderContext = await browser.newContext();
    try {
      await attachThrowawaySessionCookies(outsiderContext, outsider.email);
      const page = await outsiderContext.newPage();
      await page.goto(`/messages/${convo!.id}`);
      await expect(page.getByTestId('message-thread-view')).toHaveCount(0);
    } finally {
      await outsiderContext.close();
    }

    // 2. D1: Direct REST INSERT/UPDATE/DELETE rejected on all 4 tables even by participants
    const [msgIns, msgUpd, msgDel, convoIns, partIns, notifIns, notifUpd] =
      await Promise.all([
        compSession.client.from('messages').insert({
          conversation_id: convo!.id,
          sender_id: null,
          body: 'Fake system bubble',
          is_system_message: true,
          is_redacted: false,
        }),
        compSession.client
          .from('messages')
          .update({ body: 'Tampered' })
          .eq('conversation_id', convo!.id),
        compSession.client
          .from('messages')
          .delete()
          .eq('conversation_id', convo!.id),
        compSession.client.from('conversations').insert({
          type: 'host_company',
          event_id: setup.event.id,
          company_id: setup.company.companyId,
          title: 'Forged thread',
        }),
        outsiderSession.client.from('conversation_participants').insert({
          conversation_id: convo!.id,
          profile_id: outsider.userId,
        }),
        compSession.client.from('notifications').insert({
          recipient_id: setup.company.userId,
          type: 'bid_accepted',
          title: 'Fake',
          body: 'Fake',
        }),
        compSession.client
          .from('notifications')
          .update({ is_read: true })
          .eq('recipient_id', setup.company.userId),
      ]);
    expect(msgIns.error).not.toBeNull();
    expect(msgUpd.error).not.toBeNull();
    expect(msgDel.error).not.toBeNull();
    expect(convoIns.error).not.toBeNull();
    expect(partIns.error).not.toBeNull();
    expect(notifIns.error).not.toBeNull();
    expect(notifUpd.error).not.toBeNull();

    // 3. D5: Non-participant cannot send via RPC; spoofed attachment paths blocked
    const [nonPartSend, otherFolderSend, traversalSend] = await Promise.all([
      sendChatMessageViaClient(outsiderSession.client, {
        conversationId: convo!.id,
        body: 'Intrusion attempt',
      }),
      sendChatMessageViaClient(compSession.client, {
        conversationId: convo!.id,
        body: 'Spoof owner folder',
        attachmentPath: `${convo!.id}/${setup.host.userId}/fake.pdf`,
        attachmentName: 'fake.pdf',
      }),
      sendChatMessageViaClient(compSession.client, {
        conversationId: convo!.id,
        body: 'Traversal path',
        attachmentPath: `${convo!.id}/${setup.company.userId}/../evil.pdf`,
        attachmentName: 'evil.pdf',
      }),
    ]);
    expect(nonPartSend.error?.message).toContain('FORBIDDEN');
    expect(otherFolderSend.error).not.toBeNull();
    expect(traversalSend.error).not.toBeNull();

    // 4. D6: Column-scoped SELECT on notifications allows public columns, denies internal email columns
    await seedNotificationWithAdmin({
      recipientId: setup.company.userId,
      type: 'bid_received',
      title: 'Column test',
      body: 'Public columns ok',
    });

    const [safeSelect, internalAttempts, internalErrorCol, internalEmailedAt] =
      await Promise.all([
        compSession.client
          .from('notifications')
          .select('id, type, title, body, params, action_url, is_read')
          .eq('recipient_id', setup.company.userId),
        compSession.client
          .from('notifications')
          .select('id, email_attempts')
          .eq('recipient_id', setup.company.userId),
        compSession.client
          .from('notifications')
          .select('id, email_last_error')
          .eq('recipient_id', setup.company.userId),
        compSession.client
          .from('notifications')
          .select('id, emailed_at')
          .eq('recipient_id', setup.company.userId),
      ]);
    expect(safeSelect.error).toBeNull();
    expect((safeSelect.data ?? []).length).toBeGreaterThanOrEqual(1);
    expect(internalAttempts.error).not.toBeNull();
    expect(internalErrorCol.error).not.toBeNull();
    expect(internalEmailedAt.error).not.toBeNull();

    // 5. Internal & email service-role RPCs denied to authenticated users
    const [claimRpc, markEmailRpc, createNotifRpc] = await Promise.all([
      compSession.client.rpc('claim_pending_email_notifications', {
        p_limit: 5,
        p_daily_cap: 60,
      }),
      compSession.client.rpc('mark_notification_emailed', {
        p_id: convo!.id,
        p_ok: true,
        p_error: null,
      }),
      // @ts-expect-error internal RPC intentionally not callable by client
      compSession.client.rpc('create_notification', {
        p_recipient_id: setup.company.userId,
        p_type: 'bid_accepted',
        p_title: 'x',
        p_body: 'y',
      }),
    ]);
    expect(claimRpc.error).not.toBeNull();
    expect(markEmailRpc.error).not.toBeNull();
    expect(createNotifRpc.error).not.toBeNull();
  });

  test('S9 concurrency invariants: parallel sends, concurrent mark-read + send, trigger idempotency, and concurrent dispatch-emails zero duplicate send', async ({
    request,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium-desktop',
      'S9 concurrency tests run once on chromium-desktop.'
    );
    test.setTimeout(120_000);

    const runId = createTestRunId('s9conc');
    const eventDate = addDaysToDhakaDate(getTodayInDhaka(), 22);
    const setup = await createThrowawayAwardedCompanySetup({
      runId,
      labelPrefix: 's9conc',
      eventDate,
      eventTitle: `S9 Concurrency Gala ${runId}`,
    });
    createdUserIds.push(setup.host.userId, setup.company.userId);

    const convo = await findConversationByEventAndCompanyWithAdmin(
      setup.event.id,
      setup.company.companyId
    );
    expect(convo).not.toBeNull();

    const [hostSession, compSession] = await Promise.all([
      createUserSupabaseTestClient(setup.host.email),
      createUserSupabaseTestClient(setup.company.email),
    ]);

    // 1. Concurrent sends in same conversation
    const [sendA, sendB] = await Promise.all([
      sendChatMessageViaClient(hostSession.client, {
        conversationId: convo!.id,
        body: `Concurrent host msg ${runId}`,
      }),
      sendChatMessageViaClient(compSession.client, {
        conversationId: convo!.id,
        body: `Concurrent comp msg ${runId}`,
      }),
    ]);
    expect(sendA.error).toBeNull();
    expect(sendB.error).toBeNull();

    // 2. Concurrent send + mark_conversation_read + mark_notifications_read
    const [sendC, markConvo, markNotifs] = await Promise.all([
      sendChatMessageViaClient(hostSession.client, {
        conversationId: convo!.id,
        body: `Concurrent read race msg ${runId}`,
      }),
      markConversationReadViaClient(compSession.client, convo!.id),
      markNotificationsReadViaClient(compSession.client, null),
    ]);
    expect(sendC.error).toBeNull();
    expect(markConvo.error).toBeNull();
    expect(markNotifs.error).toBeNull();

    const allMsgs = await listMessagesForConversationWithAdmin(convo!.id);
    const bodyList = allMsgs.map((m) => m.body);
    expect(bodyList).toContain(`Concurrent host msg ${runId}`);
    expect(bodyList).toContain(`Concurrent comp msg ${runId}`);
    expect(bodyList).toContain(`Concurrent read race msg ${runId}`);

    const biddingDeadlineIso = new Date(
      Date.now() + 5 * 24 * 3600_000
    ).toISOString();
    const validUntilIso = new Date(
      Date.now() + 7 * 24 * 3600_000
    ).toISOString();

    // 3. Concurrent shortlist / trigger idempotency -> exactly 1 host_company convo
    const [extraHostEvent, extraComp, catVendor] = await Promise.all([
      publishEventForTestHostWithAdmin({
        hostId: setup.host.userId,
        title: `Concurrency Bid Event ${runId}`,
        eventDate,
        biddingDeadline: biddingDeadlineIso,
      }),
      createThrowawayVerifiedCompany({
        email: `e2e.s9conc.c2.${runId}@plankori.test`,
        fullName: 'Conc Company Two',
        businessName: `Conc Two ${runId}`,
        planCode: 'company_pro',
      }),
      getVendorCategoryIdBySlugWithAdmin('catering'),
    ]);
    createdUserIds.push(extraComp.userId);
    const extraCompSession = await createUserSupabaseTestClient(extraComp.email);
    const { data: bidId, error: bidErr } = await submitBidViaCompanyClient(
      extraCompSession.client,
      {
        eventId: extraHostEvent.id,
        proposedAmount: 180_000,
        validUntilIso,
      }
    );
    expect(bidErr).toBeNull();
    expect(bidId).toBeTruthy();

    await Promise.all([
      hostSession.client.rpc('shortlist_or_reject_bid', {
        p_bid_id: bidId!,
        p_decision: 'shortlisted',
      }),
      hostSession.client.rpc('shortlist_or_reject_bid', {
        p_bid_id: bidId!,
        p_decision: 'shortlisted',
      }),
    ]);

    const extraConvo = await findConversationByEventAndCompanyWithAdmin(
      extraHostEvent.id,
      extraComp.companyId
    );
    expect(extraConvo).not.toBeNull();
    const extraCompConvos = (
      await listConversationsForUserWithAdmin(extraComp.userId)
    ).filter((c) => c.event_id === extraHostEvent.id);
    expect(extraCompConvos).toHaveLength(1);

    // 4. Concurrent dispatch-emails calls -> atomic lease prevents duplicate send
    const vendorName = `Conc Vendor ${runId}`;
    const vendor = await createThrowawayVerifiedVendor({
      email: `e2e.s9conc.vend.${runId}@plankori.test`,
      fullName: 'Conc Vendor',
      businessName: vendorName,
      primaryCategorySlug: 'catering',
    });
    createdUserIds.push(vendor.userId);

    // Create RFQ to confirm clean company_vendor creation alongside concurrent tests
    await sendRfqViaCompanyClient(compSession.client, {
      eventId: setup.event.id,
      vendorId: vendor.vendorId,
      categoryId: catVendor,
      title: `Conc RFQ ${runId}`,
      requirements: 'Concurrency test catering scope for 100 guests.',
      serviceDate: eventDate,
      guestOrUnitCount: 100,
      targetBudget: 40_000,
      deliveryLocation: 'Dhaka',
      responseDeadlineIso: validUntilIso,
    });

    loadDotEnvLocal();
    const cronSecret =
      process.env.CRON_SECRET?.trim() ||
      's9-e2e-test-cron-secret-32-chars-min';
    const criticalNotif = await seedNotificationWithAdmin({
      recipientId: vendor.userId,
      type: 'verification_updated',
      title: 'Unique Concurrent Email Check',
      body: 'Should be claimed and marked once.',
      actionUrl: '/vendor/profile',
      params: { entityName: vendorName, status: 'verified' },
      emailRequired: true,
      emailSent: false,
    });

    const dispatchResults = await Promise.all([
      request.post('/api/internal/dispatch-emails', {
        headers: { Authorization: `Bearer ${cronSecret}` },
      }),
      request.post('/api/internal/dispatch-emails', {
        headers: { Authorization: `Bearer ${cronSecret}` },
      }),
      request.post('/api/internal/dispatch-emails', {
        headers: { Authorization: `Bearer ${cronSecret}` },
      }),
    ]);
    for (const r of dispatchResults) {
      expect(r.status()).toBe(200);
    }
    const finalRow = await getNotificationByIdWithAdmin(criticalNotif.id);
    expect(finalRow?.email_sent).toBe(true);

    await resetUserChatRateLimitsWithAdmin(setup.host.userId);
    await resetUserChatRateLimitsWithAdmin(setup.company.userId);
  });
});
