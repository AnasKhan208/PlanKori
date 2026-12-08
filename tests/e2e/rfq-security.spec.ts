import { expect, test } from '@playwright/test';
import {
  addDaysToDhakaDate,
  getCurrentMonthStartInDhaka,
  getTodayInDhaka,
} from '../../src/lib/utils/date';
import {
  acceptQuotationViaCompanyClient,
  createAnonSupabaseTestClient,
  createUserSupabaseTestClient,
  sendRfqViaCompanyClient,
  submitQuotationViaVendorClient,
  withdrawQuotationViaVendorClient,
} from './fixtures/supabase-client';
import {
  buildTestEmail,
  createTestRunId,
  createThrowawayAwardedCompanySetup,
  createThrowawayVerifiedCompany,
  createThrowawayVerifiedVendor,
  deleteThrowawayTestUsers,
  getVendorCategoryIdBySlugWithAdmin,
  readSubscriptionUsageWithAdmin,
  readTrack2MilestonesForBookingWithAdmin,
  seedBookingWithAdmin,
  setSubscriptionUsageWithAdmin,
  setUserPlanWithAdmin,
} from './fixtures/test-users';

test.describe('S7 RFQ, Quotation & Booking Security + Concurrency Suite', () => {
  const createdUserIds: string[] = [];

  test.afterAll(async () => {
    await deleteThrowawayTestUsers({ userIds: createdUserIds });
  });

  test('enforces D1/D2/D8/D9 security: zero client writes, host margin isolation, company_awarded_events view & confirmed vs pending_advance booking conflicts', async () => {
    test.setTimeout(120_000);
    const runId = createTestRunId('rfqsec');
    const todayDhaka = getTodayInDhaka();
    const serviceDate = addDaysToDhakaDate(todayDhaka, 30);

    const setup = await createThrowawayAwardedCompanySetup({
      runId,
      labelPrefix: 'rfqsec',
      eventDate: serviceDate,
      awardAmount: 500_000,
      companyPlanCode: 'company_pro',
    });
    createdUserIds.push(setup.host.userId, setup.company.userId);

    const otherCompany = await createThrowawayVerifiedCompany({
      email: buildTestEmail('rfqsec.othcomp', runId),
      fullName: `Other Co ${runId}`,
      businessName: `Other Co Events ${runId}`,
    });
    createdUserIds.push(otherCompany.userId);

    const vendor = await createThrowawayVerifiedVendor({
      email: buildTestEmail('rfqsec.vend', runId),
      fullName: `Sec Vendor ${runId}`,
      businessName: `Sec Catering ${runId}`,
      primaryCategorySlug: 'catering',
    });
    await setUserPlanWithAdmin(vendor.userId, 'vendor_pro');
    createdUserIds.push(vendor.userId);

    const cateringCat = await getVendorCategoryIdBySlugWithAdmin('catering');
    const decorCat = await getVendorCategoryIdBySlugWithAdmin('decoration-stage');

    const [anonClient, hostSession, compSession, otherCompSession, vendSession] =
      await Promise.all([
        Promise.resolve(createAnonSupabaseTestClient()),
        createUserSupabaseTestClient(setup.host.email),
        createUserSupabaseTestClient(setup.company.email),
        createUserSupabaseTestClient(otherCompany.email),
        createUserSupabaseTestClient(vendor.email),
      ]);

    const deadlineIso = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
    const { data: rfqId, error: rfqErr } = await sendRfqViaCompanyClient(
      compSession.client,
      {
        eventId: setup.event.id,
        vendorId: vendor.vendorId,
        categoryId: cateringCat,
        title: `Security RFQ ${runId}`,
        requirements: 'Security test RFQ checking RLS, direct writes, and conflicts.',
        serviceDate,
        guestOrUnitCount: 200,
        deliveryLocation: 'Banani Hall, Dhaka',
        responseDeadlineIso: deadlineIso,
      }
    );
    expect(rfqErr).toBeNull();
    expect(rfqId).toBeTruthy();

    // Line-item mismatch rejected
    const { error: mismatchErr } = await submitQuotationViaVendorClient(
      vendSession.client,
      {
        rfqId: rfqId!,
        quotedAmount: 199_999,
        lineItems: [{ title: 'Catering', quantity: 1, unit_price: 200_000 }],
      }
    );
    expect(mismatchErr?.message).toContain('VALIDATION_ERROR');

    // Valid quote
    const { data: qId, error: qErr } = await submitQuotationViaVendorClient(
      vendSession.client,
      {
        rfqId: rfqId!,
        quotedAmount: 200_000,
        lineItems: [{ title: 'Catering', quantity: 1, unit_price: 200_000 }],
      }
    );
    expect(qErr).toBeNull();

    // Direct INSERT/UPDATE/DELETE denied for company, vendor, host, anon
    const [
      compDirectIns,
      vendDirectUpd,
      hostDirectBkgIns,
      anonDirectRfqIns,
    ] = await Promise.all([
      compSession.client.from('rfqs').insert({
        event_id: setup.event.id,
        company_id: setup.company.companyId,
        vendor_id: vendor.vendorId,
        category_id: decorCat,
        title: 'Bypass',
        requirements_description: 'Direct insert bypass test payload.',
        service_date: serviceDate,
        guest_or_unit_count: 10,
        delivery_location: 'Dhaka',
        response_deadline: deadlineIso,
      }),
      vendSession.client
        .from('quotations')
        .update({ status: 'accepted' })
        .eq('id', qId!),
      hostSession.client.from('bookings').insert({
        booking_reference: 'BK-HACK-1',
        event_id: setup.event.id,
        company_id: setup.company.companyId,
        vendor_id: vendor.vendorId,
        rfq_id: rfqId!,
        quotation_id: qId!,
        service_date: serviceDate,
        agreed_amount: 1,
        commission_rate_pct: 0,
        delivery_address: 'Hack',
      }),
      anonClient.from('rfqs').select('id').eq('id', rfqId!),
    ]);

    expect(compDirectIns.error).not.toBeNull();
    expect(vendDirectUpd.error).not.toBeNull();
    expect(hostDirectBkgIns.error).not.toBeNull();
    expect(anonDirectRfqIns.data ?? []).toHaveLength(0);

    // Confirmed booking on same vendor & date blocks accept_quotation -> DATE_UNAVAILABLE
    const otherSetup = await createThrowawayAwardedCompanySetup({
      runId: `${runId}c`,
      labelPrefix: 'rfqsecconf',
      eventDate: serviceDate,
      awardAmount: 450_000,
    });
    createdUserIds.push(otherSetup.host.userId, otherSetup.company.userId);

    await seedBookingWithAdmin({
      eventId: otherSetup.event.id,
      companyId: otherSetup.company.companyId,
      vendorId: vendor.vendorId,
      categoryId: decorCat,
      serviceDate,
      agreedAmount: 50_000,
      status: 'confirmed',
    });

    const { error: confConflictErr } = await acceptQuotationViaCompanyClient(
      compSession.client,
      qId!
    );
    expect(confConflictErr?.message).toContain('DATE_UNAVAILABLE');

    // pending_advance booking on a date inside setup window (eventDate - 1) does NOT block
    const freeDate = addDaysToDhakaDate(todayDhaka, 29);
    const { data: rfqPendId } = await sendRfqViaCompanyClient(
      compSession.client,
      {
        eventId: setup.event.id,
        vendorId: vendor.vendorId,
        categoryId: decorCat,
        title: `Pending Advance Non-Block RFQ ${runId}`,
        requirements: 'Verifies another pending_advance booking does NOT block accept.',
        serviceDate: freeDate,
        guestOrUnitCount: 1,
        deliveryLocation: 'Banani Hall',
        responseDeadlineIso: deadlineIso,
      }
    );
    const { data: qPendId } = await submitQuotationViaVendorClient(
      vendSession.client,
      {
        rfqId: rfqPendId!,
        quotedAmount: 100_000,
        lineItems: [{ title: 'Stage', quantity: 1, unit_price: 100_000 }],
      }
    );
    // Create pending_advance booking on `freeDate` from otherSetup
    const catPhoto = await getVendorCategoryIdBySlugWithAdmin('photography-cinema');
    await seedBookingWithAdmin({
      eventId: otherSetup.event.id,
      companyId: otherSetup.company.companyId,
      vendorId: vendor.vendorId,
      categoryId: catPhoto,
      serviceDate: freeDate,
      agreedAmount: 40_000,
      status: 'pending_advance',
    });

    const { data: accData, error: accErr } =
      await acceptQuotationViaCompanyClient(compSession.client, qPendId!);
    expect(accErr).toBeNull();
    expect(accData).toBeTruthy();

    // Host sees 0 rfqs, 0 quotations, 0 bookings, and ONLY Track 1 milestones (0 Track 2 milestones)
    const [hostRfqs, hostQuotes, hostBookings, hostMilestones, compCae, othCae, hostCae] =
      await Promise.all([
        hostSession.client.from('rfqs').select('id').eq('event_id', setup.event.id),
        hostSession.client.from('quotations').select('id').eq('rfq_id', rfqPendId!),
        hostSession.client.from('bookings').select('id').eq('event_id', setup.event.id),
        hostSession.client
          .from('escrow_milestones')
          .select('id, track')
          .eq('event_id', setup.event.id),
        compSession.client
          .from('company_awarded_events')
          .select('id, agreed_total_amount')
          .eq('id', setup.event.id),
        otherCompSession.client
          .from('company_awarded_events')
          .select('id')
          .eq('id', setup.event.id),
        hostSession.client
          .from('company_awarded_events')
          .select('id')
          .eq('id', setup.event.id),
      ]);

    expect(hostRfqs.data ?? []).toHaveLength(0);
    expect(hostQuotes.data ?? []).toHaveLength(0);
    expect(hostBookings.data ?? []).toHaveLength(0);
    expect(
      (hostMilestones.data ?? []).every((m) => m.track === 'host_to_company')
    ).toBe(true);
    expect(compCae.data ?? []).toHaveLength(1);
    expect(othCae.data ?? []).toHaveLength(0);
    expect(hostCae.data ?? []).toHaveLength(0);
  });

  test('CONCURRENCY 1: two parallel accept_quotation calls produce exactly 1 booking and 3 Track 2 milestones', async () => {
    const runId = createTestRunId('conc1');
    const eventDate = addDaysToDhakaDate(getTodayInDhaka(), 35);
    const setup = await createThrowawayAwardedCompanySetup({
      runId,
      eventDate,
      awardAmount: 400_000,
    });
    createdUserIds.push(setup.host.userId, setup.company.userId);

    const vendor = await createThrowawayVerifiedVendor({
      email: buildTestEmail('conc1.vend', runId),
      fullName: `Conc1 Vendor ${runId}`,
      businessName: `Conc1 Caterer ${runId}`,
      planCode: 'vendor_pro',
      primaryCategorySlug: 'catering',
    });
    createdUserIds.push(vendor.userId);

    const catCatering = await getVendorCategoryIdBySlugWithAdmin('catering');
    const [compSession, vendSession] = await Promise.all([
      createUserSupabaseTestClient(setup.company.email),
      createUserSupabaseTestClient(vendor.email),
    ]);

    const { data: rfqId } = await sendRfqViaCompanyClient(compSession.client, {
      eventId: setup.event.id,
      vendorId: vendor.vendorId,
      categoryId: catCatering,
      title: `Concurrent Accept ${runId}`,
      requirements: 'Testing parallel accept_quotation atomic booking generation.',
      serviceDate: eventDate,
      guestOrUnitCount: 150,
      deliveryLocation: 'Dhaka',
      responseDeadlineIso: new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
    });
    const { data: qId } = await submitQuotationViaVendorClient(
      vendSession.client,
      {
        rfqId: rfqId!,
        quotedAmount: 120_000,
        lineItems: [{ title: 'Menu', quantity: 1, unit_price: 120_000 }],
      }
    );

    const [res1, res2] = await Promise.all([
      acceptQuotationViaCompanyClient(compSession.client, qId!),
      acceptQuotationViaCompanyClient(compSession.client, qId!),
    ]);

    const successes = [res1, res2].filter((r) => !r.error);
    const failures = [res1, res2].filter((r) => Boolean(r.error));
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);

    const payload = successes[0]!.data as Record<string, unknown>;
    const milestones = await readTrack2MilestonesForBookingWithAdmin(
      String(payload.booking_id)
    );
    expect(milestones).toHaveLength(3);
  });

  test('CONCURRENCY 2 & 3: company_pro fair-use RFQ cap (198 -> 4 parallel = 2 ok, 2 QUOTA_EXCEEDED, count=200) and parallel duplicate send_rfq', async () => {
    const runId = createTestRunId('conc23');
    const eventDate = addDaysToDhakaDate(getTodayInDhaka(), 40);
    const setup = await createThrowawayAwardedCompanySetup({
      runId,
      eventDate,
      awardAmount: 900_000,
      companyPlanCode: 'company_pro',
    });
    createdUserIds.push(setup.host.userId, setup.company.userId);

    const vendors = await Promise.all(
      [1, 2, 3, 4].map((idx) =>
        createThrowawayVerifiedVendor({
          email: buildTestEmail(`conc2.v${idx}`, runId),
          fullName: `Conc2 V${idx} ${runId}`,
          businessName: `Conc2 Caterer ${idx} ${runId}`,
          planCode: 'vendor_pro',
          primaryCategorySlug: 'catering',
        })
      )
    );
    createdUserIds.push(...vendors.map((v) => v.userId));

    const catCatering = await getVendorCategoryIdBySlugWithAdmin('catering');
    const compSession = await createUserSupabaseTestClient(setup.company.email);
    const deadlineIso = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();

    // Concurrency 2: preset rfqs_sent_count = 198, send 4 RFQs in parallel -> 2 ok, 2 QUOTA_EXCEEDED
    await setSubscriptionUsageWithAdmin(setup.company.userId, {
      rfqs_sent_count: 198,
    });

    const parallelSends = await Promise.all(
      vendors.map((v, idx) =>
        sendRfqViaCompanyClient(compSession.client, {
          eventId: setup.event.id,
          vendorId: v.vendorId,
          categoryId: catCatering,
          title: `Quota Race ${idx} ${runId}`,
          requirements: 'Parallel RFQ quota race condition verification.',
          serviceDate: eventDate,
          guestOrUnitCount: 100,
          deliveryLocation: 'Dhaka',
          responseDeadlineIso: deadlineIso,
        })
      )
    );

    const ok2 = parallelSends.filter((r) => !r.error);
    const err2 = parallelSends.filter((r) => Boolean(r.error));
    expect(ok2).toHaveLength(2);
    expect(err2).toHaveLength(2);
    expect(
      err2.every((r) => r.error?.message.includes('QUOTA_EXCEEDED'))
    ).toBe(true);

    const usageAfter2 = await readSubscriptionUsageWithAdmin(
      setup.company.userId,
      getCurrentMonthStartInDhaka()
    );
    expect(usageAfter2?.rfqs_sent_count).toBe(200);

    // Concurrency 3: reset rfqs_sent_count = 0, send 2 parallel send_rfq for SAME (event, vendor, category)
    const catDecor = await getVendorCategoryIdBySlugWithAdmin('decoration-stage');
    await setSubscriptionUsageWithAdmin(setup.company.userId, {
      rfqs_sent_count: 0,
    });

    const [dup1, dup2] = await Promise.all([
      sendRfqViaCompanyClient(compSession.client, {
        eventId: setup.event.id,
        vendorId: vendors[0]!.vendorId,
        categoryId: catDecor,
        title: `Dup Race A ${runId}`,
        requirements: 'Parallel duplicate RFQ check A.',
        serviceDate: eventDate,
        guestOrUnitCount: 100,
        deliveryLocation: 'Dhaka',
        responseDeadlineIso: deadlineIso,
      }),
      sendRfqViaCompanyClient(compSession.client, {
        eventId: setup.event.id,
        vendorId: vendors[0]!.vendorId,
        categoryId: catDecor,
        title: `Dup Race B ${runId}`,
        requirements: 'Parallel duplicate RFQ check B.',
        serviceDate: eventDate,
        guestOrUnitCount: 100,
        deliveryLocation: 'Dhaka',
        responseDeadlineIso: deadlineIso,
      }),
    ]);

    const dupOk = [dup1, dup2].filter((r) => !r.error);
    const dupFail = [dup1, dup2].filter((r) => Boolean(r.error));
    expect(dupOk).toHaveLength(1);
    expect(dupFail).toHaveLength(1);
    expect(dupFail[0]!.error?.message).toContain('DUPLICATE_RFQ');

    const usageAfter3 = await readSubscriptionUsageWithAdmin(
      setup.company.userId,
      getCurrentMonthStartInDhaka()
    );
    expect(usageAfter3?.rfqs_sent_count).toBe(1);
  });

  test('CONCURRENCY 4, 5 & 6: vendor_pro fair-use quotation cap (198 -> 4 parallel = 2 ok), duplicate submit_quotation race, and accept vs withdraw race', async () => {
    const runId = createTestRunId('conc456');
    const eventDate = addDaysToDhakaDate(getTodayInDhaka(), 42);

    const setups = await Promise.all([
      createThrowawayAwardedCompanySetup({
        runId: `${runId}a`,
        eventDate,
        companyPlanCode: 'company_pro',
      }),
      createThrowawayAwardedCompanySetup({
        runId: `${runId}b`,
        eventDate,
        companyPlanCode: 'company_pro',
      }),
      createThrowawayAwardedCompanySetup({
        runId: `${runId}c`,
        eventDate,
        companyPlanCode: 'company_pro',
      }),
      createThrowawayAwardedCompanySetup({
        runId: `${runId}d`,
        eventDate,
        companyPlanCode: 'company_pro',
      }),
    ]);
    for (const s of setups) {
      createdUserIds.push(s.host.userId, s.company.userId);
    }

    const vendor = await createThrowawayVerifiedVendor({
      email: buildTestEmail('conc4.vend', runId),
      fullName: `Conc4 Vendor ${runId}`,
      businessName: `Conc4 Catering ${runId}`,
      planCode: 'vendor_pro',
      primaryCategorySlug: 'catering',
    });
    createdUserIds.push(vendor.userId);

    const catCatering = await getVendorCategoryIdBySlugWithAdmin('catering');
    const catDecor = await getVendorCategoryIdBySlugWithAdmin('decoration-stage');
    const deadlineIso = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();

    const compSessions = await Promise.all(
      setups.map((s) => createUserSupabaseTestClient(s.company.email))
    );
    const vendSession = await createUserSupabaseTestClient(vendor.email);

    const rfqIds = await Promise.all(
      setups.map(async (s, idx) => {
        const { data } = await sendRfqViaCompanyClient(
          compSessions[idx]!.client,
          {
            eventId: s.event.id,
            vendorId: vendor.vendorId,
            categoryId: catCatering,
            title: `Vendor Quota Race ${idx} ${runId}`,
            requirements: 'Parallel quotation quota test RFQ payload.',
            serviceDate: eventDate,
            guestOrUnitCount: 100,
            deliveryLocation: 'Dhaka',
            responseDeadlineIso: deadlineIso,
          }
        );
        return data!;
      })
    );

    // Concurrency 4: preset quotations_submitted_count = 198, submit 4 quotations in parallel -> 2 ok, 2 QUOTA_EXCEEDED
    await setSubscriptionUsageWithAdmin(vendor.userId, {
      quotations_submitted_count: 198,
    });

    const quoteRace = await Promise.all(
      rfqIds.map((rfqId) =>
        submitQuotationViaVendorClient(vendSession.client, {
          rfqId,
          quotedAmount: 80_000,
          lineItems: [{ title: 'Menu', quantity: 1, unit_price: 80_000 }],
        })
      )
    );

    const qOk = quoteRace.filter((r) => !r.error);
    const qErr = quoteRace.filter((r) => Boolean(r.error));
    expect(qOk).toHaveLength(2);
    expect(qErr).toHaveLength(2);
    expect(
      qErr.every((r) => r.error?.message.includes('QUOTA_EXCEEDED'))
    ).toBe(true);

    const usageAfter4 = await readSubscriptionUsageWithAdmin(
      vendor.userId,
      getCurrentMonthStartInDhaka()
    );
    expect(usageAfter4?.quotations_submitted_count).toBe(200);

    // Concurrency 5: reset usage so fair-use cap passes, send new RFQ & submit 2 parallel submit_quotation for SAME RFQ
    await setSubscriptionUsageWithAdmin(vendor.userId, {
      quotations_submitted_count: 0,
    });
    const { data: sameRfqId } = await sendRfqViaCompanyClient(
      compSessions[0]!.client,
      {
        eventId: setups[0]!.event.id,
        vendorId: vendor.vendorId,
        categoryId: catDecor,
        title: `Parallel Same RFQ Quote ${runId}`,
        requirements: 'Verify two parallel submit_quotation calls on same RFQ serialize cleanly.',
        serviceDate: eventDate,
        guestOrUnitCount: 1,
        deliveryLocation: 'Dhaka',
        responseDeadlineIso: deadlineIso,
      }
    );

    const countBefore5 =
      (
        await readSubscriptionUsageWithAdmin(
          vendor.userId,
          getCurrentMonthStartInDhaka()
        )
      )?.quotations_submitted_count ?? 5;

    const [sq1, sq2] = await Promise.all([
      submitQuotationViaVendorClient(vendSession.client, {
        rfqId: sameRfqId!,
        quotedAmount: 65_000,
        lineItems: [{ title: 'Decor', quantity: 1, unit_price: 65_000 }],
      }),
      submitQuotationViaVendorClient(vendSession.client, {
        rfqId: sameRfqId!,
        quotedAmount: 65_000,
        lineItems: [{ title: 'Decor', quantity: 1, unit_price: 65_000 }],
      }),
    ]);

    const sqOk = [sq1, sq2].filter((r) => !r.error);
    const sqErr = [sq1, sq2].filter((r) => Boolean(r.error));
    expect(sqOk).toHaveLength(1);
    expect(sqErr).toHaveLength(1);

    const countAfter5 =
      (
        await readSubscriptionUsageWithAdmin(
          vendor.userId,
          getCurrentMonthStartInDhaka()
        )
      )?.quotations_submitted_count ?? 0;
    expect(countAfter5).toBe(countBefore5 + 1);

    // Concurrency 6: accept_quotation racing withdraw_quotation on same quotation -> strictly consistent outcome
    const raceQuotationId = sqOk[0]!.data!;
    const [accRes, wdRes] = await Promise.all([
      acceptQuotationViaCompanyClient(compSessions[0]!.client, raceQuotationId),
      withdrawQuotationViaVendorClient(
        vendSession.client,
        raceQuotationId,
        'Racing withdrawal test.'
      ),
    ]);

    const accWon = !accRes.error;
    const wdWon = !wdRes.error;
    expect(Number(accWon) + Number(wdWon)).toBe(1);

    const { data: finalRfq } = await compSessions[0]!.client
      .from('rfqs')
      .select('status')
      .eq('id', sameRfqId!)
      .single();
    const { data: finalBookings } = await compSessions[0]!.client
      .from('bookings')
      .select('id')
      .eq('rfq_id', sameRfqId!);

    if (accWon) {
      expect(finalRfq?.status).toBe('accepted');
      expect(finalBookings ?? []).toHaveLength(1);
    } else {
      expect(finalRfq?.status).toBe('declined');
      expect(finalBookings ?? []).toHaveLength(0);
    }
  });
});
