import { expect, test } from '@playwright/test';
import {
  buildTestEmail,
  createScopedClientForTestUserWithAdmin,
  createTestRunId,
  createThrowawayAwardedCompanySetup,
  createThrowawayTestUser,
  createThrowawayVerifiedVendor,
  deleteThrowawayTestUsers,
  fundMilestoneViaMockCompleteWithAdmin,
  getVendorCategoryIdBySlugWithAdmin,
  readBookingByIdWithAdmin,
  readMilestonesForEventWithAdmin,
  readPaymentByReferenceWithAdmin,
  readPaymentsForMilestoneWithAdmin,
  readTrack2MilestonesForBookingWithAdmin,
  seedVendorServiceWithAdmin,
  setUserPhoneWithAdmin,
  setUserPlanWithAdmin,
} from './fixtures/test-users';
import { attachThrowawaySessionCookies } from './helpers/browser-session';
import { resetMockGateway, setMockGatewayMode } from './mock-gateway/client';
import { computeSslcommerzSignature } from '../../src/lib/payments/helpers';

test.describe.configure({ mode: 'serial' });

test.describe('S11a Payment Security, RLS & Concurrency Guards', () => {
  test.beforeEach(async () => {
    await resetMockGateway();
  });

  test.afterEach(async () => {
    await resetMockGateway();
  });

  test('payments RLS, column-level privilege exclusion, no client DML, and service-role-only RPC enforcement', async ({
    browser,
    request,
  }) => {
    const runId = createTestRunId('s11sec');
    const eventDate = new Date(Date.now() + 29 * 86_400_000)
      .toISOString()
      .slice(0, 10);

    const setup = await createThrowawayAwardedCompanySetup({
      runId,
      labelPrefix: 's11s',
      eventDate,
      awardAmount: 150_000,
    });
    const outsider = await createThrowawayTestUser({
      email: buildTestEmail('s11s.outsider', runId),
      fullName: `Outsider ${runId}`,
      role: 'host',
    });

    try {
      const milestones = await readMilestonesForEventWithAdmin(setup.event.id);
      const ms1 = milestones.find((m) => m.sequence_order === 1)!;

      await fundMilestoneViaMockCompleteWithAdmin({
        milestoneId: ms1.id,
        payerEmail: setup.host.email,
        gateway: 'sslcommerz',
      });

      const ms1Payments = await readPaymentsForMilestoneWithAdmin(ms1.id);
      expect(ms1Payments).toHaveLength(1);
      const ref = ms1Payments[0]!.payment_reference;
      const paymentId = ms1Payments[0]!.id;

      const hostClient = await createScopedClientForTestUserWithAdmin(
        setup.host.email
      );
      const companyClient = await createScopedClientForTestUserWithAdmin(
        setup.company.email
      );
      const outsiderClient = await createScopedClientForTestUserWithAdmin(
        outsider.email
      );

      // 1. Safe columns readable by payer & payee, hidden from outsider
      const safeCols =
        'id, payment_reference, payer_id, payee_id, purpose, gateway, subscription_id, milestone_id, amount, currency, status, gateway_trx_id, metadata, paid_at, created_at, updated_at';

      const { data: hostRows, error: hostReadErr } = await hostClient
        .from('payments')
        .select(safeCols)
        .eq('id', paymentId);
      expect(hostReadErr).toBeNull();
      expect(hostRows).toHaveLength(1);

      const { data: compRows, error: compReadErr } = await companyClient
        .from('payments')
        .select(safeCols)
        .eq('id', paymentId);
      expect(compReadErr).toBeNull();
      expect(compRows).toHaveLength(1);

      const { data: outsiderRows, error: outErr } = await outsiderClient
        .from('payments')
        .select(safeCols)
        .eq('id', paymentId);
      expect(outErr).toBeNull();
      expect(outsiderRows).toHaveLength(0);

      // 2. Column-level SELECT exclusion: sensitive gateway columns MUST fail with permission denied (42501)
      for (const secretCol of [
        'gateway_raw_payload',
        'gateway_session_key',
        'gateway_val_id',
        'failure_reason',
      ] as const) {
        const { error: colErr } = await hostClient
          .from('payments')
          .select(secretCol)
          .eq('id', paymentId);
        expect(colErr?.code).toBe('42501');
      }

      // 3. Direct client DML (INSERT/UPDATE/DELETE) on payments MUST fail
      const { error: insErr } = await hostClient.from('payments').insert({
        payment_reference: 'PKP-FORGED-00000001',
        payer_id: setup.host.userId,
        payee_id: setup.company.userId,
        purpose: 'host_escrow',
        gateway: 'sslcommerz',
        amount: 1000,
        currency: 'BDT',
        status: 'succeeded',
      });
      expect(insErr).not.toBeNull();
      expect(insErr?.code).toBe('42501');

      const { error: updErr } = await hostClient
        .from('payments')
        .update({ amount: 1 })
        .eq('id', paymentId);
      expect(updErr?.code).toBe('42501');

      const { error: delErr } = await hostClient
        .from('payments')
        .delete()
        .eq('id', paymentId);
      expect(delErr?.code).toBe('42501');

      // 4. Service-role-only RPCs MUST reject authenticated client (42501)
      const { error: compRpcErr } = await hostClient.rpc('complete_payment', {
        p_payment_reference: ref,
        p_gateway: 'sslcommerz',
        p_verified: { gateway_trx_id: 'FORGED', amount: '1.00', currency: 'BDT' },
      });
      expect(compRpcErr?.code).toBe('42501');

      const { error: failRpcErr } = await hostClient.rpc('fail_payment', {
        p_payment_reference: ref,
        p_gateway: 'sslcommerz',
        p_status: 'failed',
        p_reason: 'forged',
      });
      expect(failRpcErr?.code).toBe('42501');

      const { error: getGwErr } = await hostClient.rpc('get_payment_for_gateway', {
        p_payment_reference: ref,
      });
      expect(getGwErr?.code).toBe('42501');

      // 5. Unauthenticated & cross-user checks on /api/payments/reconcile & /api/payments/status
      const anonReconcile = await request.post('/api/payments/reconcile', {
        data: { paymentReference: ref },
      });
      expect(anonReconcile.status()).toBe(401);

      const anonStatus = await request.get(`/api/payments/status?ref=${ref}`);
      expect(anonStatus.status()).toBe(401);

      const outCtx = await browser.newContext();
      await attachThrowawaySessionCookies(outCtx, outsider.email);
      const outReconcile = await outCtx.request.post('/api/payments/reconcile', {
        data: { paymentReference: ref },
      });
      expect(outReconcile.status()).toBe(404);
      const outStatus = await outCtx.request.get(`/api/payments/status?ref=${ref}`);
      expect(outStatus.status()).toBe(404);
      await outCtx.close();

      // 6. Tampered IPN verify_sign on already-succeeded payment is ignored idempotently (200 ALREADY_PROCESSED),
      // while forged verify_sign on an initiated session (ms2) rejects with 400 INVALID_SIGNATURE & marks failed
      const verifyKey = 'amount,currency,status,tran_id,val_id';
      const forgedSucceededSign = computeSslcommerzSignature(
        {
          tran_id: ref,
          val_id: 'FORGED-VAL',
          amount: '150000.00',
          currency: 'BDT',
          status: 'VALID',
        },
        verifyKey,
        'WRONG_PASSWORD'
      );
      const replayOnSucceededIpn = await request.post(
        '/api/payments/sslcommerz/ipn',
        {
          form: {
            tran_id: ref,
            val_id: 'FORGED-VAL',
            amount: '150000.00',
            currency: 'BDT',
            status: 'VALID',
            verify_key: verifyKey,
            verify_sign: forgedSucceededSign,
          },
        }
      );
      expect(replayOnSucceededIpn.status()).toBe(200);
      const settledRow = await readPaymentByReferenceWithAdmin(ref);
      expect(settledRow?.status).toBe('succeeded');

      // Initiated session (ms2) + wrong verify_sign -> 400 & payment becomes failed, milestone stays pending
      const ms2 = milestones.find((m) => m.sequence_order === 2)!;
      const { data: ms2Sess } = await hostClient.rpc('create_payment_session', {
        p_milestone_id: ms2.id,
        p_gateway: 'sslcommerz',
      });
      const ms2Ref = (ms2Sess as Record<string, unknown>)
        .payment_reference as string;
      const ms2Amt = Number((ms2Sess as Record<string, unknown>).amount).toFixed(
        2
      );
      const forgedLiveSign = computeSslcommerzSignature(
        {
          tran_id: ms2Ref,
          val_id: 'FORGED-VAL-2',
          amount: ms2Amt,
          currency: 'BDT',
          status: 'VALID',
        },
        verifyKey,
        'WRONG_PASSWORD'
      );
      const badIpn = await request.post('/api/payments/sslcommerz/ipn', {
        form: {
          tran_id: ms2Ref,
          val_id: 'FORGED-VAL-2',
          amount: ms2Amt,
          currency: 'BDT',
          status: 'VALID',
          verify_key: verifyKey,
          verify_sign: forgedLiveSign,
        },
      });
      expect(badIpn.status()).toBe(400);
      const failedMs2Row = await readPaymentByReferenceWithAdmin(ms2Ref);
      expect(failedMs2Row?.status).toBe('failed');
      const ms2After = (
        await readMilestonesForEventWithAdmin(setup.event.id)
      ).find((m) => m.sequence_order === 2)!;
      expect(ms2After.status).toBe('pending');
    } finally {
      await deleteThrowawayTestUsers({
        userIds: [setup.host.userId, setup.company.userId, outsider.userId],
      });
    }
  });

  test('Concurrency 1 & 2: parallel create_payment_session (same milestone) & parallel create_subscription_payment_session (same user) allow only one live session', async () => {
    const runId = createTestRunId('s11con1');
    const eventDate = new Date(Date.now() + 34 * 86_400_000)
      .toISOString()
      .slice(0, 10);

    const setup = await createThrowawayAwardedCompanySetup({
      runId,
      labelPrefix: 's11c1',
      eventDate,
      awardAmount: 140_000,
    });

    try {
      const hostClient = await createScopedClientForTestUserWithAdmin(
        setup.host.email
      );
      const milestones = await readMilestonesForEventWithAdmin(setup.event.id);
      const ms1 = milestones.find((m) => m.sequence_order === 1)!;

      // Parallel 1: two create_payment_session on the exact same milestone
      const [mResA, mResB] = await Promise.all([
        hostClient.rpc('create_payment_session', {
          p_milestone_id: ms1.id,
          p_gateway: 'sslcommerz',
        }),
        hostClient.rpc('create_payment_session', {
          p_milestone_id: ms1.id,
          p_gateway: 'bkash',
        }),
      ]);

      const mSuccesses = [mResA, mResB].filter((r) => !r.error && r.data);
      const mFailures = [mResA, mResB].filter((r) => Boolean(r.error));
      expect(mSuccesses).toHaveLength(1);
      expect(mFailures).toHaveLength(1);
      expect(mFailures[0]!.error?.message).toContain(
        'PAYMENT_ALREADY_IN_PROGRESS'
      );

      // Parallel 2: two create_subscription_payment_session by the same user
      const [sResA, sResB] = await Promise.all([
        hostClient.rpc('create_subscription_payment_session', {
          p_plan_code: 'host_monthly',
          p_billing_cycle: 'monthly',
          p_gateway: 'sslcommerz',
        }),
        hostClient.rpc('create_subscription_payment_session', {
          p_plan_code: 'host_monthly',
          p_billing_cycle: 'annual',
          p_gateway: 'bkash',
        }),
      ]);

      const sSuccesses = [sResA, sResB].filter((r) => !r.error && r.data);
      const sFailures = [sResA, sResB].filter((r) => Boolean(r.error));
      expect(sSuccesses).toHaveLength(1);
      expect(sFailures).toHaveLength(1);
      expect(sFailures[0]!.error?.message).toContain(
        'PAYMENT_ALREADY_IN_PROGRESS'
      );
    } finally {
      await deleteThrowawayTestUsers({
        userIds: [setup.host.userId, setup.company.userId],
      });
    }
  });

  test('Concurrency 3: parallel IPN + callback + manual reconcile on same payment result in single succeeded payment', async ({
    browser,
    request,
  }) => {
    const runId = createTestRunId('s11con3');
    const eventDate = new Date(Date.now() + 36 * 86_400_000)
      .toISOString()
      .slice(0, 10);

    const setup = await createThrowawayAwardedCompanySetup({
      runId,
      labelPrefix: 's11c3',
      eventDate,
      awardAmount: 160_000,
    });

    const hostCtx = await browser.newContext();
    await attachThrowawaySessionCookies(hostCtx, setup.host.email);
    const hostPage = await hostCtx.newPage();

    try {
      // Hold back auto IPN so IPN + callback + reconcile fire concurrently
      await setMockGatewayMode('skip_auto_ipn');
      await hostPage.goto(`/host/events/${setup.event.id}`);
      await hostPage.getByTestId('pay-milestone-btn-1').click();
      await hostPage.getByTestId('pay-dialog-gateway-sslcommerz').click();
      await hostPage.waitForURL(/\/sslcommerz\/hosted\//, { timeout: 20_000 });

      const milestones = await readMilestonesForEventWithAdmin(setup.event.id);
      const ms1 = milestones.find((m) => m.sequence_order === 1)!;
      const ms1Payments = await readPaymentsForMilestoneWithAdmin(ms1.id);
      const ref = ms1Payments[0]!.payment_reference;

      // Fire mock-pay click (callback), reconcile POST, and direct SSLC validation/trigger simultaneously
      const [reconcileResp] = await Promise.all([
        hostCtx.request.post('/api/payments/reconcile', {
          data: { paymentReference: ref },
        }),
        hostPage.getByTestId('mock-pay-btn').click().then(() =>
          hostPage.waitForURL(/\/payments\/result\?ref=PKP-/, { timeout: 20_000 })
        ),
        request.post('/api/payments/sslcommerz/ipn', {
          form: { tran_id: ref, status: 'PENDING' },
        }),
      ]);

      expect([200, 400]).toContain(reconcileResp.status());
      const paymentRow = await readPaymentByReferenceWithAdmin(ref);
      expect(paymentRow?.status).toBe('succeeded');
    } finally {
      await hostCtx.close();
      await deleteThrowawayTestUsers({
        userIds: [setup.host.userId, setup.company.userId],
      });
    }
  });

  test('Concurrency 4 & 5: two parallel Track 2 advance completions on same vendor+date allow one confirmation + one refund obligation; parallel complete_payment + fail_payment keep consistent terminal state', async () => {
    const runId = createTestRunId('s11con4');
    const serviceDate = new Date(Date.now() + 40 * 86_400_000)
      .toISOString()
      .slice(0, 10);

    // Build two pending bookings targeting the exact same vendor & service date
    const setup1 = await createThrowawayAwardedCompanySetup({
      runId: `${runId}a`,
      labelPrefix: 's11c4a',
      eventDate: serviceDate,
      awardAmount: 250_000,
    });
    const setup2 = await createThrowawayAwardedCompanySetup({
      runId: `${runId}b`,
      labelPrefix: 's11c4b',
      eventDate: serviceDate,
      awardAmount: 250_000,
    });
    const vendor = await createThrowawayVerifiedVendor({
      email: buildTestEmail('s11c4.vnd', runId),
      fullName: `Shared Vendor ${runId}`,
      businessName: `Shared Vendor Studio ${runId}`,
      primaryCategorySlug: 'catering',
    });
    await setUserPhoneWithAdmin(vendor.userId, '+8801711777666');
    await setUserPlanWithAdmin(vendor.userId, 'vendor_pro');
    const catId = await getVendorCategoryIdBySlugWithAdmin('catering');
    const svc = await seedVendorServiceWithAdmin({
      vendorId: vendor.vendorId,
      categoryId: catId,
      title: `Concurrent Catering ${runId}`,
      basePrice: 80_000,
      isActive: true,
    });

    const comp1Client = await createScopedClientForTestUserWithAdmin(
      setup1.company.email
    );
    const comp2Client = await createScopedClientForTestUserWithAdmin(
      setup2.company.email
    );
    const vendClient = await createScopedClientForTestUserWithAdmin(
      vendor.email
    );

    const createBooking = async (
      compClient: typeof comp1Client,
      eventId: string,
      suffix: string
    ) => {
      const { data: rfqId } = await compClient.rpc('send_rfq', {
        p_event_id: eventId,
        p_vendor_id: vendor.vendorId,
        p_category_id: catId,
        p_vendor_service_id: svc.id,
        p_title: `Race RFQ ${suffix} ${runId}`,
        p_requirements: 'Concurrent date lock race test requirements.',
        p_service_date: serviceDate,
        p_guest_or_unit_count: 100,
        p_target_budget: 80_000,
        p_delivery_location: 'Uttara, Dhaka',
        p_response_deadline: new Date(Date.now() + 72 * 3600_000).toISOString(),
      });
      const { data: qId } = await vendClient.rpc('submit_quotation', {
        p_rfq_id: rfqId!,
        p_quoted_amount: 80_000,
        p_line_items: [
          { title: 'Pkg', description: 'Crew', quantity: 1, unit_price: 80_000 },
        ],
        p_inclusions: 'Setup',
        p_exclusions: 'Fuel',
        p_terms: 'Standard',
        p_valid_until: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      });
      const { data: acc } = await compClient.rpc('accept_quotation', {
        p_quotation_id: qId!,
      });
      return (acc as Record<string, unknown>).booking_id as string;
    };

    try {
      const [b1Id, b2Id] = await Promise.all([
        createBooking(comp1Client, setup1.event.id, 'A'),
        createBooking(comp2Client, setup2.event.id, 'B'),
      ]);

      const [b1Ms, b2Ms] = await Promise.all([
        readTrack2MilestonesForBookingWithAdmin(b1Id),
        readTrack2MilestonesForBookingWithAdmin(b2Id),
      ]);
      const b1Adv = b1Ms.find((m) => m.sequence_order === 1)!;
      const b2Adv = b2Ms.find((m) => m.sequence_order === 1)!;

      // Pre-create sessions for both bookings BEFORE calling complete_payment concurrently so both race on confirm_booking()!
      const [{ data: b1Sess }, { data: b2Sess }] = await Promise.all([
        comp1Client.rpc('create_payment_session', {
          p_milestone_id: b1Adv.id,
          p_gateway: 'sslcommerz',
        }),
        comp2Client.rpc('create_payment_session', {
          p_milestone_id: b2Adv.id,
          p_gateway: 'sslcommerz',
        }),
      ]);
      const b1Ref = (b1Sess as Record<string, unknown>)
        .payment_reference as string;
      const b1Amt = Number((b1Sess as Record<string, unknown>).amount);
      const b2Ref = (b2Sess as Record<string, unknown>)
        .payment_reference as string;
      const b2Amt = Number((b2Sess as Record<string, unknown>).amount);

      const { createSeedAdminClient, loadSeedEnv } = await import(
        '../../scripts/seed/env'
      );
      const admin = createSeedAdminClient(
        loadSeedEnv({ requireAllowDevSeed: true })
      );

      const [{ data: r1Data }, { data: r2Data }] = await Promise.all([
        admin.rpc('complete_payment', {
          p_payment_reference: b1Ref,
          p_gateway: 'sslcommerz',
          p_verified: {
            gateway_trx_id: `RACE-TRX-1-${runId}`,
            gateway_val_id: `RACE-VAL-1-${runId}`,
            amount: b1Amt.toFixed(2),
            currency: 'BDT',
            raw_payload: { tran_id: b1Ref, trx: `RACE-TRX-1-${runId}` },
          },
        }),
        admin.rpc('complete_payment', {
          p_payment_reference: b2Ref,
          p_gateway: 'sslcommerz',
          p_verified: {
            gateway_trx_id: `RACE-TRX-2-${runId}`,
            gateway_val_id: `RACE-VAL-2-${runId}`,
            amount: b2Amt.toFixed(2),
            currency: 'BDT',
            raw_payload: { tran_id: b2Ref, trx: `RACE-TRX-2-${runId}` },
          },
        }),
      ]);
      const r1 = (r1Data ?? {}) as Record<string, unknown>;
      const r2 = (r2Data ?? {}) as Record<string, unknown>;

      const outcomes = [r1.outcome, r2.outcome].sort();
      expect(outcomes).toEqual(['LATE_CONFLICT_REFUND_RECORDED', 'SUCCEEDED']);

      const [b1After, b2After] = await Promise.all([
        readBookingByIdWithAdmin(b1Id),
        readBookingByIdWithAdmin(b2Id),
      ]);
      expect([b1After?.status, b2After?.status].sort()).toEqual([
        'cancelled',
        'confirmed',
      ]);

      // Concurrency 5: parallel complete_payment + fail_payment on Track 1 advance
      const t1Ms = await readMilestonesForEventWithAdmin(setup1.event.id);
      const t1Adv = t1Ms.find(
        (m) => m.track === 'host_to_company' && m.sequence_order === 1
      )!;
      const host1Client = await createScopedClientForTestUserWithAdmin(
        setup1.host.email
      );
      const { data: t1Sess, error: t1SessErr } = await host1Client.rpc(
        'create_payment_session',
        {
          p_milestone_id: t1Adv.id,
          p_gateway: 'bkash',
        }
      );
      expect(t1SessErr).toBeNull();
      const t1Ref = (t1Sess as Record<string, unknown>)
        .payment_reference as string;
      const t1Amt = Number((t1Sess as Record<string, unknown>).amount);

      await Promise.all([
        admin.rpc('complete_payment', {
          p_payment_reference: t1Ref,
          p_gateway: 'bkash',
          p_verified: {
            gateway_trx_id: `CON5-TRX-${runId}`,
            amount: t1Amt.toFixed(2),
            currency: 'BDT',
            raw_payload: { trxID: `CON5-TRX-${runId}` },
          },
        }),
        admin.rpc('fail_payment', {
          p_payment_reference: t1Ref,
          p_gateway: 'bkash',
          p_status: 'failed',
          p_reason: 'CONCURRENT_FAIL',
        }),
      ]);

      const finalPayRow = await readPaymentByReferenceWithAdmin(t1Ref);
      expect(['succeeded', 'failed']).toContain(finalPayRow?.status);
      const t1MsAfter = await readMilestonesForEventWithAdmin(setup1.event.id);
      const advAfter = t1MsAfter.find(
        (m) => m.track === 'host_to_company' && m.sequence_order === 1
      )!;
      if (finalPayRow?.status === 'succeeded') {
        expect(advAfter.status).toBe('funded');
      } else {
        expect(advAfter.status).toBe('pending');
      }
    } finally {
      await deleteThrowawayTestUsers({
        userIds: [
          setup1.host.userId,
          setup1.company.userId,
          setup2.host.userId,
          setup2.company.userId,
          vendor.userId,
        ],
      });
    }
  });
});
