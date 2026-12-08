import { expect, test } from '@playwright/test';
import { generateSolidPngBuffer } from '../../scripts/seed/png';
import {
  addDaysToDhakaDate,
  dhakaLocalDateTimeToIso,
  getCurrentMonthStartInDhaka,
  getTodayInDhaka,
} from '../../src/lib/utils/date';
import { CONTACT_REDACTION_PLACEHOLDER } from '../../src/lib/utils/sanitize';
import {
  createAnonSupabaseTestClient,
  createUserSupabaseTestClient,
  getPublicSupabaseTestConfig,
} from './fixtures/supabase-client';
import {
  buildTestEmail,
  createTestRunId,
  createThrowawayTestUser,
  createThrowawayVerifiedCompany,
  deleteThrowawayTestUsers,
  publishEventForTestHostWithAdmin,
  readBidByIdWithAdmin,
  readEventByIdWithAdmin,
  readSubscriptionUsageWithAdmin,
  seedEventAttachmentForTestUserWithAdmin,
  seedEventForTestUserWithAdmin,
  setEventBiddingDeadlineWithAdmin,
  setSubscriptionUsageWithAdmin,
  updateBidStatusWithAdmin,
  type ThrowawayTestUser,
  type ThrowawayVerifiedCompany,
} from './fixtures/test-users';

const VALID_PKG = [
  {
    title: 'Main Stage & Floral Design',
    description: 'Includes backdrop and lighting',
    quantity: 1,
    unit_price: 450000,
  },
];
const VALID_TL = [
  {
    title: 'Site Inspection',
    due_date: '2027-01-15',
    notes: 'Meet venue manager',
  },
];
const VALID_COVER =
  'Full-service Dhaka event agency proposal covering decor, lighting, catering supervision, and hospitality.';

