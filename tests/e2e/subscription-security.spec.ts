import { expect, test } from '@playwright/test';
import {
  addDaysToDhakaDate,
  dhakaLocalDateTimeToIso,
  getSuggestedBidValidUntilIso,
  getTodayInDhaka,
} from '../../src/lib/utils/date';
import {
  activateSubscriptionWithAdmin,
  buildTestEmail,
  createTestRunId,
  createThrowawayTestUser,
  createThrowawayVerifiedCompany,
  createThrowawayVerifiedVendor,
  deleteThrowawayTestUsers,
  getFirstActiveEventCategoryIdWithAdmin,
  getPlatformCommissionRateWithAdmin,
  listSubscriptionReminderLogsWithAdmin,
  listVendorServicesWithAdmin,
  processSubscriptionExpiriesWithAdmin,
  publishEventForTestHostWithAdmin,
  readMilestonesForEventWithAdmin,
  readUserSubscriptionRowWithAdmin,
  seedEventForTestUserWithAdmin,
  seedVendorServiceWithAdmin,
  setPlatformCommissionRateWithAdmin,
  setUserPhoneWithAdmin,
  setUserSubscriptionPeriodWithAdmin,
} from './fixtures/test-users';
import {
  adminGrantSubscriptionViaClient,
  adminRevokeSubscriptionViaClient,
  adminSetCommissionRateViaClient,
  createAnonSupabaseTestClient,
  createUserSupabaseTestClient,
  getMySubscriptionSummaryViaClient,
  publishEventViaHostClient,
  submitBidViaCompanyClient,
} from './fixtures/supabase-client';

