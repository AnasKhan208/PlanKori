import { expect, test } from '@playwright/test';
import { addDaysToDhakaDate, getTodayInDhaka } from '../../src/lib/utils/date';
import {
  acceptQuotationViaCompanyClient,
  approveMilestoneReleaseViaClient,
  confirmBookingCompletedViaCompanyClient,
  confirmEventCompletedViaHostClient,
  createAnonSupabaseTestClient,
  createUserSupabaseTestClient,
  requestMilestoneReleaseViaClient,
  sendRfqViaCompanyClient,
  submitQuotationViaVendorClient,
  upsertEventTaskViaCompanyClient,
} from './fixtures/supabase-client';
import {
  confirmBookingWithAdmin,
  createTestRunId,
  createThrowawayAwardedCompanySetup,
  createThrowawayPendingBookingSetup,
  createThrowawayVerifiedCompany,
  deleteThrowawayTestUsers,
  fundAllRemainingMilestonesWithAdmin,
  getVendorCategoryIdBySlugWithAdmin,
  listEventTasksForEventWithAdmin,
  listVendorAvailabilityWithAdmin,
  readCompanyByIdWithAdmin,
  readMilestonesForEventWithAdmin,
  readPayoutPaymentsForMilestoneWithAdmin,
  readTrack2MilestonesForBookingWithAdmin,
  readVendorByIdWithAdmin,
  releaseBookingDatesWithAdmin,
  seedVendorServiceWithAdmin,
  setEventDateWithAdmin,
  setEventStatusWithAdmin,
  shiftBookingServiceDateWithAdmin,
  simulateAdvanceFunded,
} from './fixtures/test-users';

