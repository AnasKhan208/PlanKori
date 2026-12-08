import { expect, test } from '@playwright/test';
import { generateSolidPngBuffer } from '../../scripts/seed/png';
import {
  addDaysToDhakaDate,
  dhakaLocalDateTimeToIso,
  getTodayInDhaka,
} from '../../src/lib/utils/date';
import {
  createAnonSupabaseTestClient,
  createUserSupabaseTestClient,
  getPublicSupabaseTestConfig,
} from './fixtures/supabase-client';
import {
  buildTestEmail,
  createTestRunId,
  createThrowawayTestUser,
  deleteThrowawayTestUsers,
  readEventByIdWithAdmin,
  seedEventAttachmentForTestUserWithAdmin,
  seedEventForTestUserWithAdmin,
  type ThrowawayTestUser,
} from './fixtures/test-users';

test.describe('S3 Events API, RLS, Column Privilege & Concurrency Security Suite', () => {
  const createdUserIds: string[] = [];
  let hostA: ThrowawayTestUser;
  let hostB: ThrowawayTestUser;
  let hostConcurrent: ThrowawayTestUser;
  let hostADraftId = '';
  let hostAPublishedId = '';
  let hostAAttachmentPath = '';

  test.beforeAll(async ({}, workerInfo) => {
    const runId = createTestRunId(`evsec-${workerInfo.project.name}`);
    const todayDhaka = getTodayInDhaka();
    const eventDate = addDaysToDhakaDate(todayDhaka, 60);
    const deadlineIso = dhakaLocalDateTimeToIso(
      addDaysToDhakaDate(todayDhaka, 30),
      '18:00'
    )!;

    hostA = await createThrowawayTestUser({
      email: buildTestEmail('evsec.hosta', runId),
      role: 'host',
      fullName: 'Security Host A',
    });
    createdUserIds.push(hostA.userId);

    hostB = await createThrowawayTestUser({
      email: buildTestEmail('evsec.hostb', runId),
      role: 'host',
      fullName: 'Security Host B',
    });
    createdUserIds.push(hostB.userId);

    hostConcurrent = await createThrowawayTestUser({
      email: buildTestEmail('evsec.conc', runId),
      role: 'host',
      fullName: 'Concurrency Host Free',
    });
    createdUserIds.push(hostConcurrent.userId);

    const draftA = await seedEventForTestUserWithAdmin({
      hostId: hostA.userId,
      title: `Host A Security Draft ${runId}`,
      eventDate,
      biddingDeadline: deadlineIso,
      status: 'draft',
    });
    hostADraftId = draftA.id;

    const pubA = await seedEventForTestUserWithAdmin({
      hostId: hostA.userId,
      title: `Host A Security Published ${runId}`,
      eventDate,
      biddingDeadline: deadlineIso,
      status: 'published',
    });
    hostAPublishedId = pubA.id;

    const seededAtt = await seedEventAttachmentForTestUserWithAdmin({
      hostId: hostA.userId,
      eventId: hostADraftId,
      fileName: 'secret-floorplan.png',
      content: generateSolidPngBuffer(64, 64, [15, 118, 110]),
      mimeType: 'image/png',
    });
    hostAAttachmentPath = seededAtt.filePath;
  });

  test.afterAll(async () => {
    await deleteThrowawayTestUsers({ userIds: createdUserIds });
  });

  test('direct REST PATCH of status, is_invite_only, awarded_company_id, deleted_at, and DELETE are denied (D1)', async () => {
    const { supabaseUrl, supabaseAnonKey } = getPublicSupabaseTestConfig();
    const { accessToken } = await createUserSupabaseTestClient(hostA.email);

    const blockedPayloads: Array<Record<string, unknown>> = [
      { status: 'published' },
      { is_invite_only: true },
      { awarded_company_id: '00000000-0000-4000-8000-000000000999' },
      { deleted_at: new Date().toISOString() },
    ];

    for (const payload of blockedPayloads) {
      const res = await fetch(
        `${supabaseUrl}/rest/v1/events?id=eq.${hostADraftId}`,
        {
          method: 'PATCH',
          headers: {
            apikey: supabaseAnonKey,
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
          },
          body: JSON.stringify(payload),
        }
      );
      expect(res.ok).toBe(false);
    }

    // Direct DELETE on events is denied by column/table privilege
    const deleteRes = await fetch(
      `${supabaseUrl}/rest/v1/events?id=eq.${hostADraftId}`,
      {
        method: 'DELETE',
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );
    expect(deleteRes.ok).toBe(false);

    const after = await readEventByIdWithAdmin(hostADraftId);
    expect(after?.status).toBe('draft');
    expect(after?.is_invite_only).toBe(false);
    expect(after?.deleted_at).toBeNull();
  });

  test('direct REST INSERT with status published is denied (D1)', async () => {
    const { supabaseUrl, supabaseAnonKey } = getPublicSupabaseTestConfig();
    const { accessToken } = await createUserSupabaseTestClient(hostA.email);
    const existing = await readEventByIdWithAdmin(hostADraftId);
    expect(existing).not.toBeNull();

    const insertRes = await fetch(`${supabaseUrl}/rest/v1/events`, {
      method: 'POST',
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      },
      body: JSON.stringify({
        host_id: hostA.userId,
        category_id: existing!.category_id,
        title: 'Direct Published Bypass Probe',
        description:
          'Attempting to insert directly with published status via PostgREST.',
        event_date: existing!.event_date,
        division: 'Dhaka',
        district: 'Dhaka',
        guest_count: 100,
        budget_min: 100000,
        budget_max: 200000,
        bidding_deadline: existing!.bidding_deadline,
        status: 'published',
      }),
    });

    expect(insertRes.ok).toBe(false);
  });

  test('published event rejects budget/date REST updates while title update succeeds (D5)', async () => {
    const { supabaseUrl, supabaseAnonKey } = getPublicSupabaseTestConfig();
    const { accessToken } = await createUserSupabaseTestClient(hostA.email);

    const lockedBudgetRes = await fetch(
      `${supabaseUrl}/rest/v1/events?id=eq.${hostAPublishedId}`,
      {
        method: 'PATCH',
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ budget_max: 999999 }),
      }
    );
    expect(lockedBudgetRes.ok).toBe(false);

    const titleRes = await fetch(
      `${supabaseUrl}/rest/v1/events?id=eq.${hostAPublishedId}`,
      {
        method: 'PATCH',
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ title: 'Host A Published Title Updated' }),
      }
    );
    expect(titleRes.ok).toBe(true);

    const updated = await readEventByIdWithAdmin(hostAPublishedId);
    expect(updated?.title).toBe('Host A Published Title Updated');
  });

  test('consume_monthly_quota RPC is denied for anon and authenticated callers (D2)', async () => {
    const anonClient = createAnonSupabaseTestClient();
    const { client: authClient } = await createUserSupabaseTestClient(
      hostA.email
    );

    const [anonRes, authRes] = await Promise.all([
      anonClient.rpc('consume_monthly_quota', {
        p_user_id: hostA.userId,
        p_quota_type: 'event',
      }),
      authClient.rpc('consume_monthly_quota', {
        p_user_id: hostB.userId,
        p_quota_type: 'event',
      }),
    ]);

    expect(anonRes.error).not.toBeNull();
    expect(authRes.error).not.toBeNull();
  });

  test('host B sees 0 rows of host A events & attachments and cannot download attachment (D4/D7)', async () => {
    const { client: hostBClient } = await createUserSupabaseTestClient(
      hostB.email
    );

    const [eventsRes, attRes, downloadRes, signRes] = await Promise.all([
      hostBClient.from('events').select('*').eq('host_id', hostA.userId),
      hostBClient
        .from('event_attachments')
        .select('*')
        .eq('event_id', hostADraftId),
      hostBClient.storage
        .from('event-attachments')
        .download(hostAAttachmentPath),
      hostBClient.storage
        .from('event-attachments')
        .createSignedUrl(hostAAttachmentPath, 60),
    ]);

    expect(eventsRes.error).toBeNull();
    expect(eventsRes.data ?? []).toHaveLength(0);
    expect(attRes.error).toBeNull();
    expect(attRes.data ?? []).toHaveLength(0);
    expect(downloadRes.data).toBeNull();
    expect(downloadRes.error).not.toBeNull();
    expect(signRes.data).toBeNull();
    expect(signRes.error).not.toBeNull();
  });

  test('host_free can toggle invite-only via set_event_invite_only RPC (D5/S10)', async () => {
    const { client: hostAClient } = await createUserSupabaseTestClient(
      hostA.email
    );

    const { data: enableData, error: enableErr } = await hostAClient.rpc(
      'set_event_invite_only',
      {
        p_event_id: hostADraftId,
        p_value: true,
      }
    );

    expect(enableErr).toBeNull();
    expect(enableData).toBe(true);

    // Revert to public draft for downstream publish tests
    const { data: revertData, error: revertErr } = await hostAClient.rpc(
      'set_event_invite_only',
      {
        p_event_id: hostADraftId,
        p_value: false,
      }
    );
    expect(revertErr).toBeNull();
    expect(revertData).toBe(false);
  });

  test('CONCURRENCY: 4 parallel publish_event calls with 3/5 lifetime published allow exactly 2 and return SUBSCRIPTION_REQUIRED for 2, and parallel calls on same draft publish 1 (D5)', async () => {
    const todayDhaka = getTodayInDhaka();
    const eventDate = addDaysToDhakaDate(todayDhaka, 60);
    const deadlineIso = dhakaLocalDateTimeToIso(
      addDaysToDhakaDate(todayDhaka, 30),
      '18:00'
    )!;

    await Promise.all(
      [1, 2, 3].map((idx) =>
        seedEventForTestUserWithAdmin({
          hostId: hostConcurrent.userId,
          title: `Prior Published Conc #${idx}`,
          eventDate: addDaysToDhakaDate(todayDhaka, 55 + idx),
          biddingDeadline: deadlineIso,
          status: 'published',
        })
      )
    );

    const drafts = await Promise.all(
      [1, 2, 3, 4].map((idx) =>
        seedEventForTestUserWithAdmin({
          hostId: hostConcurrent.userId,
          title: `Concurrent Draft #${idx}`,
          eventDate,
          biddingDeadline: deadlineIso,
          status: 'draft',
        })
      )
    );

    const { client: concClient } = await createUserSupabaseTestClient(
      hostConcurrent.email
    );

    // 1) Fire 4 parallel publish_event calls across 4 drafts (3/5 already used => 2 slots left)
    const results = await Promise.all(
      drafts.map((d) => concClient.rpc('publish_event', { p_event_id: d.id }))
    );

    const succeeded = results.filter((r) => !r.error && r.data === 'published');
    const subErrors = results.filter((r) =>
      (r.error?.message ?? '').includes('SUBSCRIPTION_REQUIRED')
    );

    expect(succeeded).toHaveLength(2);
    expect(subErrors).toHaveLength(2);

    // 2) Parallel double-publish on the SAME draft for hostA succeeds once
    const [dup1, dup2] = await Promise.all([
      (await createUserSupabaseTestClient(hostA.email)).client.rpc(
        'publish_event',
        { p_event_id: hostADraftId }
      ),
      (await createUserSupabaseTestClient(hostA.email)).client.rpc(
        'publish_event',
        { p_event_id: hostADraftId }
      ),
    ]);

    const dupSuccessCount = [dup1, dup2].filter(
      (r) => !r.error && r.data === 'published'
    ).length;
    const dupInvalidStateCount = [dup1, dup2].filter((r) =>
      (r.error?.message ?? '').includes('INVALID_STATE_TRANSITION')
    ).length;

    expect(dupSuccessCount).toBe(1);
    expect(dupInvalidStateCount).toBe(1);
  });
});
