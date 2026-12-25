import { expect, test } from '@playwright/test';
import { addDaysToDhakaDate, getTodayInDhaka } from '../../src/lib/utils/date';
import {
  acceptQuotationViaCompanyClient,
  adminLogPayoutViaClient,
  approveMilestoneReleaseViaClient,
  callRawRpcViaClient,
  confirmBookingCompletedViaCompanyClient,
  confirmEventCompletedViaHostClient,
  createAnonSupabaseTestClient,
  createUserSupabaseTestClient,
  getReceiptViaClient,
  requestMilestoneReleaseViaClient,
  sendRfqViaCompanyClient,
  submitQuotationViaVendorClient,
} from './fixtures/supabase-client';
import {
  buildTestEmail,
  createTestRunId,
  createThrowawayPendingBookingSetup,
  createThrowawayTestUser,
  createThrowawayVerifiedVendor,
  deleteThrowawayTestUsers,
  deliverBookingWithAdmin,
  fundAllRemainingMilestonesWithAdmin,
  getVendorCategoryIdBySlugWithAdmin,
  markEventReadyWithAdmin,
  readBookingByIdWithAdmin,
  readCompanyByIdWithAdmin,
  readEscrowMilestoneByIdWithAdmin,
  readEventByIdWithAdmin,
  readMilestonesForEventWithAdmin,
  readPayoutPaymentsForMilestoneWithAdmin,
  readPaymentsForMilestoneWithAdmin,
  readTrack2MilestonesForBookingWithAdmin,
  readVendorByIdWithAdmin,
  runProcessAutoApprovalsWithAdmin,
  seedVendorServiceWithAdmin,
  setEventDateWithAdmin,
  setMilestoneAutoApproveAfterWithAdmin,
  setPayoutModeWithAdmin,
  shiftBookingServiceDateWithAdmin,
} from './fixtures/test-users';

test.describe.configure({ mode: 'serial' });