test.describe('S8 RLS Security, Guard Triggers & Database Concurrency Tests', () => {
  const createdUserIds: string[] = [];

  test.afterAll(async () => {
    await deleteThrowawayTestUsers({ userIds: createdUserIds });
  });

  test('D1/D2/D4/D5 RLS & privilege invariants: client writes blocked on event_tasks, host masked views safe, service-role RPCs denied to users, D5 guard triggers block owner tampering', async ({ }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium-desktop',
      'DB/RPC security invariants run once on chromium-desktop.'
    );
    test.setTimeout(120_000);

    const runId = createTestRunId('s8sec');
    const eventDate = addDaysToDhakaDate(getTodayInDhaka(), 18);
    const setup = await createThrowawayPendingBookingSetup({
      runId,
      labelPrefix: 's8sec',
      eventDate,
    });
    createdUserIds.push(
      setup.host.userId,
      setup.company.userId,
      setup.vendor.userId
    );

    const [hostSession, compSession, vendSession, otherComp] = await Promise.all([
      createUserSupabaseTestClient(setup.host.email),
      createUserSupabaseTestClient(setup.company.email),
      createUserSupabaseTestClient(setup.vendor.email),
      createThrowawayVerifiedCompany({
        email: `e2e.s8sec.othco.${runId}@plankori.test`,
        fullName: 'Other Company Lead',
        businessName: `Other Co ${runId}`,
      }),
    ]);
    createdUserIds.push(otherComp.userId);
    const otherCompSession = await createUserSupabaseTestClient(otherComp.email);
    const anonClient = createAnonSupabaseTestClient();

    // Seed 1 visible + 1 internal task via RPC
    const { data: visTaskId } = await upsertEventTaskViaCompanyClient(
      compSession.client,
      {
        eventId: setup.event.id,
        title: 'Visible Stage Walkthrough',
        bookingId: setup.booking.id,
        isVisibleToHost: true,
        status: 'in_progress',
      }
    );
    const { data: hidTaskId } = await upsertEventTaskViaCompanyClient(
      compSession.client,
      {
        eventId: setup.event.id,
        title: 'Hidden Cost Note',
        isVisibleToHost: false,
        status: 'todo',
      }
    );
    expect(visTaskId).toBeTruthy();
    expect(hidTaskId).toBeTruthy();

    // 1. D1: Direct INSERT / UPDATE / DELETE on event_tasks must fail for owning company & vendor
    const [directIns, directUpd, directDel] = await Promise.all([
      compSession.client.from('event_tasks').insert({
        event_id: setup.event.id,
        company_id: setup.company.companyId,
        title: 'Direct Insert Attempt',
      }),
      vendSession.client
        .from('event_tasks')
        .update({ is_visible_to_host: false })
        .eq('id', visTaskId!),
      compSession.client.from('event_tasks').delete().eq('id', visTaskId!),
    ]);
    expect(directIns.error).not.toBeNull();
    expect(directUpd.error).not.toBeNull();
    expect(directDel.error).not.toBeNull();

    // 2. D2: Host base table event_tasks, bookings & Track 2 escrow_milestones return 0 rows
    const [hostBaseTasks, hostBaseBookings, hostT2Milestones, othCompTasks] =
      await Promise.all([
        hostSession.client
          .from('event_tasks')
          .select('id')
          .eq('event_id', setup.event.id),
        hostSession.client
          .from('bookings')
          .select('id')
          .eq('event_id', setup.event.id),
        hostSession.client
          .from('escrow_milestones')
          .select('id')
          .eq('event_id', setup.event.id)
          .eq('track', 'company_to_vendor'),
        otherCompSession.client
          .from('event_tasks')
          .select('id')
          .eq('event_id', setup.event.id),
      ]);
    expect(hostBaseTasks.data ?? []).toHaveLength(0);
    expect(hostBaseBookings.data ?? []).toHaveLength(0);
    expect(hostT2Milestones.data ?? []).toHaveLength(0);
    expect(othCompTasks.data ?? []).toHaveLength(0);

    // 3. D2: Host masked views return strictly visible task & safe category status columns; anon sees nothing
    const [hostMaskedTasks, hostMaskedBookings, anonMasked] = await Promise.all([
      hostSession.client
        .from('host_event_tasks')
        .select('id, event_id, title, status, display_order')
        .eq('event_id', setup.event.id),
      hostSession.client
        .from('host_event_booking_status')
        .select('event_id, vendor_category_id, status, service_date')
        .eq('event_id', setup.event.id),
      anonClient.from('host_event_tasks').select('id').eq('event_id', setup.event.id),
    ]);
    expect(hostMaskedTasks.data ?? []).toHaveLength(1);
    expect(hostMaskedTasks.data![0]!.id).toBe(visTaskId);
    expect(hostMaskedBookings.data ?? []).toHaveLength(1);
    expect(anonMasked.error).not.toBeNull();

    // 4. D4/D5: Service-role-only & revoked S8 completion RPCs rejected for authenticated callers
    const [userConfirm, userRelease, revokedBkgComp, revokedEvtComp] = await Promise.all([
      compSession.client.rpc('confirm_booking', { p_booking_id: setup.booking.id }),
      compSession.client.rpc('release_booking_dates', { p_booking_id: setup.booking.id }),
      confirmBookingCompletedViaCompanyClient(compSession.client, setup.booking.id),
      confirmEventCompletedViaHostClient(hostSession.client, setup.event.id),
    ]);
    expect(userConfirm.error).not.toBeNull();
    expect(userRelease.error).not.toBeNull();
    expect(revokedBkgComp.error).not.toBeNull();
    expect(revokedEvtComp.error).not.toBeNull();

    // 5. D5: Guard triggers STILL block direct owner tampering of sensitive columns
    const [profTamper, compCntTamper, compVerTamper, vendCntTamper, vendRatTamper] =
      await Promise.all([
        hostSession.client
          .from('profiles')
          .update({ role: 'admin' })
          .eq('id', setup.host.userId),
        compSession.client
          .from('companies')
          .update({ completed_events_count: 99 })
          .eq('id', setup.company.companyId),
        compSession.client
          .from('companies')
          .update({ verification_status: 'rejected' })
          .eq('id', setup.company.companyId),
        vendSession.client
          .from('vendors')
          .update({ completed_bookings_count: 88 })
          .eq('id', setup.vendor.vendorId),
        vendSession.client
          .from('vendors')
          .update({ avg_rating: 5 })
          .eq('id', setup.vendor.vendorId),
      ]);
    expect(profTamper.error).not.toBeNull();
    expect(compCntTamper.error).not.toBeNull();
    expect(compVerTamper.error).not.toBeNull();
    expect(vendCntTamper.error).not.toBeNull();
    expect(vendRatTamper.error).not.toBeNull();
  });

  test('Concurrency 1 & 2: two overlapping confirm_booking calls race atomically (no partial lock) and confirm_booking vs set_vendor_availability serializes safely', async ({ }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium-desktop',
      'Concurrency suite runs once on chromium-desktop.'
    );
    test.setTimeout(150_000);

    const runId = createTestRunId('s8con1');
    const d1 = addDaysToDhakaDate(getTodayInDhaka(), 30);
    const d2 = addDaysToDhakaDate(getTodayInDhaka(), 31);
    const d3 = addDaysToDhakaDate(getTodayInDhaka(), 32);

    // Booking A spans d1..d2, Booking B spans d2..d3 on the SAME vendor!
    const setupA = await createThrowawayPendingBookingSetup({
      runId,
      labelPrefix: 's8con1a',
      eventDate: d1,
      serviceDate: d1,
      serviceEndDate: d2,
      categorySlug: 'catering',
    });
    createdUserIds.push(
      setupA.host.userId,
      setupA.company.userId,
      setupA.vendor.userId
    );

    const setupB = await createThrowawayAwardedCompanySetup({
      runId: `${runId}b`,
      labelPrefix: 's8con1b',
      eventDate: d2,
      eventEndDate: d3,
      awardAmount: 450_000,
    });
    createdUserIds.push(setupB.host.userId, setupB.company.userId);

    const catDecor = await getVendorCategoryIdBySlugWithAdmin('decoration-stage');
    const [compBSession, vendSession] = await Promise.all([
      createUserSupabaseTestClient(setupB.company.email),
      createUserSupabaseTestClient(setupA.vendor.email),
    ]);
    const svcDecor = await seedVendorServiceWithAdmin({
      vendorId: setupA.vendor.vendorId,
      categoryId: catDecor,
      title: `Overlap Decor ${runId}`,
      basePrice: 60_000,
      isActive: true,
    });

    const deadlineIso = new Date(Date.now() + 48 * 3600_000).toISOString();
    const { data: rfqBId } = await sendRfqViaCompanyClient(compBSession.client, {
      eventId: setupB.event.id,
      vendorId: setupA.vendor.vendorId,
      vendorServiceId: svcDecor.id,
      categoryId: catDecor,
      title: `Overlap RFQ B ${runId}`,
      requirements: 'Concurrency overlap confirmation check.',
      serviceDate: d2,
      guestOrUnitCount: 1,
      deliveryLocation: 'Banani Hall',
      responseDeadlineIso: deadlineIso,
    });
    const { data: qBId } = await submitQuotationViaVendorClient(vendSession.client, {
      rfqId: rfqBId!,
      quotedAmount: 60_000,
      lineItems: [{ title: 'Stage', quantity: 1, unit_price: 60_000 }],
    });
    const { data: accB } = await acceptQuotationViaCompanyClient(
      compBSession.client,
      qBId!
    );
    const bkgBId = (accB as Record<string, unknown>).booking_id as string;
    await shiftBookingServiceDateWithAdmin(bkgBId, d2, d3);

    // Concurrency Test 1: Race confirm_booking(A) and confirm_booking(B)
    const [resA, resB] = await Promise.allSettled([
      confirmBookingWithAdmin(setupA.booking.id),
      confirmBookingWithAdmin(bkgBId),
    ]);

    const fulfilled = [resA, resB].filter((r) => r.status === 'fulfilled');
    const rejected = [resA, resB].filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(String((rejected[0] as PromiseRejectedResult).reason)).toContain(
      'DATE_UNAVAILABLE'
    );

    const availRows = await listVendorAvailabilityWithAdmin(setupA.vendor.vendorId);
    const winnerId = resA.status === 'fulfilled' ? setupA.booking.id : bkgBId;
    const expectedLockedCount = winnerId === setupA.booking.id ? 2 : 2;
    const lockedRows = availRows.filter((r) => r.status === 'booked');
    expect(lockedRows).toHaveLength(expectedLockedCount);
    expect(lockedRows.every((r) => r.booking_id === winnerId)).toBe(true);

    // Release winner dates so we verify release_booking_dates cleans only that booking
    const released = await releaseBookingDatesWithAdmin(winnerId);
    expect(released).toBe(2);

    // Concurrency Test 2: confirm_booking(loserId) (still pending_advance, covers d2) vs vendor set_vendor_availability('available') on d2
    const loserId = winnerId === setupA.booking.id ? bkgBId : setupA.booking.id;
    const [confRace, vendRace] = await Promise.allSettled([
      confirmBookingWithAdmin(loserId),
      vendSession.client.rpc('set_vendor_availability', {
        p_dates: [d2],
        p_status: 'available',
        p_note: null,
      }),
    ]);
    expect(confRace.status).toBe('fulfilled');
    // Regardless of which acquired the vendor row lock first, d2 ends up 'booked'
    const availAfterRace2 = await listVendorAvailabilityWithAdmin(
      setupA.vendor.vendorId
    );
    const d2After = availAfterRace2.find((r) => r.available_date === d2);
    if (vendRace.status === 'fulfilled' && !vendRace.value.error) {
      // Vendor ran before confirm_booking -> confirm_booking overwrote it to booked!
      expect(d2After?.status).toBe('booked');
    } else {
      // Confirm ran first -> vendor got DATE_UNAVAILABLE -> d2 remained booked!
      expect(d2After?.status).toBe('booked');
    }
  });

  test('Concurrency 3, 4 & 5: checklist 100-task cap race, confirm_booking_completed counter idempotency, confirm_event_completed counter idempotency', async ({ }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium-desktop',
      'Concurrency suite runs once on chromium-desktop.'
    );
    test.setTimeout(180_000);

    const runId = createTestRunId('s8con2');
    const todayDhaka = getTodayInDhaka();
    const pastDate = addDaysToDhakaDate(todayDhaka, -3);
    const futureDate = addDaysToDhakaDate(todayDhaka, 20);

    const setup = await createThrowawayPendingBookingSetup({
      runId,
      labelPrefix: 's8con2',
      eventDate: futureDate,
      serviceDate: futureDate,
    });
    createdUserIds.push(
      setup.host.userId,
      setup.company.userId,
      setup.vendor.userId
    );

    const [hostSession, compSession, vendSession] = await Promise.all([
      createUserSupabaseTestClient(setup.host.email),
      createUserSupabaseTestClient(setup.company.email),
      createUserSupabaseTestClient(setup.vendor.email),
    ]);

    // Concurrency Test 3: Seed 98 tasks cleanly, then race 5 concurrent inserts -> total active <= 100
    for (let i = 1; i <= 98; i += 1) {
      const { error } = await upsertEventTaskViaCompanyClient(compSession.client, {
        eventId: setup.event.id,
        title: `Seed Cap Task ${i}`,
      });
      if (error) throw new Error(`Seed task ${i} failed: ${error.message}`);
    }

    const capRace = await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        upsertEventTaskViaCompanyClient(compSession.client, {
          eventId: setup.event.id,
          title: `Concurrent Cap Race Task ${n}`,
        })
      )
    );
    const capSuccess = capRace.filter((r) => !r.error).length;
    const capFailed = capRace.filter((r) => Boolean(r.error)).length;
    expect(capSuccess).toBe(2);
    expect(capFailed).toBe(3);

    const tasksInDb = await listEventTasksForEventWithAdmin(setup.event.id);
    expect(tasksInDb.filter((t) => t.status !== 'cancelled')).toHaveLength(100);

    // Move event & booking to ready-to-complete state & fund remaining milestones (S11b D5)
    await shiftBookingServiceDateWithAdmin(setup.booking.id, todayDhaka);
    await setEventDateWithAdmin(setup.event.id, pastDate, null);
    await simulateAdvanceFunded(setup.event.id);
    await fundAllRemainingMilestonesWithAdmin({
      track: 'company_to_vendor',
      contractId: setup.booking.id,
      payerEmail: setup.company.email,
    });
    await fundAllRemainingMilestonesWithAdmin({
      track: 'host_to_company',
      contractId: setup.event.id,
      payerEmail: setup.host.email,
    });

    await vendSession.client.rpc('start_delivery', {
      p_booking_id: setup.booking.id,
    });
    await vendSession.client.rpc('mark_delivered', {
      p_booking_id: setup.booking.id,
      p_note: 'Delivered on site.',
    });

    const t2Rows = await readTrack2MilestonesForBookingWithAdmin(setup.booking.id);
    const t2Final = t2Rows.find((m) => m.milestone_type === 'final')!;
    const { error: reqT2Err } = await requestMilestoneReleaseViaClient(
      vendSession.client,
      t2Final.id,
      'Delivered cleanly.'
    );
    expect(reqT2Err).toBeNull();

    // Concurrency Test 4: Two concurrent approve_milestone_release calls on Track 2 final -> vendor counter increments ONCE & single payout
    const vendPre = await readVendorByIdWithAdmin(setup.vendor.vendorId);
    const [bkgComp1, bkgComp2] = await Promise.all([
      approveMilestoneReleaseViaClient(compSession.client, t2Final.id),
      approveMilestoneReleaseViaClient(compSession.client, t2Final.id),
    ]);
    const bkgOkCount = [bkgComp1, bkgComp2].filter((r) => !r.error).length;
    expect(bkgOkCount).toBe(1);
    const vendPost = await readVendorByIdWithAdmin(setup.vendor.vendorId);
    expect(vendPost?.completed_bookings_count).toBe(
      (vendPre?.completed_bookings_count ?? 0) + 1
    );
    const t2Payouts = await readPayoutPaymentsForMilestoneWithAdmin(t2Final.id);
    expect(t2Payouts).toHaveLength(1);

    // Mark event ready & request Track 1 final release, then Concurrency Test 5: Two concurrent approve_milestone_release calls -> company counter increments ONCE
    await setEventStatusWithAdmin(setup.event.id, 'in_progress');
    const { error: readyErr } = await compSession.client.rpc('mark_event_ready', {
      p_event_id: setup.event.id,
    });
    expect(readyErr).toBeNull();

    const t1Rows = (await readMilestonesForEventWithAdmin(setup.event.id)).filter(
      (m) => m.track === 'host_to_company'
    );
    const t1Final = t1Rows.find((m) => m.milestone_type === 'final')!;
    const { error: reqT1Err } = await requestMilestoneReleaseViaClient(
      compSession.client,
      t1Final.id,
      'Event complete and ready.'
    );
    expect(reqT1Err).toBeNull();

    const compPre = await readCompanyByIdWithAdmin(setup.company.companyId);
    const [evtComp1, evtComp2] = await Promise.all([
      approveMilestoneReleaseViaClient(hostSession.client, t1Final.id),
      approveMilestoneReleaseViaClient(hostSession.client, t1Final.id),
    ]);
    const evtOkCount = [evtComp1, evtComp2].filter((r) => !r.error).length;
    expect(evtOkCount).toBe(1);
    const compPost = await readCompanyByIdWithAdmin(setup.company.companyId);
    expect(compPost?.completed_events_count).toBe(
      (compPre?.completed_events_count ?? 0) + 1
    );
    const t1Payouts = await readPayoutPaymentsForMilestoneWithAdmin(t1Final.id);
    expect(t1Payouts).toHaveLength(1);
  });
});
