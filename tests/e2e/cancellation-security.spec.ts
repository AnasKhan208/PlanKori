import { expect, test } from '@playwright/test';
import { addDaysToDhakaDate, getTodayInDhaka } from '../../src/lib/utils/date';
import {
  adminLogRefundViaClient,
  approveMilestoneReleaseViaClient,
  cancelBookingViaClient,
  cancelEventViaClient,
  previewCancellationViaClient,
  requestMilestoneReleaseViaClient,
} from './fixtures/supabase-client';
import {
  createFundedTrack1AndTrack2ChainWithAdmin,
  createScopedClientForTestUserWithAdmin,
  createTestRunId,
  createThrowawayAwardedCompanySetup,
  createThrowawayTestUser,
  buildTestEmail,
  deleteThrowawayTestUsers,
  fundMilestoneViaMockCompleteWithAdmin,
  listNotificationsForUserWithAdmin,
  readBookingByIdWithAdmin,
  readEventByIdWithAdmin,
  readProfileByEmailWithAdmin,
  readProviderStrikesWithAdmin,
  readRefundPaymentsForMilestoneWithAdmin,
  readTrack2MilestonesForBookingWithAdmin,
  setRefundModeWithAdmin,
} from './fixtures/test-users';

test.describe.configure({ mode: 'serial' });

const SEED_ADMIN_EMAIL = 'admin@plankori.test';