test.describe('S11b Release, Ledger, Receipt & Completion Security + Concurrency Tests', () => {
  const createdUserIds: string[] = [];

  test.afterAll(async ({}, testInfo) => {
    if (testInfo.project.name !== 'chromium-desktop') return;
    await setPayoutModeWithAdmin('sandbox_auto');
    if (createdUserIds.length > 0) {
      await deleteThrowawayTestUsers({ userIds: createdUserIds });
    }
  });

  test('authorization, no direct DML, internal/revoked RPC denial, ledger & receipt privacy, note redaction & validation', async ({}, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium-desktop',
      'Security suite runs once on chromium-desktop.'
    );
    test.setTimeout(150_000);

    const runId = createTestRunId('s11bsec');
    const futureDate = addDaysToDhakaDate(getTodayInDhaka(), 12);
    const setup = await createThrowawayPendingBookingSetup({
      runId,
      labelPrefix: 's11bsec',
      eventDate: futureDate,
      serviceDate: futureDate,
    });
    const outsider = await createThrowawayTestUser({
      email: buildTestEmail('s11bsec.outsider', runId),
      fullName: `Outsider ${runId}`,
      role: 'host',
    });
    createdUserIds.push(
      setup.host.userId,
      setup.company.userId,
      setup.vendor.userId,
      outsider.userId
    );

    const anonClient = createAnonSupabaseTestClient();
    const [hostSession, compSession, vendSession, outSession] = await Promise.all([
      createUserSupabaseTestClient(setup.host.email),
      createUserSupabaseTestClient(setup.company.email),
      createUserSupabaseTestClient(setup.vendor.email),
      createUserSupabaseTestClient(outsider.email),
    ]);

    await fundAllRemainingMilestonesWithAdmin({
      track: 'host_to_company',
      contractId: setup.event.id,
      payerEmail: setup.host.email,
    });
    const t1Rows = (await readMilestonesForEventWithAdmin(setup.event.id)).filter(
      (m) => m.track === 'host_to_company'
    );
    const t1Adv = t1Rows.find((m) => m.sequence_order === 1)!;
    const t1Payments = await readPaymentsForMilestoneWithAdmin(t1Adv.id);
    const inboundPaymentId = t1Payments[0]!.id;

    // 1. Only payee can call request_milestone_release; contact info redacted & >500 chars rejected
    const [hostReqErr, outReqErr, longNoteErr] = await Promise.all([
      requestMilestoneReleaseViaClient(hostSession.client, t1Adv.id, 'Host hijack'),
      requestMilestoneReleaseViaClient(outSession.client, t1Adv.id, 'Outsider hijack'),
      requestMilestoneReleaseViaClient(compSession.client, t1Adv.id, 'x'.repeat(501)),
    ]);
    expect(hostReqErr.error).not.toBeNull();
    expect(outReqErr.error).not.toBeNull();
    expect(longNoteErr.error).not.toBeNull();

    const { error: validReqErr } = await requestMilestoneReleaseViaClient(
      compSession.client,
      t1Adv.id,
      'Completed kick-off, call 01711223344 or mail me@example.com'
    );
    expect(validReqErr).toBeNull();
    const t1AdvPostReq = await readEscrowMilestoneByIdWithAdmin(t1Adv.id);
    expect(t1AdvPostReq?.release_note).not.toContain('01711223344');
    expect(t1AdvPostReq?.release_note).not.toContain('me@example.com');

    // 2. Only payer can call approve_milestone_release (payee, vendor, outsider denied)
    const [compAppErr, vendAppErr, outAppErr] = await Promise.all([
      approveMilestoneReleaseViaClient(compSession.client, t1Adv.id),
      approveMilestoneReleaseViaClient(vendSession.client, t1Adv.id),
      approveMilestoneReleaseViaClient(outSession.client, t1Adv.id),
    ]);
    expect(compAppErr.error).not.toBeNull();
    expect(vendAppErr.error).not.toBeNull();
    expect(outAppErr.error).not.toBeNull();

    // 3. Non-admin cannot call admin_log_payout; authenticated/anon cannot call process_auto_approvals, settle_milestone_release, complete_*_internal, or superseded S8 confirm RPCs
    const [
      nonAdminPayout,
      userAutoApp,
      anonAutoApp,
      userSettle,
      userCompBkg,
      userCompEvt,
      revokedBkgComp,
      revokedEvtComp,
    ] = await Promise.all([
      adminLogPayoutViaClient(compSession.client, {
        milestoneId: t1Adv.id,
        reference: 'FAKE-REF-123',
      }),
      callRawRpcViaClient(compSession.client, 'process_auto_approvals'),
      callRawRpcViaClient(anonClient, 'process_auto_approvals'),
      callRawRpcViaClient(hostSession.client, 'settle_milestone_release', {
        p_milestone_id: t1Adv.id,
      }),
      callRawRpcViaClient(hostSession.client, 'complete_booking_internal', {
        p_booking_id: setup.booking.id,
      }),
      callRawRpcViaClient(hostSession.client, 'complete_event_internal', {
        p_event_id: setup.event.id,
      }),
      confirmBookingCompletedViaCompanyClient(compSession.client, setup.booking.id),
      confirmEventCompletedViaHostClient(hostSession.client, setup.event.id),
    ]);
    expect(nonAdminPayout.error).not.toBeNull();
    expect(userAutoApp.error).not.toBeNull();
    expect(anonAutoApp.error).not.toBeNull();
    expect(userSettle.error).not.toBeNull();
    expect(userCompBkg.error).not.toBeNull();
    expect(userCompEvt.error).not.toBeNull();
    expect(revokedBkgComp.error).not.toBeNull();
    expect(revokedEvtComp.error).not.toBeNull();

    // 4. Direct client UPDATE on escrow_milestones (including new release/payout columns) and direct INSERT on payments are denied
    const [msDirectUpd, payDirectIns] = await Promise.all([
      hostSession.client
        .from('escrow_milestones')
        .update({ status: 'released', approved_at: new Date().toISOString() })
        .eq('id', t1Adv.id),
      compSession.client.from('payments').insert({
        payment_reference: `PKP-FORGE-${runId}`,
        payer_id: setup.company.userId,
        purpose: 'payout',
        gateway: 'manual_bank',
        amount: 5000,
      }),
    ]);
    expect(msDirectUpd.error).not.toBeNull();
    expect(payDirectIns.error).not.toBeNull();

    // 5. Receipt & ledger views enforce strict party ownership + no commission leak to payer
    const [outReceipt, hostReceipt, outLedger, hostLedger] = await Promise.all([
      getReceiptViaClient(outSession.client, inboundPaymentId),
      getReceiptViaClient(hostSession.client, inboundPaymentId),
      outSession.client
        .from('my_payment_ledger')
        .select('id')
        .eq('id', inboundPaymentId),
      hostSession.client
        .from('my_payment_ledger')
        .select('id, commission_amount, net_payout_amount')
        .eq('id', inboundPaymentId)
        .single(),
    ]);
    expect(outReceipt.error).not.toBeNull();
    expect(hostReceipt.error).toBeNull();
    expect((hostReceipt.data as Record<string, unknown>).show_commission).toBe(false);
    expect((hostReceipt.data as Record<string, unknown>).commission_amount).toBeNull();
    expect(outLedger.data ?? []).toHaveLength(0);
    expect(hostLedger.data?.commission_amount).toBeNull();
    expect(hostLedger.data?.net_payout_amount).toBeNull();

    // Also approve & confirm company receipt exposes payout advice & commission to beneficiary only
    await approveMilestoneReleaseViaClient(hostSession.client, t1Adv.id);
    const t1AdvPayouts = await readPayoutPaymentsForMilestoneWithAdmin(t1Adv.id);
    expect(t1AdvPayouts).toHaveLength(1);
    const payoutId = t1AdvPayouts[0]!.id;

    const [hostPayoutReceipt, compPayoutReceipt] = await Promise.all([
      getReceiptViaClient(hostSession.client, payoutId),
      getReceiptViaClient(compSession.client, payoutId),
    ]);
    expect(hostPayoutReceipt.error).not.toBeNull();
    expect(compPayoutReceipt.error).toBeNull();
    expect((compPayoutReceipt.data as Record<string, unknown>).show_commission).toBe(
      true
    );
  });

  test('all 5 concurrency races: duplicate request, duplicate approve, approve vs process_auto_approvals, Track 1 final vs accept_quotation, and exact-once counters', async ({}, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium-desktop',
      'Concurrency suite runs once on chromium-desktop.'
    );
    test.setTimeout(180_000);

    const runId = createTestRunId('s11bcon');
    const todayDhaka = getTodayInDhaka();
    const futureDate = addDaysToDhakaDate(todayDhaka, 15);
    const pastDate = addDaysToDhakaDate(todayDhaka, -3);

    const setup = await createThrowawayPendingBookingSetup({
      runId,
      labelPrefix: 's11bcon',
      eventDate: futureDate,
      serviceDate: futureDate,
    });
    const extraVendor = await createThrowawayVerifiedVendor({
      email: buildTestEmail('s11bcon.v2', runId),
      fullName: `ExtraVendor ${runId}`,
      businessName: `ExtraSound ${runId}`,
    });
    createdUserIds.push(
      setup.host.userId,
      setup.company.userId,
      setup.vendor.userId,
      extraVendor.userId
    );

    const [hostSession, compSession, vendSession, extraVendSession] =
      await Promise.all([
        createUserSupabaseTestClient(setup.host.email),
        createUserSupabaseTestClient(setup.company.email),
        createUserSupabaseTestClient(setup.vendor.email),
        createUserSupabaseTestClient(extraVendor.email),
      ]);

    await fundAllRemainingMilestonesWithAdmin({
      track: 'host_to_company',
      contractId: setup.event.id,
      payerEmail: setup.host.email,
    });
    await fundAllRemainingMilestonesWithAdmin({
      track: 'company_to_vendor',
      contractId: setup.booking.id,
      payerEmail: setup.company.email,
    });

    const t1Rows = (await readMilestonesForEventWithAdmin(setup.event.id)).filter(
      (m) => m.track === 'host_to_company'
    );
    const t1Adv = t1Rows.find((m) => m.sequence_order === 1)!;
    const t1Mid = t1Rows.find((m) => m.sequence_order === 2)!;
    const t1Final = t1Rows.find((m) => m.sequence_order === 3)!;

    // Race 1: Concurrent request_milestone_release x2 on t1Adv -> 1 succeeds, 1 fails
    const [req1, req2] = await Promise.all([
      requestMilestoneReleaseViaClient(compSession.client, t1Adv.id, 'Req 1'),
      requestMilestoneReleaseViaClient(compSession.client, t1Adv.id, 'Req 2'),
    ]);
    expect([req1, req2].filter((r) => !r.error)).toHaveLength(1);
    expect([req1, req2].filter((r) => Boolean(r.error))).toHaveLength(1);

    // Race 2: Concurrent approve_milestone_release x2 on t1Adv -> 1 succeeds, 1 fails, 1 payout row
    const [app1, app2] = await Promise.all([
      approveMilestoneReleaseViaClient(hostSession.client, t1Adv.id),
      approveMilestoneReleaseViaClient(hostSession.client, t1Adv.id),
    ]);
    expect([app1, app2].filter((r) => !r.error)).toHaveLength(1);
    expect(await readPayoutPaymentsForMilestoneWithAdmin(t1Adv.id)).toHaveLength(1);

    // Race 3: Concurrent approve_milestone_release vs process_auto_approvals on due t1Mid -> single payout row
    await requestMilestoneReleaseViaClient(compSession.client, t1Mid.id, 'Mid req');
    await setMilestoneAutoApproveAfterWithAdmin(
      t1Mid.id,
      new Date(Date.now() - 3600_000).toISOString()
    );
    await Promise.all([
      approveMilestoneReleaseViaClient(hostSession.client, t1Mid.id),
      runProcessAutoApprovalsWithAdmin(),
    ]);
    const t1MidPost = await readEscrowMilestoneByIdWithAdmin(t1Mid.id);
    expect(t1MidPost?.status).toBe('released');
    expect(await readPayoutPaymentsForMilestoneWithAdmin(t1Mid.id)).toHaveLength(1);

    // Deliver & approve Track 2 final concurrently -> vendor completed_bookings_count increments ONCE
    await shiftBookingServiceDateWithAdmin(setup.booking.id, todayDhaka);
    await deliverBookingWithAdmin(setup.booking.id, setup.vendor.email);
    const t2Rows = await readTrack2MilestonesForBookingWithAdmin(setup.booking.id);
    const t2Final = t2Rows.find((m) => m.milestone_type === 'final')!;
    await requestMilestoneReleaseViaClient(vendSession.client, t2Final.id, 'Delivered');

    const vendPre = await readVendorByIdWithAdmin(setup.vendor.vendorId);
    const [t2App1, t2App2] = await Promise.all([
      approveMilestoneReleaseViaClient(compSession.client, t2Final.id),
      approveMilestoneReleaseViaClient(compSession.client, t2Final.id),
    ]);
    expect([t2App1, t2App2].filter((r) => !r.error)).toHaveLength(1);
    const vendPost = await readVendorByIdWithAdmin(setup.vendor.vendorId);
    expect(vendPost?.completed_bookings_count).toBe(
      (vendPre?.completed_bookings_count ?? 0) + 1
    );
    expect((await readBookingByIdWithAdmin(setup.booking.id))?.status).toBe(
      'completed'
    );

    // Prepare extra vendor quotation BEFORE setting event date to past, then race accept_quotation vs Track 1 final approval
    const catSound = await getVendorCategoryIdBySlugWithAdmin('sound-lighting');
    const svcSound = await seedVendorServiceWithAdmin({
      vendorId: extraVendor.vendorId,
      categoryId: catSound,
      title: `Race Sound ${runId}`,
      basePrice: 30_000,
      isActive: true,
    });
    const { data: rfq2Id } = await sendRfqViaCompanyClient(compSession.client, {
      eventId: setup.event.id,
      vendorId: extraVendor.vendorId,
      vendorServiceId: svcSound.id,
      categoryId: catSound,
      title: `Race RFQ ${runId}`,
      requirements: 'Sound setup concurrency race.',
      serviceDate: futureDate,
      guestOrUnitCount: 1,
      deliveryLocation: 'Dhaka Hall',
      responseDeadlineIso: new Date(Date.now() + 24 * 3600_000).toISOString(),
    });
    const { data: q2Id } = await submitQuotationViaVendorClient(
      extraVendSession.client,
      {
        rfqId: rfq2Id!,
        quotedAmount: 30_000,
        lineItems: [{ title: 'PA Rig', quantity: 1, unit_price: 30_000 }],
      }
    );

    // Shift event date to past, mark ready & request Track 1 final
    await setEventDateWithAdmin(setup.event.id, pastDate, null);
    await markEventReadyWithAdmin(setup.event.id, setup.company.email);
    await requestMilestoneReleaseViaClient(compSession.client, t1Final.id, 'Final race');

    const compPre = await readCompanyByIdWithAdmin(setup.company.companyId);

    // Race 4: Track 1 final approve_milestone_release vs accept_quotation (serialized on events FOR UPDATE)
    const [finalRes, accRes] = await Promise.all([
      approveMilestoneReleaseViaClient(hostSession.client, t1Final.id),
      acceptQuotationViaCompanyClient(compSession.client, q2Id!),
    ]);

    const evtPost = await readEventByIdWithAdmin(setup.event.id);
    const compPost = await readCompanyByIdWithAdmin(setup.company.companyId);

    if (!finalRes.error) {
      // Event completed first -> accept_quotation must have failed, event is completed, company count +1
      expect(accRes.error).not.toBeNull();
      expect(evtPost?.status).toBe('completed');
      expect(compPost?.completed_events_count).toBe(
        (compPre?.completed_events_count ?? 0) + 1
      );
      expect(await readPayoutPaymentsForMilestoneWithAdmin(t1Final.id)).toHaveLength(
        1
      );
    } else {
      // accept_quotation won first -> new booking opened -> final approval MUST have failed with open vendor bookings!
      expect(accRes.error).toBeNull();
      expect(finalRes.error?.message).toContain('open vendor bookings');
      expect(evtPost?.status).toBe('in_progress');
      expect(compPost?.completed_events_count).toBe(
        compPre?.completed_events_count ?? 0
      );
      expect(await readPayoutPaymentsForMilestoneWithAdmin(t1Final.id)).toHaveLength(
        0
      );
    }
  });
});