test.describe('S4 Bidding API, RLS, Column Privilege, Redaction & Concurrency Security Suite', () => {
  const createdUserIds: string[] = [];
  let hostUser: ThrowawayTestUser;
  let compA: ThrowawayVerifiedCompany;
  let compB: ThrowawayVerifiedCompany;
  let compUnverified: ThrowawayTestUser;
  let compConcurrentFree: ThrowawayVerifiedCompany;
  let compDupFree: ThrowawayVerifiedCompany;

  let openEventId = '';
  let draftEventId = '';
  let inviteOnlyEventId = '';
  let expiredEventId = '';
  let openAttachmentPath = '';
  let draftAttachmentPath = '';
  let validUntilIso = '';

  test.beforeAll(async ({}, workerInfo) => {
    const runId = createTestRunId(`bidsec-${workerInfo.project.name}`);
    const todayDhaka = getTodayInDhaka();
    const eventDate = addDaysToDhakaDate(todayDhaka, 60);
    const deadlineIso = dhakaLocalDateTimeToIso(
      addDaysToDhakaDate(todayDhaka, 30),
      '18:00'
    )!;
    validUntilIso = dhakaLocalDateTimeToIso(
      addDaysToDhakaDate(todayDhaka, 37),
      '18:00'
    )!;

    hostUser = await createThrowawayTestUser({
      email: buildTestEmail('bidsec.host', runId),
      role: 'host',
      fullName: 'Bid Security Host',
    });
    createdUserIds.push(hostUser.userId);

    compA = await createThrowawayVerifiedCompany({
      email: buildTestEmail('bidsec.compa', runId),
      fullName: 'Verified Comp A',
      businessName: `Comp A ${runId}`,
      planCode: 'company_pro',
    });
    createdUserIds.push(compA.userId);

    compB = await createThrowawayVerifiedCompany({
      email: buildTestEmail('bidsec.compb', runId),
      fullName: 'Verified Comp B',
      businessName: `Comp B ${runId}`,
      planCode: 'company_pro',
    });
    createdUserIds.push(compB.userId);

    compUnverified = await createThrowawayTestUser({
      email: buildTestEmail('bidsec.unv', runId),
      role: 'company',
      fullName: 'Unverified Comp',
      businessName: `Unv Comp ${runId}`,
    });
    createdUserIds.push(compUnverified.userId);

    compConcurrentFree = await createThrowawayVerifiedCompany({
      email: buildTestEmail('bidsec.conc', runId),
      fullName: 'Concurrent Pro Comp',
      businessName: `Conc Pro ${runId}`,
      planCode: 'company_pro',
    });
    createdUserIds.push(compConcurrentFree.userId);

    compDupFree = await createThrowawayVerifiedCompany({
      email: buildTestEmail('bidsec.dup', runId),
      fullName: 'Duplicate Pro Comp',
      businessName: `Dup Pro ${runId}`,
      planCode: 'company_pro',
    });
    createdUserIds.push(compDupFree.userId);

    const openEvt = await publishEventForTestHostWithAdmin({
      hostId: hostUser.userId,
      title: `Open Sec Event ${runId}`,
      eventDate,
      biddingDeadline: deadlineIso,
      addressLine: 'SECRET_SECURITY_ADDRESS_LINE_999',
    });
    openEventId = openEvt.id;

    const draftEvt = await seedEventForTestUserWithAdmin({
      hostId: hostUser.userId,
      title: `Draft Sec Event ${runId}`,
      eventDate,
      biddingDeadline: deadlineIso,
      status: 'draft',
    });
    draftEventId = draftEvt.id;

    const invEvt = await publishEventForTestHostWithAdmin({
      hostId: hostUser.userId,
      title: `Invite Sec Event ${runId}`,
      eventDate,
      biddingDeadline: deadlineIso,
      isInviteOnly: true,
    });
    inviteOnlyEventId = invEvt.id;

    const expEvt = await publishEventForTestHostWithAdmin({
      hostId: hostUser.userId,
      title: `Expired Sec Event ${runId}`,
      eventDate,
      biddingDeadline: new Date(Date.now() - 3600_000).toISOString(),
    });
    expiredEventId = expEvt.id;

    const [openAtt, draftAtt] = await Promise.all([
      seedEventAttachmentForTestUserWithAdmin({
        hostId: hostUser.userId,
        eventId: openEventId,
        fileName: 'open-moodboard.png',
        content: generateSolidPngBuffer(32, 32, [15, 118, 110]),
        mimeType: 'image/png',
      }),
      seedEventAttachmentForTestUserWithAdmin({
        hostId: hostUser.userId,
        eventId: draftEventId,
        fileName: 'draft-secret.png',
        content: generateSolidPngBuffer(32, 32, [217, 119, 6]),
        mimeType: 'image/png',
      }),
    ]);
    openAttachmentPath = openAtt.filePath;
    draftAttachmentPath = draftAtt.filePath;
  });

  test.afterAll(async () => {
    await deleteThrowawayTestUsers({ userIds: createdUserIds });
  });

  test('D1/D4: company_open_events masks host_id/address_line, hides from anon/unverified/host, and events base table returns 0 rows to companies', async () => {
    const anonClient = createAnonSupabaseTestClient();
    const { client: unvClient } = await createUserSupabaseTestClient(
      compUnverified.email
    );
    const { client: hostClient } = await createUserSupabaseTestClient(
      hostUser.email
    );
    const { client: compAClient } = await createUserSupabaseTestClient(
      compA.email
    );

    const [anonView, unvView, hostView, compBaseEvents, compView] =
      await Promise.all([
        anonClient.from('company_open_events').select('id').limit(5),
        unvClient.from('company_open_events').select('id').limit(5),
        hostClient.from('company_open_events').select('id').limit(5),
        compAClient.from('events').select('id').eq('id', openEventId),
        compAClient
          .from('company_open_events')
          .select('*')
          .in('id', [
            openEventId,
            draftEventId,
            inviteOnlyEventId,
            expiredEventId,
          ]),
      ]);

    expect(anonView.error).not.toBeNull();
    expect(unvView.data ?? []).toHaveLength(0);
    expect(hostView.data ?? []).toHaveLength(0);
    expect(compBaseEvents.data ?? []).toHaveLength(0);

    expect(compView.error).toBeNull();
    expect(compView.data).toHaveLength(1);
    const row = compView.data![0] as Record<string, unknown>;
    expect(row.id).toBe(openEventId);
    expect('host_id' in row).toBe(false);
    expect('address_line' in row).toBe(false);

    // Attachment isolation: verified company reads open event attachment, not draft
    const [openAttRes, draftAttRes, openSign, draftSign] = await Promise.all([
      compAClient
        .from('event_attachments')
        .select('id, file_path')
        .eq('event_id', openEventId),
      compAClient
        .from('event_attachments')
        .select('id, file_path')
        .eq('event_id', draftEventId),
      compAClient.storage
        .from('event-attachments')
        .createSignedUrl(openAttachmentPath, 60),
      compAClient.storage
        .from('event-attachments')
        .createSignedUrl(draftAttachmentPath, 60),
    ]);

    expect(openAttRes.data).toHaveLength(1);
    expect(draftAttRes.data ?? []).toHaveLength(0);
    expect(openSign.error).toBeNull();
    expect(openSign.data?.signedUrl).toBeTruthy();
    expect(draftSign.error).not.toBeNull();
  });

  test('D1/D2/D3: direct REST DML & host_notes denied; competitor isolated; redaction enforced in DB; update/withdraw/shortlist & host edit lock enforced', async () => {
    const { supabaseUrl, supabaseAnonKey } = getPublicSupabaseTestConfig();
    const { client: unvClient } = await createUserSupabaseTestClient(
      compUnverified.email
    );
    const { client: compAClient, accessToken: compAToken } =
      await createUserSupabaseTestClient(compA.email);
    const { client: compBClient } = await createUserSupabaseTestClient(
      compB.email
    );
    const { client: hostClient, accessToken: hostToken } =
      await createUserSupabaseTestClient(hostUser.email);

    // Unverified company blocked with VERIFICATION_REQUIRED
    const unvSubmit = await unvClient.rpc('submit_bid', {
      p_event_id: openEventId,
      p_proposed_amount: 500000,
      p_cover_letter: VALID_COVER,
      p_package_details: VALID_PKG,
      p_proposed_timeline: VALID_TL,
      p_valid_until: validUntilIso,
    });
    expect(unvSubmit.error?.message ?? '').toContain('VERIFICATION_REQUIRED');

    // Draft / invite-only / expired events rejected
    for (const badId of [draftEventId, inviteOnlyEventId, expiredEventId]) {
      const badRes = await compAClient.rpc('submit_bid', {
        p_event_id: badId,
        p_proposed_amount: 500000,
        p_cover_letter: VALID_COVER,
        p_package_details: VALID_PKG,
        p_proposed_timeline: VALID_TL,
        p_valid_until: validUntilIso,
      });
      expect(badRes.error?.message ?? '').toContain('INVALID_STATE_TRANSITION');
    }

    // Verified Company A submits bid with contact details & false-positive BDT
    const { data: bidId, error: submitErr } = await compAClient.rpc(
      'submit_bid',
      {
        p_event_id: openEventId,
        p_proposed_amount: 600000,
        p_cover_letter:
          'Budget ৳ 12,50,000 for 450 guests. Call +880 1711-223344 or ০১৮১৯১২৩৪৫৬ or mail ops@utsab.bd.',
        p_package_details: [
          {
            title: 'Stage Decor https://wa.me/8801711223344',
            description: 'See t.me/utsab_bd for renders',
            quantity: 1,
            unit_price: 600000,
          },
        ],
        p_proposed_timeline: VALID_TL,
        p_valid_until: validUntilIso,
      }
    );
    expect(submitErr).toBeNull();
    expect(bidId).toBeTruthy();

    // Stored row has contacts redacted while BDT & guest count stay intact
    const stored = await readBidByIdWithAdmin(bidId!);
    expect(stored?.cover_letter).toContain('৳ 12,50,000');
    expect(stored?.cover_letter).toContain('450 guests');
    expect(stored?.cover_letter).toContain(CONTACT_REDACTION_PLACEHOLDER);
    expect(stored?.cover_letter).not.toContain('1711-223344');
    expect(stored?.cover_letter).not.toContain('০১৮১৯১২৩৪৫৬');
    expect(stored?.cover_letter).not.toContain('ops@utsab.bd');

    // Company B sees 0 rows of Company A's bid; Host sees 1 row (explicit columns)
    const [compBRead, hostRead] = await Promise.all([
      compBClient
        .from('bids')
        .select('id, proposed_amount')
        .eq('id', bidId!),
      hostClient
        .from('bids')
        .select('id, proposed_amount, status')
        .eq('event_id', openEventId),
    ]);
    expect(compBRead.data ?? []).toHaveLength(0);
    expect(hostRead.data).toHaveLength(1);

    // Selecting host_notes is denied with permission error for both company and host
    const [compNotesRes, hostNotesRes] = await Promise.all([
      fetch(`${supabaseUrl}/rest/v1/bids?select=host_notes&id=eq.${bidId}`, {
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${compAToken}`,
        },
      }),
      fetch(`${supabaseUrl}/rest/v1/bids?select=host_notes&id=eq.${bidId}`, {
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${hostToken}`,
        },
      }),
    ]);
    expect(compNotesRes.ok).toBe(false);
    expect(hostNotesRes.ok).toBe(false);

    // Direct REST POST / PATCH / DELETE on bids are denied
    const [directPost, directPatch, directDelete] = await Promise.all([
      fetch(`${supabaseUrl}/rest/v1/bids`, {
        method: 'POST',
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${compAToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          event_id: draftEventId,
          company_id: compA.companyId,
          proposed_amount: 100000,
          cover_letter: VALID_COVER,
          valid_until: validUntilIso,
        }),
      }),
      fetch(`${supabaseUrl}/rest/v1/bids?id=eq.${bidId}`, {
        method: 'PATCH',
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${compAToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ status: 'accepted' }),
      }),
      fetch(`${supabaseUrl}/rest/v1/bids?id=eq.${bidId}`, {
        method: 'DELETE',
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${compAToken}`,
        },
      }),
    ]);
    expect(directPost.ok).toBe(false);
    expect(directPatch.ok).toBe(false);
    expect(directDelete.ok).toBe(false);

    // D6: Host cannot edit published event while active bid exists
    const hostPatchRes = await fetch(
      `${supabaseUrl}/rest/v1/events?id=eq.${openEventId}`,
      {
        method: 'PATCH',
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${hostToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ title: 'Should Be Blocked By Active Bid' }),
      }
    );
    expect(hostPatchRes.ok).toBe(false);

    // Simulate shortlisting -> update_bid must fail
    await updateBidStatusWithAdmin(bidId!, 'shortlisted');
    const shortUpd = await compAClient.rpc('update_bid', {
      p_bid_id: bidId!,
      p_proposed_amount: 610000,
      p_cover_letter: VALID_COVER,
      p_package_details: VALID_PKG,
      p_proposed_timeline: VALID_TL,
      p_valid_until: validUntilIso,
    });
    expect(shortUpd.error?.message ?? '').toContain('INVALID_STATE_TRANSITION');

    // Host cancels event -> shortlisted bid expires atomically
    const cancelRes = await hostClient.rpc('cancel_event', {
      p_event_id: openEventId,
      p_reason: 'Testing atomic bid expiration on cancel_event',
    });
    expect(cancelRes.error).toBeNull();
    expect(cancelRes.data).toBe('cancelled');

    const bidAfterCancel = await readBidByIdWithAdmin(bidId!);
    const evtAfterCancel = await readEventByIdWithAdmin(openEventId);
    expect(evtAfterCancel?.status).toBe('cancelled');
    expect(bidAfterCancel?.status).toBe('expired');

    // Company B submits a bid on a fresh event, tests withdraw (no refund + re-bid blocked) & deadline update lock
    const todayDhaka = getTodayInDhaka();
    const freshEvt = await publishEventForTestHostWithAdmin({
      hostId: hostUser.userId,
      title: `Withdraw & Deadline Event ${Date.now()}`,
      eventDate: addDaysToDhakaDate(todayDhaka, 60),
      biddingDeadline: dhakaLocalDateTimeToIso(
        addDaysToDhakaDate(todayDhaka, 30),
        '18:00'
      )!,
    });
    const { data: compBBidId } = await compBClient.rpc('submit_bid', {
      p_event_id: freshEvt.id,
      p_proposed_amount: 450000,
      p_cover_letter: VALID_COVER,
      p_package_details: VALID_PKG,
      p_proposed_timeline: VALID_TL,
      p_valid_until: validUntilIso,
    });
    expect(compBBidId).toBeTruthy();

    // Pass deadline -> update_bid fails
    await setEventBiddingDeadlineWithAdmin(
      freshEvt.id,
      new Date(Date.now() - 60_000).toISOString()
    );
    const deadUpd = await compBClient.rpc('update_bid', {
      p_bid_id: compBBidId!,
      p_proposed_amount: 460000,
      p_cover_letter: VALID_COVER,
      p_package_details: VALID_PKG,
      p_proposed_timeline: VALID_TL,
      p_valid_until: validUntilIso,
    });
    expect(deadUpd.error?.message ?? '').toContain('INVALID_STATE_TRANSITION');

    // Withdraw succeeds, does NOT refund quota, and re-creating returns DUPLICATE_BID
    const usageBeforeWd = await readSubscriptionUsageWithAdmin(
      compB.userId,
      getCurrentMonthStartInDhaka()
    );
    const wdRes = await compBClient.rpc('withdraw_bid', {
      p_bid_id: compBBidId!,
    });
    expect(wdRes.error).toBeNull();
    expect(wdRes.data).toBe('withdrawn');

    const usageAfterWd = await readSubscriptionUsageWithAdmin(
      compB.userId,
      getCurrentMonthStartInDhaka()
    );
    expect(usageAfterWd?.bids_submitted_count).toBe(
      usageBeforeWd?.bids_submitted_count
    );

    // Restore future deadline to prove withdrawn row still blocks re-bidding
    await setEventBiddingDeadlineWithAdmin(
      freshEvt.id,
      dhakaLocalDateTimeToIso(addDaysToDhakaDate(todayDhaka, 30), '18:00')!
    );
    const rebidRes = await compBClient.rpc('submit_bid', {
      p_event_id: freshEvt.id,
      p_proposed_amount: 470000,
      p_cover_letter: VALID_COVER,
      p_package_details: VALID_PKG,
      p_proposed_timeline: VALID_TL,
      p_valid_until: validUntilIso,
    });
    expect(rebidRes.error?.message ?? '').toContain('DUPLICATE_BID');
  });

  test('CONCURRENCY: 5 parallel submit_bid calls from 97/100 on company_pro allow 3 and reject 2 with QUOTA_EXCEEDED; 2 parallel calls on same event allow 1 and reject 1 with DUPLICATE_BID', async () => {
    const todayDhaka = getTodayInDhaka();
    const eventDate = addDaysToDhakaDate(todayDhaka, 60);
    const deadlineIso = dhakaLocalDateTimeToIso(
      addDaysToDhakaDate(todayDhaka, 30),
      '18:00'
    )!;

    const fiveEvents = await Promise.all(
      [1, 2, 3, 4, 5].map((idx) =>
        publishEventForTestHostWithAdmin({
          hostId: hostUser.userId,
          title: `Parallel Quota Event #${idx} ${Date.now()}`,
          eventDate: addDaysToDhakaDate(todayDhaka, 60 + idx),
          biddingDeadline: deadlineIso,
        })
      )
    );

    const { client: concClient } = await createUserSupabaseTestClient(
      compConcurrentFree.email
    );

    await setSubscriptionUsageWithAdmin(compConcurrentFree.userId, {
      bids_submitted_count: 97,
    });

    const quotaResults = await Promise.all(
      fiveEvents.map((evt) =>
        concClient.rpc('submit_bid', {
          p_event_id: evt.id,
          p_proposed_amount: 450000,
          p_cover_letter: VALID_COVER,
          p_package_details: VALID_PKG,
          p_proposed_timeline: VALID_TL,
          p_valid_until: validUntilIso,
        })
      )
    );

    const quotaSucceeded = quotaResults.filter((r) => !r.error && Boolean(r.data));
    const quotaRejected = quotaResults.filter((r) =>
      (r.error?.message ?? '').includes('QUOTA_EXCEEDED')
    );

    expect(quotaSucceeded).toHaveLength(3);
    expect(quotaRejected).toHaveLength(2);

    const concUsage = await readSubscriptionUsageWithAdmin(
      compConcurrentFree.userId,
      getCurrentMonthStartInDhaka()
    );
    expect(concUsage?.bids_submitted_count).toBe(100);

    // Parallel duplicate test on the same event
    const sameEvent = await publishEventForTestHostWithAdmin({
      hostId: hostUser.userId,
      title: `Parallel Duplicate Event ${Date.now()}`,
      eventDate,
      biddingDeadline: deadlineIso,
    });

    const { client: dupClient } = await createUserSupabaseTestClient(
      compDupFree.email
    );

    const [dup1, dup2] = await Promise.all([
      dupClient.rpc('submit_bid', {
        p_event_id: sameEvent.id,
        p_proposed_amount: 450000,
        p_cover_letter: VALID_COVER,
        p_package_details: VALID_PKG,
        p_proposed_timeline: VALID_TL,
        p_valid_until: validUntilIso,
      }),
      dupClient.rpc('submit_bid', {
        p_event_id: sameEvent.id,
        p_proposed_amount: 450000,
        p_cover_letter: VALID_COVER,
        p_package_details: VALID_PKG,
        p_proposed_timeline: VALID_TL,
        p_valid_until: validUntilIso,
      }),
    ]);

    const dupOkCount = [dup1, dup2].filter(
      (r) => !r.error && Boolean(r.data)
    ).length;
    const dupErrCount = [dup1, dup2].filter((r) =>
      (r.error?.message ?? '').includes('DUPLICATE_BID')
    ).length;

    expect(dupOkCount).toBe(1);
    expect(dupErrCount).toBe(1);

    const dupUsage = await readSubscriptionUsageWithAdmin(
      compDupFree.userId,
      getCurrentMonthStartInDhaka()
    );
    expect(dupUsage?.bids_submitted_count).toBe(1);
  });
});