test.describe('S11c Cancellation Security, RLS & Concurrency Races', () => {
  const createdUserIds: string[] = [];

  test.afterAll(async ({}, testInfo) => {
    if (testInfo.project.name === 'chromium-desktop') {
      await setRefundModeWithAdmin('sandbox_auto');
    }
    if (createdUserIds.length > 0) {
      await deleteThrowawayTestUsers({ userIds: createdUserIds });
    }
  });

  test('enforces RLS, privilege denials, stranger preview denial, and admin-only refund/strike RPCs', async ({}, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-desktop');
    test.setTimeout(120_000);

    const runId = createTestRunId('s11csec');
    const today = getTodayInDhaka();
    const chain = await createFundedTrack1AndTrack2ChainWithAdmin({
      runId,
      labelPrefix: 's11csec',
      eventDate: addDaysToDhakaDate(today, 25),
      serviceDate: addDaysToDhakaDate(today, 25),
      agreedAmount: 60_000,
    });
    const stranger = await createThrowawayTestUser({
      email: buildTestEmail('s11c.stranger', runId),
      role: 'host',
      fullName: `S11c Stranger ${runId}`,
    });
    createdUserIds.push(
      chain.host.userId,
      chain.company.userId,
      chain.vendor.userId,
      stranger.userId
    );

    const hostClient = await createScopedClientForTestUserWithAdmin(
      chain.host.email
    );
    const strangerClient = await createScopedClientForTestUserWithAdmin(
      stranger.email
    );

    // 1. Direct client INSERT into provider_strikes must fail
    const { error: strikeInsErr } = await hostClient
      .from('provider_strikes')
      .insert({
        provider_type: 'vendor',
        provider_id: chain.vendor.vendorId,
        owner_profile_id: chain.vendor.userId,
        source: 'booking_cancellation',
        reason: 'Forbidden direct insert test',
      });
    expect(strikeInsErr).not.toBeNull();

    // 2. Direct client UPDATE of escrow_milestones retained_amount must fail
    const t1Adv = chain.track1Milestones.find((m) => m.sequence_order === 1)!;
    const { error: msUpdErr } = await hostClient
      .from('escrow_milestones')
      .update({ retained_amount: 1 })
      .eq('id', t1Adv.id);
    expect(msUpdErr).not.toBeNull();

    // 3. Stranger preview_cancellation refused
    const { error: strPrevErr } = await previewCancellationViaClient(
      strangerClient,
      { targetType: 'event', targetId: chain.event.id }
    );
    expect(strPrevErr).not.toBeNull();

    // 4. Non-admin cannot call settle_pending_refunds
    const { error: settleErr } = await hostClient.rpc(
      'settle_pending_refunds',
      { p_limit: 5 }
    );
    expect(settleErr).not.toBeNull();

    // 5. Non-admin cannot call admin_log_refund
    const { error: logRefErr } = await adminLogRefundViaClient(hostClient, {
      paymentId: '00000000-0000-0000-0000-000000000000',
      reference: 'FAKE-REF',
    });
    expect(logRefErr).not.toBeNull();

    // 6. Non-admin query of admin_strike_review returns 0 rows
    const { data: nonAdminStrikes } = await hostClient
      .from('admin_strike_review')
      .select('*');
    expect(nonAdminStrikes ?? []).toHaveLength(0);
  });

  test('concurrency races: parallel cancels, event vs booking cancel, release vs cancel, and duplicate cancel_event hashes', async ({}, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-desktop');
    test.setTimeout(240_000);

    const today = getTodayInDhaka();

    // Race 1: Company and vendor cancel the same confirmed booking in parallel
    const r1 = createTestRunId('s11cr1');
    const ch1 = await createFundedTrack1AndTrack2ChainWithAdmin({
      runId: r1,
      labelPrefix: 's11cr1',
      eventDate: addDaysToDhakaDate(today, 22),
      serviceDate: addDaysToDhakaDate(today, 22),
      agreedAmount: 70_000,
    });
    createdUserIds.push(ch1.host.userId, ch1.company.userId, ch1.vendor.userId);

    const c1Client = await createScopedClientForTestUserWithAdmin(
      ch1.company.email
    );
    const v1Client = await createScopedClientForTestUserWithAdmin(
      ch1.vendor.email
    );
    const [p1c, p1v] = await Promise.all([
      previewCancellationViaClient(c1Client, {
        targetType: 'booking',
        targetId: ch1.booking.id,
      }),
      previewCancellationViaClient(v1Client, {
        targetType: 'booking',
        targetId: ch1.booking.id,
      }),
    ]);
    const [res1c, res1v] = await Promise.all([
      cancelBookingViaClient(
        c1Client,
        ch1.booking.id,
        'Parallel company cancel race verification.',
        (p1c.data as { preview_hash: string }).preview_hash
      ),
      cancelBookingViaClient(
        v1Client,
        ch1.booking.id,
        'Parallel vendor cancel race verification.',
        (p1v.data as { preview_hash: string }).preview_hash
      ),
    ]);
    const r1Successes = [res1c, res1v].filter((r) => !r.error).length;
    expect(r1Successes).toBe(1);
    const b1Adv = ch1.track2Milestones.find((m) => m.sequence_order === 1)!;
    const r1Refunds = await readRefundPaymentsForMilestoneWithAdmin(b1Adv.id);
    expect(r1Refunds.length).toBeLessThanOrEqual(1);
    const r1Strikes = await readProviderStrikesWithAdmin(ch1.vendor.userId);
    expect(r1Strikes.length).toBeLessThanOrEqual(1);

    // Race 2: Host cancels event while vendor cancels booking
    const r2 = createTestRunId('s11cr2');
    const ch2 = await createFundedTrack1AndTrack2ChainWithAdmin({
      runId: r2,
      labelPrefix: 's11cr2',
      eventDate: addDaysToDhakaDate(today, 22),
      serviceDate: addDaysToDhakaDate(today, 22),
      agreedAmount: 70_000,
    });
    createdUserIds.push(ch2.host.userId, ch2.company.userId, ch2.vendor.userId);

    const h2Client = await createScopedClientForTestUserWithAdmin(
      ch2.host.email
    );
    const v2Client = await createScopedClientForTestUserWithAdmin(
      ch2.vendor.email
    );
    const [p2h, p2v] = await Promise.all([
      previewCancellationViaClient(h2Client, {
        targetType: 'event',
        targetId: ch2.event.id,
      }),
      previewCancellationViaClient(v2Client, {
        targetType: 'booking',
        targetId: ch2.booking.id,
      }),
    ]);
    await Promise.all([
      cancelEventViaClient(h2Client, {
        eventId: ch2.event.id,
        reason: 'Parallel host event cancellation vs vendor cancel.',
        expectedHash: (p2h.data as { preview_hash: string }).preview_hash,
      }),
      cancelBookingViaClient(
        v2Client,
        ch2.booking.id,
        'Parallel vendor booking cancellation vs host event.',
        (p2v.data as { preview_hash: string }).preview_hash
      ),
    ]);
    const b2Final = await readBookingByIdWithAdmin(ch2.booking.id);
    expect(b2Final?.status).toBe('cancelled');
    const b2Adv = ch2.track2Milestones.find((m) => m.sequence_order === 1)!;
    const r2Refunds = await readRefundPaymentsForMilestoneWithAdmin(b2Adv.id);
    expect(r2Refunds).toHaveLength(1);

    // Race 3: Payment completion racing with contract cancellation -> money accounted for once
    const r3 = createTestRunId('s11cr3');
    const ch3 = await createFundedTrack1AndTrack2ChainWithAdmin({
      runId: r3,
      labelPrefix: 's11cr3',
      eventDate: addDaysToDhakaDate(today, 22),
      serviceDate: addDaysToDhakaDate(today, 22),
      agreedAmount: 60_000,
    });
    createdUserIds.push(ch3.host.userId, ch3.company.userId, ch3.vendor.userId);
    const h3Client = await createScopedClientForTestUserWithAdmin(
      ch3.host.email
    );
    const t1Ms2 = ch3.track1Milestones.find((m) => m.sequence_order === 2)!;
    const { data: sess3 } = await h3Client.rpc('create_payment_session', {
      p_milestone_id: t1Ms2.id,
      p_gateway: 'sslcommerz',
    });
    const sessObj3 =
      typeof sess3 === 'object' && sess3 !== null && !Array.isArray(sess3)
        ? (sess3 as Record<string, unknown>)
        : null;
    const payRef3 =
      typeof sessObj3?.payment_reference === 'string'
        ? sessObj3.payment_reference
        : null;
    const { data: p3 } = await previewCancellationViaClient(h3Client, {
      targetType: 'event',
      targetId: ch3.event.id,
    });
    const { createSeedAdminClient, loadSeedEnv } = await import(
      '../../scripts/seed/env'
    );
    const admin3 = createSeedAdminClient(
      loadSeedEnv({ requireAllowDevSeed: true })
    );
    const [canRes3] = await Promise.all([
      cancelEventViaClient(h3Client, {
        eventId: ch3.event.id,
        reason: 'Host cancels while mid milestone payment completes.',
        expectedHash: (p3 as { preview_hash: string }).preview_hash,
      }),
      payRef3
        ? admin3.rpc('complete_payment', {
            p_payment_reference: payRef3,
            p_gateway: 'sslcommerz',
            p_verified: {
              gateway_trx_id: `TRX-${r3}`,
              gateway_val_id: `VAL-${r3}`,
              amount: Number(t1Ms2.gross_amount).toFixed(2),
              currency: 'BDT',
              raw_payload: {
                tran_id: payRef3,
                val_id: `VAL-${r3}`,
                status: 'VALID',
                amount: Number(t1Ms2.gross_amount).toFixed(2),
                currency: 'BDT',
                bank_tran_id: `TRX-${r3}`,
              },
            },
          })
        : Promise.resolve({ error: null }),
    ]);
    const evtAfter3 = await readEventByIdWithAdmin(ch3.event.id);
    const ms2After3 = await readTrack2MilestonesForBookingWithAdmin(
      ch3.booking.id
    );
    const r3Refunds = await readRefundPaymentsForMilestoneWithAdmin(t1Ms2.id);
    if (!canRes3.error) {
      // cancel_event won: event cancelled, Track 2 cascaded, mid milestone has at most 1 refund
      expect(evtAfter3?.status).toBe('cancelled');
      expect(
        ms2After3.every(
          (m) => m.status === 'refunded' || m.status === 'cancelled'
        )
      ).toBe(true);
      expect(r3Refunds.length).toBeLessThanOrEqual(1);
    } else {
      // complete_payment won first so preview hash changed -> PREVIEW_CHANGED aborted cancel cleanly
      expect(canRes3.error.message).toContain('PREVIEW_CHANGED');
      expect(evtAfter3?.status).toBe('in_progress');
      expect(r3Refunds).toHaveLength(0);
    }

    // Race 4: Release approval racing with booking cancellation
    const r4 = createTestRunId('s11cr4');
    const ch4 = await createFundedTrack1AndTrack2ChainWithAdmin({
      runId: r4,
      labelPrefix: 's11cr4',
      eventDate: addDaysToDhakaDate(today, 22),
      serviceDate: addDaysToDhakaDate(today, 22),
      agreedAmount: 50_000,
    });
    createdUserIds.push(ch4.host.userId, ch4.company.userId, ch4.vendor.userId);
    const c4Client = await createScopedClientForTestUserWithAdmin(
      ch4.company.email
    );
    const v4Client = await createScopedClientForTestUserWithAdmin(
      ch4.vendor.email
    );
    const b4Adv = ch4.track2Milestones.find((m) => m.sequence_order === 1)!;
    const { data: p4 } = await previewCancellationViaClient(c4Client, {
      targetType: 'booking',
      targetId: ch4.booking.id,
    });
    const [reqRes, canRes] = await Promise.all([
      requestMilestoneReleaseViaClient(v4Client, b4Adv.id, 'Request race'),
      cancelBookingViaClient(
        c4Client,
        ch4.booking.id,
        'Race between release request and booking cancellation.',
        (p4 as { preview_hash: string }).preview_hash
      ),
    ]);
    expect([reqRes, canRes].some((r) => !r.error)).toBe(true);
    const b4Ms = (await readTrack2MilestonesForBookingWithAdmin(ch4.booking.id)).find(
      (m) => m.id === b4Adv.id
    )!;
    expect(['release_requested', 'refunded']).toContain(b4Ms.status);
    // If release_requested won, approve succeeds and cancellation is blocked
    if (b4Ms.status === 'release_requested') {
      const { error: appErr } = await approveMilestoneReleaseViaClient(
        c4Client,
        b4Adv.id
      );
      expect(appErr).toBeNull();
    }

    // Race 5: 3 parallel vendor cancellations by the SAME vendor on 3 separate confirmed bookings -> 3 strikes, 1 admin alert
    const r5Base = createTestRunId('s11cr5');
    const sharedDate1 = addDaysToDhakaDate(today, 20);
    const sharedDate2 = addDaysToDhakaDate(today, 22);
    const sharedDate3 = addDaysToDhakaDate(today, 24);
    const b5a = await createFundedTrack1AndTrack2ChainWithAdmin({
      runId: `${r5Base}a`,
      labelPrefix: 's11cr5a',
      eventDate: sharedDate1,
      serviceDate: sharedDate1,
      agreedAmount: 40_000,
    });
    const [ev5b, ev5c] = await Promise.all([
      createThrowawayAwardedCompanySetup({
        runId: `${r5Base}b`,
        labelPrefix: 's11cr5b',
        eventDate: sharedDate2,
        awardAmount: 100_000,
        companyPlanCode: 'company_pro',
      }),
      createThrowawayAwardedCompanySetup({
        runId: `${r5Base}c`,
        labelPrefix: 's11cr5c',
        eventDate: sharedDate3,
        awardAmount: 100_000,
        companyPlanCode: 'company_pro',
      }),
    ]);
    createdUserIds.push(
      b5a.host.userId,
      b5a.company.userId,
      b5a.vendor.userId,
      ev5b.host.userId,
      ev5b.company.userId,
      ev5c.host.userId,
      ev5c.company.userId
    );
    const [v5Client, c5bClient, c5cClient] = await Promise.all([
      createScopedClientForTestUserWithAdmin(b5a.vendor.email),
      createScopedClientForTestUserWithAdmin(ev5b.company.email),
      createScopedClientForTestUserWithAdmin(ev5c.company.email),
    ]);
    const deadlineIso5 = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
    const validIso5 = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const createExtraBookingForSameVendor = async (
      compClient: typeof c5bClient,
      compEmail: string,
      eventId: string,
      serviceDate: string,
      tag: string
    ): Promise<string> => {
      const { data: rfqId, error: rfqErr } = await compClient.rpc('send_rfq', {
        p_event_id: eventId,
        p_vendor_id: b5a.vendor.vendorId,
        p_vendor_service_id: null,
        p_category_id: b5a.categoryId,
        p_title: `Race5 RFQ ${tag}`,
        p_requirements: 'Same-vendor parallel strike threshold verification.',
        p_service_date: serviceDate,
        p_guest_or_unit_count: 100,
        p_target_budget: 40_000,
        p_delivery_location: 'Gulshan 2, Dhaka',
        p_response_deadline: deadlineIso5,
      });
      if (rfqErr || !rfqId) {
        throw new Error(`Race5 send_rfq ${tag} failed: ${rfqErr?.message ?? 'none'}`);
      }
      const { data: quoteId, error: qErr } = await v5Client.rpc('submit_quotation', {
        p_rfq_id: rfqId,
        p_quoted_amount: 40_000,
        p_line_items: [{ title: 'Service', quantity: 1, unit_price: 40_000 }],
        p_valid_until: validIso5,
      });
      if (qErr || !quoteId) {
        throw new Error(`Race5 submit_quotation ${tag} failed: ${qErr?.message ?? 'none'}`);
      }
      const { data: accData, error: accErr } = await compClient.rpc('accept_quotation', {
        p_quotation_id: quoteId,
      });
      const bkgId =
        typeof accData === 'object' && accData !== null && !Array.isArray(accData)
          ? (accData as Record<string, unknown>).booking_id
          : null;
      if (accErr || typeof bkgId !== 'string') {
        throw new Error(`Race5 accept_quotation ${tag} failed: ${accErr?.message ?? 'none'}`);
      }
      const msList = await readTrack2MilestonesForBookingWithAdmin(bkgId);
      const adv = msList.find((m) => m.sequence_order === 1)!;
      await fundMilestoneViaMockCompleteWithAdmin({
        milestoneId: adv.id,
        payerEmail: compEmail,
        gateway: 'sslcommerz',
      });
      return bkgId;
    };
    const [bkg5bId, bkg5cId] = await Promise.all([
      createExtraBookingForSameVendor(c5bClient, ev5b.company.email, ev5b.event.id, sharedDate2, 'B'),
      createExtraBookingForSameVendor(c5cClient, ev5c.company.email, ev5c.event.id, sharedDate3, 'C'),
    ]);

    const [p5a, p5b, p5c] = await Promise.all([
      previewCancellationViaClient(v5Client, {
        targetType: 'booking',
        targetId: b5a.booking.id,
      }),
      previewCancellationViaClient(v5Client, {
        targetType: 'booking',
        targetId: bkg5bId,
      }),
      previewCancellationViaClient(v5Client, {
        targetType: 'booking',
        targetId: bkg5cId,
      }),
    ]);
    const r5Results = await Promise.all([
      cancelBookingViaClient(
        v5Client,
        b5a.booking.id,
        'Parallel vendor cancel strike check A.',
        (p5a.data as { preview_hash: string }).preview_hash
      ),
      cancelBookingViaClient(
        v5Client,
        bkg5bId,
        'Parallel vendor cancel strike check B.',
        (p5b.data as { preview_hash: string }).preview_hash
      ),
      cancelBookingViaClient(
        v5Client,
        bkg5cId,
        'Parallel vendor cancel strike check C.',
        (p5c.data as { preview_hash: string }).preview_hash
      ),
    ]);
    expect(r5Results.every((r) => !r.error)).toBe(true);
    const strikes5 = await readProviderStrikesWithAdmin(b5a.vendor.userId);
    expect(strikes5).toHaveLength(3);

    const adminProf5 = await readProfileByEmailWithAdmin(SEED_ADMIN_EMAIL);
    if (adminProf5) {
      const notifs5 = await listNotificationsForUserWithAdmin(adminProf5.id);
      const alertsForVendor = notifs5.filter(
        (n) =>
          n.type === 'strike_threshold' && n.entity_id === b5a.vendor.vendorId
      );
      expect(alertsForVendor).toHaveLength(1);
    }

    // Race 6: Two parallel cancel_event calls with the same hash -> strictly 1 succeeds
    const r6 = createTestRunId('s11cr6');
    const ch6 = await createFundedTrack1AndTrack2ChainWithAdmin({
      runId: r6,
      labelPrefix: 's11cr6',
      eventDate: addDaysToDhakaDate(today, 22),
      serviceDate: addDaysToDhakaDate(today, 22),
      agreedAmount: 50_000,
    });
    createdUserIds.push(ch6.host.userId, ch6.company.userId, ch6.vendor.userId);
    const h6Client = await createScopedClientForTestUserWithAdmin(
      ch6.host.email
    );
    const { data: p6 } = await previewCancellationViaClient(h6Client, {
      targetType: 'event',
      targetId: ch6.event.id,
    });
    const hash6 = (p6 as { preview_hash: string }).preview_hash;
    const [e6a, e6b] = await Promise.all([
      cancelEventViaClient(h6Client, {
        eventId: ch6.event.id,
        reason: 'Duplicate parallel event cancel attempt A.',
        expectedHash: hash6,
      }),
      cancelEventViaClient(h6Client, {
        eventId: ch6.event.id,
        reason: 'Duplicate parallel event cancel attempt B.',
        expectedHash: hash6,
      }),
    ]);
    expect([e6a, e6b].filter((r) => !r.error)).toHaveLength(1);
    const evt6 = await readEventByIdWithAdmin(ch6.event.id);
    expect(evt6?.status).toBe('cancelled');

    // Sanity check admin notification read works
    const adminProf = await readProfileByEmailWithAdmin(SEED_ADMIN_EMAIL);
    if (adminProf) {
      const notifs = await listNotificationsForUserWithAdmin(adminProf.id);
      expect(Array.isArray(notifs)).toBe(true);
    }
  });
});