test.describe('S10 Subscription Security, Privilege Isolation & Concurrency Suite', () => {
  const createdUserIds: string[] = [];

  test.afterAll(async () => {
    await setPlatformCommissionRateWithAdmin('company', 3);
    await setPlatformCommissionRateWithAdmin('vendor', 3);
    await deleteThrowawayTestUsers({ userIds: createdUserIds });
  });

  test('denies anon/host/company/vendor direct access to platform_settings, billing tables, events.published_at, and admin/service RPCs', async () => {
    test.setTimeout(120_000);
    const runId = createTestRunId('s10sec');
    const todayDhaka = getTodayInDhaka();
    const eventDate = addDaysToDhakaDate(todayDhaka, 50);
    const deadlineIso = dhakaLocalDateTimeToIso(
      addDaysToDhakaDate(todayDhaka, 20),
      '18:00'
    )!;

    const [host, company, vendor] = await Promise.all([
      createThrowawayTestUser({
        email: buildTestEmail('s10sec.host', runId),
        role: 'host',
        fullName: `S10 Sec Host ${runId}`,
        planCode: 'host_free',
      }),
      createThrowawayVerifiedCompany({
        email: buildTestEmail('s10sec.comp', runId),
        fullName: `S10 Sec Comp ${runId}`,
        businessName: `S10 Sec Co ${runId}`,
        planCode: 'company_free',
      }),
      createThrowawayVerifiedVendor({
        email: buildTestEmail('s10sec.vend', runId),
        fullName: `S10 Sec Vend ${runId}`,
        businessName: `S10 Sec Vend ${runId}`,
        planCode: 'vendor_free',
      }),
    ]);
    createdUserIds.push(host.userId, company.userId, vendor.userId);

    const draft = await seedEventForTestUserWithAdmin({
      hostId: host.userId,
      title: `S10 PublishedAt Lock ${runId}`,
      eventDate,
      biddingDeadline: deadlineIso,
      status: 'draft',
    });

    const anonClient = createAnonSupabaseTestClient();
    const [hostSess, compSess, vendSess, adminSess] = await Promise.all([
      createUserSupabaseTestClient(host.email),
      createUserSupabaseTestClient(company.email),
      createUserSupabaseTestClient(vendor.email),
      createUserSupabaseTestClient('admin@plankori.test'),
    ]);

    // 1. No client may read or write platform_settings directly
    for (const client of [
      anonClient,
      hostSess.client,
      compSess.client,
      vendSess.client,
      adminSess.client,
    ]) {
      const readSettings = await client
        .from('platform_settings')
        .select('key, value_numeric')
        .limit(5);
      expect(readSettings.error).not.toBeNull();

      const writeSettings = await client
        .from('platform_settings')
        .upsert({ key: 'commission_company_pct', value_numeric: 99 });
      expect(writeSettings.error).not.toBeNull();
    }

    // 2. Subscribers cannot mutate subscriptions, subscription_plans, or subscription_usage directly
    const [subMut, planMut, usageMut] = await Promise.all([
      hostSess.client
        .from('subscriptions')
        .update({ status: 'active' })
        .eq('subscriber_id', host.userId),
      compSess.client
        .from('subscription_plans')
        .update({ can_transact: true })
        .eq('code', 'company_free'),
      vendSess.client
        .from('subscription_usage')
        .update({ quotations_submitted_count: 0 })
        .eq('subscriber_id', vendor.userId),
    ]);
    expect(subMut.error).not.toBeNull();
    expect(planMut.error).not.toBeNull();
    expect(usageMut.error).not.toBeNull();

    // 3. Host cannot tamper events.published_at directly via REST UPDATE
    const { error: pubAtErr } = await hostSess.client
      .from('events')
      .update({ published_at: '2020-01-01T00:00:00Z' })
      .eq('id', draft.id);
    expect(pubAtErr).not.toBeNull();

    // 4. Non-admin users cannot call admin or service_role subscription RPCs
    for (const caller of [hostSess, compSess, vendSess]) {
      const [r1, r2, r3, r4, r5] = await Promise.all([
        adminSetCommissionRateViaClient(caller.client, 'company', 4.5),
        adminGrantSubscriptionViaClient(caller.client, {
          userId: host.userId,
          planCode: 'host_monthly',
          days: 30,
          reason: 'Escalation attempt',
        }),
        adminRevokeSubscriptionViaClient(
          caller.client,
          host.userId,
          'Escalation attempt'
        ),
        caller.client.rpc('activate_subscription', {
          p_user_id: host.userId,
          p_plan_code: 'host_monthly',
          p_billing_cycle: 'monthly',
        }),
        caller.client.rpc('process_subscription_expiries'),
      ]);

      expect(r1.error).not.toBeNull();
      expect(r2.error).not.toBeNull();
      expect(r3.error).not.toBeNull();
      expect(r4.error).not.toBeNull();
      expect(r5.error).not.toBeNull();
    }

    // 5. Commission rate bounds check by admin (rejects 2.99, 5.01, 3.123)
    const [tooLow, tooHigh, tooManyDec] = await Promise.all([
      adminSetCommissionRateViaClient(adminSess.client, 'company', 2.99),
      adminSetCommissionRateViaClient(adminSess.client, 'company', 5.01),
      adminSetCommissionRateViaClient(adminSess.client, 'company', 3.123),
    ]);
    expect(tooLow.error).not.toBeNull();
    expect(tooHigh.error).not.toBeNull();
    expect(tooManyDec.error).not.toBeNull();

    // 6. Verify effective_plan cron-independence: paid active in +3d grace stays paid; past grace returns free
    const now = Date.now();
    await setUserSubscriptionPeriodWithAdmin({
      subscriberId: compSess.userId,
      planCode: 'company_pro',
      status: 'active', // even before cron marks past_due!
      currentPeriodStart: new Date(now - 31 * 86_400_000).toISOString(),
      currentPeriodEnd: new Date(now - 1 * 86_400_000).toISOString(),
      gracePeriodEnd: new Date(now + 2 * 86_400_000).toISOString(),
    });
    const inGraceSum = await getMySubscriptionSummaryViaClient(compSess.client);
    expect(inGraceSum.error).toBeNull();
    expect((inGraceSum.data as { isPaid?: boolean })?.isPaid).toBe(true);
    expect((inGraceSum.data as { isInGrace?: boolean })?.isInGrace).toBe(true);
    expect((inGraceSum.data as { canTransact?: boolean })?.canTransact).toBe(true);

    // Move gracePeriodEnd into the past WITHOUT calling cron -> immediately resolves to company_free
    await setUserSubscriptionPeriodWithAdmin({
      subscriberId: compSess.userId,
      planCode: 'company_pro',
      status: 'active',
      currentPeriodStart: new Date(now - 35 * 86_400_000).toISOString(),
      currentPeriodEnd: new Date(now - 5 * 86_400_000).toISOString(),
      gracePeriodEnd: new Date(now - 2 * 86_400_000).toISOString(),
    });
    const expiredSum = await getMySubscriptionSummaryViaClient(compSess.client);
    expect(expiredSum.error).toBeNull();
    expect(
      (expiredSum.data as { effectivePlanCode?: string })?.effectivePlanCode
    ).toBe('company_free');
    expect((expiredSum.data as { isPaid?: boolean })?.isPaid).toBe(false);
    expect((expiredSum.data as { canTransact?: boolean })?.canTransact).toBe(false);
  });

  test('CONCURRENCY 1: parallel host publish_event calls at 4/5 lifetime free events allow exactly 1 and block the rest with SUBSCRIPTION_REQUIRED', async () => {
    const runId = createTestRunId('s10c1');
    const todayDhaka = getTodayInDhaka();
    const eventDate = addDaysToDhakaDate(todayDhaka, 55);
    const deadlineIso = dhakaLocalDateTimeToIso(
      addDaysToDhakaDate(todayDhaka, 25),
      '18:00'
    )!;

    const host = await createThrowawayTestUser({
      email: buildTestEmail('s10c1.host', runId),
      role: 'host',
      fullName: `S10 Host Conc ${runId}`,
      planCode: 'host_free',
    });
    createdUserIds.push(host.userId);

    // Seed 4 prior published events (lifetime allowance 5 -> 1 remaining)
    await Promise.all(
      [1, 2, 3, 4].map((idx) =>
        seedEventForTestUserWithAdmin({
          hostId: host.userId,
          title: `Seeded Published #${idx} ${runId}`,
          eventDate: addDaysToDhakaDate(todayDhaka, 45 + idx),
          biddingDeadline: deadlineIso,
          status: 'published',
        })
      )
    );

    const drafts = await Promise.all(
      [1, 2, 3].map((idx) =>
        seedEventForTestUserWithAdmin({
          hostId: host.userId,
          title: `Race Draft #${idx} ${runId}`,
          eventDate,
          biddingDeadline: deadlineIso,
          status: 'draft',
        })
      )
    );

    const { client } = await createUserSupabaseTestClient(host.email);
    const results = await Promise.all(
      drafts.map((d) => publishEventViaHostClient(client, d.id))
    );

    const ok = results.filter((r) => !r.error && r.data === 'published');
    const blocked = results.filter((r) =>
      (r.error?.message ?? '').includes('SUBSCRIPTION_REQUIRED')
    );

    expect(ok).toHaveLength(1);
    expect(blocked).toHaveLength(2);
  });

  test('CONCURRENCY 2: parallel activate_subscription calls for the same user leave exactly 1 active subscription cleanly', async () => {
    const runId = createTestRunId('s10c2');
    const company = await createThrowawayVerifiedCompany({
      email: buildTestEmail('s10c2.comp', runId),
      fullName: `S10 Act Conc ${runId}`,
      businessName: `S10 Act Co ${runId}`,
      planCode: 'company_free',
    });
    createdUserIds.push(company.userId);

    const results = await Promise.all([
      activateSubscriptionWithAdmin({
        userId: company.userId,
        planCode: 'company_pro',
        billingCycle: 'monthly',
      }),
      activateSubscriptionWithAdmin({
        userId: company.userId,
        planCode: 'company_pro',
        billingCycle: 'monthly',
      }),
      activateSubscriptionWithAdmin({
        userId: company.userId,
        planCode: 'company_pro',
        billingCycle: 'monthly',
      }),
    ]);

    expect(results).toHaveLength(3);

    const subRow = await readUserSubscriptionRowWithAdmin(company.userId);
    expect(subRow?.status).toBe('active');
    expect(subRow?.subscription_plans?.code).toBe('company_pro');
  });

  test('CONCURRENCY 3: parallel process_subscription_expiries calls keep oldest 3 vendor services and create only 1 reminder notification per window', async () => {
    const runId = createTestRunId('s10c3');
    const vendor = await createThrowawayVerifiedVendor({
      email: buildTestEmail('s10c3.vend', runId),
      fullName: `S10 Exp Conc ${runId}`,
      businessName: `S10 Exp Vend ${runId}`,
      planCode: 'vendor_pro',
    });
    createdUserIds.push(vendor.userId);

    // Seed 5 active services with distinct created_at ordering while vendor is vendor_pro
    const services = [];
    for (let i = 1; i <= 5; i += 1) {
      const svc = await seedVendorServiceWithAdmin({
        vendorId: vendor.vendorId,
        title: `S10 Exp Svc #${i} ${runId}`,
        isActive: true,
      });
      services.push(svc);
      // Small tick ensures deterministic created_at ASC order
      await new Promise((r) => setTimeout(r, 25));
    }

    // Set subscription past grace window so process_subscription_expiries downgrades -> vendor_free & pauses newest 2
    const now = Date.now();
    await setUserSubscriptionPeriodWithAdmin({
      subscriberId: vendor.userId,
      planCode: 'vendor_pro',
      status: 'active',
      currentPeriodStart: new Date(now - 35 * 86_400_000).toISOString(),
      currentPeriodEnd: new Date(now - 5 * 86_400_000).toISOString(),
      gracePeriodEnd: new Date(now - 2 * 86_400_000).toISOString(),
    });

    await Promise.all([
      processSubscriptionExpiriesWithAdmin(),
      processSubscriptionExpiriesWithAdmin(),
      processSubscriptionExpiriesWithAdmin(),
    ]);

    const afterServices = await listVendorServicesWithAdmin(vendor.vendorId);
    const activeIds = afterServices
      .filter((s) => s.is_active)
      .map((s) => s.id)
      .sort();
    const expectedOldestThreeIds = services
      .slice(0, 3)
      .map((s) => s.id)
      .sort();
    expect(activeIds).toEqual(expectedOldestThreeIds);

    // Also verify parallel process_subscription_expiries creates at most 1 grace_start reminder when inside grace
    const vendorWarn = await createThrowawayVerifiedVendor({
      email: buildTestEmail('s10c3.warn', runId),
      fullName: `S10 Grace Rem ${runId}`,
      businessName: `S10 Grace Vend ${runId}`,
      planCode: 'vendor_pro',
    });
    createdUserIds.push(vendorWarn.userId);

    await setUserSubscriptionPeriodWithAdmin({
      subscriberId: vendorWarn.userId,
      planCode: 'vendor_pro',
      status: 'active',
      currentPeriodStart: new Date(now - 31 * 86_400_000).toISOString(),
      currentPeriodEnd: new Date(now - 1 * 86_400_000).toISOString(),
      gracePeriodEnd: new Date(now + 2 * 86_400_000).toISOString(),
    });

    await Promise.all([
      processSubscriptionExpiriesWithAdmin(),
      processSubscriptionExpiriesWithAdmin(),
      processSubscriptionExpiriesWithAdmin(),
    ]);

    const reminderNotifs = await listSubscriptionReminderLogsWithAdmin(
      vendorWarn.userId
    );
    expect(reminderNotifs).toHaveLength(1);
  });

  test('CONCURRENCY 4: parallel admin_set_commission_rate racing award_event_to_bid snapshots a valid consistent rate with exact math', async () => {
    const runId = createTestRunId('s10c4');
    const todayDhaka = getTodayInDhaka();
    const eventDate = addDaysToDhakaDate(todayDhaka, 45);
    const deadlineIso = dhakaLocalDateTimeToIso(
      addDaysToDhakaDate(todayDhaka, 20),
      '18:00'
    )!;
    const validUntilIso = getSuggestedBidValidUntilIso(deadlineIso, eventDate);

    try {
      await setPlatformCommissionRateWithAdmin('company', 3);

      const host = await createThrowawayTestUser({
        email: buildTestEmail('s10c4.host', runId),
        role: 'host',
        fullName: `S10 Comm Host ${runId}`,
        planCode: 'host_monthly',
      });
      await setUserPhoneWithAdmin(host.userId, '+8801711888111');
      const company = await createThrowawayVerifiedCompany({
        email: buildTestEmail('s10c4.comp', runId),
        fullName: `S10 Comm Co ${runId}`,
        businessName: `S10 Comm Co ${runId}`,
        planCode: 'company_pro',
      });
      createdUserIds.push(host.userId, company.userId);

      const catId = await getFirstActiveEventCategoryIdWithAdmin();
      const event = await publishEventForTestHostWithAdmin({
        hostId: host.userId,
        categoryId: catId,
        title: `S10 Comm Race Event ${runId}`,
        eventDate,
        biddingDeadline: deadlineIso,
        budgetMin: 300_000,
        budgetMax: 600_000,
      });

      const [hostSess, compSess, adminSess] = await Promise.all([
        createUserSupabaseTestClient(host.email),
        createUserSupabaseTestClient(company.email),
        createUserSupabaseTestClient('admin@plankori.test'),
      ]);

      const { data: bidId } = await submitBidViaCompanyClient(compSess.client, {
        eventId: event.id,
        proposedAmount: 500_000,
        validUntilIso,
      });
      expect(bidId).toBeTruthy();

      const [commRes, awardRes] = await Promise.all([
        adminSetCommissionRateViaClient(adminSess.client, 'company', 4.5),
        hostSess.client.rpc('award_event_to_bid', {
          p_event_id: event.id,
          p_bid_id: bidId!,
        }),
      ]);

      expect(commRes.error).toBeNull();
      expect(awardRes.error).toBeNull();

      const finalRate = await getPlatformCommissionRateWithAdmin('company');
      expect(finalRate).toBe(4.5);

      const milestones = await readMilestonesForEventWithAdmin(event.id);
      expect(milestones).toHaveLength(3);
      const usedRates = new Set(
        milestones.map((m) => Number(m.commission_rate_pct))
      );
      expect(usedRates.size).toBe(1);
      const snapshotRate = Number(milestones[0]!.commission_rate_pct);
      expect([3, 4.5]).toContain(snapshotRate);

      for (const m of milestones) {
        const expectedComm =
          Math.round((Number(m.gross_amount) * snapshotRate) / 100 * 100) / 100;
        expect(Number(m.commission_amount)).toBe(expectedComm);
        expect(
          Math.round((Number(m.commission_amount) + Number(m.net_payout_amount)) * 100)
        ).toBe(Math.round(Number(m.gross_amount) * 100));
      }
    } finally {
      await setPlatformCommissionRateWithAdmin('company', 3);
    }
  });
});
