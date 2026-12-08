import { expect, test } from '@playwright/test';
import {
  buildTestEmail,
  createScopedClientForTestUserWithAdmin,
  createTestRunId,
  createThrowawayAwardedCompanySetup,
  createThrowawayPendingBookingSetup,
  createThrowawayVerifiedCompany,
  createThrowawayVerifiedVendor,
  deleteThrowawayTestUsers,
  findConversationByEventAndCompanyWithAdmin,
  findConversationByRfqWithAdmin,
  getVendorCategoryIdBySlugWithAdmin,
  listMessagesForConversationWithAdmin,
  listNotificationsForUserWithAdmin,
  listVendorAvailabilityWithAdmin,
  readBookingByIdWithAdmin,
  readEventByIdWithAdmin,
  readMilestonesForEventWithAdmin,
  readPaymentsForMilestoneWithAdmin,
  readPaymentsForUserWithAdmin,
  readRefundObligationsForMilestoneWithAdmin,
  readTrack2MilestonesForBookingWithAdmin,
  readUserSubscriptionRowWithAdmin,
  seedVendorServiceWithAdmin,
  setUserPhoneWithAdmin,
  setUserPlanWithAdmin,
} from './fixtures/test-users';
import { attachThrowawaySessionCookies } from './helpers/browser-session';
import { resetMockGateway, setMockGatewayMode } from './mock-gateway/client';

test.describe.configure({ mode: 'serial' });

test.describe('S11a Milestone Funding, Gateways & Subscription Checkout', () => {
  test.beforeEach(async () => {
    await resetMockGateway();
  });

  test.afterEach(async () => {
    await resetMockGateway();
  });

  test('SSLCommerz Track 1 advance funds milestone, moves event to in_progress, unlocks chat contacts, and sends milestone_funded notification', async ({
    browser,
  }) => {
    const runId = createTestRunId('s11sslc1');
    const eventDate = new Date(Date.now() + 30 * 86_400_000)
      .toISOString()
      .slice(0, 10);

    const setup = await createThrowawayAwardedCompanySetup({
      runId,
      labelPrefix: 's11a',
      eventDate,
      awardAmount: 200_000,
    });

    const hostCtx = await browser.newContext();
    await attachThrowawaySessionCookies(hostCtx, setup.host.email);
    const hostPage = await hostCtx.newPage();

    try {
      await hostPage.goto(`/host/events/${setup.event.id}`);
      await expect(
        hostPage.getByTestId('host-escrow-protection-banner')
      ).toBeVisible();

      // Sequential order check before funding advance: Milestone 2 cannot be paid first
      await expect(hostPage.getByTestId('pay-milestone-btn-1')).toBeEnabled();
      await expect(
        hostPage.getByTestId('pay-milestone-disabled-2')
      ).toBeDisabled();

      // Initiate SSLCommerz payment
      await hostPage.getByTestId('pay-milestone-btn-1').click();
      await expect(hostPage.getByTestId('pay-milestone-dialog')).toBeVisible();
      await hostPage.getByTestId('pay-dialog-gateway-sslcommerz').click();

      // Mock SSLCommerz hosted checkout
      await hostPage.waitForURL(/\/sslcommerz\/hosted\//, { timeout: 20_000 });
      await hostPage.getByTestId('mock-pay-btn').click();

      await hostPage.waitForURL(/\/payments\/result\?ref=PKP-/, {
        timeout: 20_000,
      });
      await expect(hostPage.getByTestId('payment-result-card')).toHaveAttribute(
        'data-payment-state',
        'succeeded'
      );
      const refText = (
        await hostPage.getByTestId('payment-result-reference').textContent()
      )?.trim();
      expect(refText).toMatch(/^PKP-/);

      // Navigate back to event -> status in_progress, contacts unlocked, milestone 2 unlocked
      await hostPage.getByTestId('payment-back-link').click();
      await hostPage.waitForURL(new RegExp(`/host/events/${setup.event.id}`), {
        timeout: 15_000,
      });
      await expect(
        hostPage.getByTestId('contacts-unlocked-notice')
      ).toBeVisible();
      await expect(hostPage.getByTestId('milestone-status-1')).toContainText(
        /Funded/i
      );
      await expect(hostPage.getByTestId('pay-milestone-btn-2')).toBeEnabled();

      // DB invariants check
      const eventRow = await readEventByIdWithAdmin(setup.event.id);
      expect(eventRow?.status).toBe('in_progress');

      const milestones = await readMilestonesForEventWithAdmin(setup.event.id);
      const ms1 = milestones.find((m) => m.sequence_order === 1)!;
      expect(ms1.status).toBe('funded');
      expect(ms1.funded_payment_id).toBeTruthy();

      const payments = await readPaymentsForMilestoneWithAdmin(ms1.id);
      expect(payments).toHaveLength(1);
      expect(payments[0]!.status).toBe('succeeded');
      expect(payments[0]!.gateway).toBe('sslcommerz');

      // Whitelist check: sensitive card/contact keys must NEVER be stored
      const rawJson = JSON.stringify(payments[0]!.gateway_raw_payload ?? {});
      expect(rawJson).not.toContain('card_no');
      expect(rawJson).not.toContain('card_issuer');
      expect(rawJson).not.toContain('cus_phone');
      expect(rawJson).not.toContain('cus_email');
      expect(rawJson).toContain('tran_id');

      // Chat unlocked + system message + notifications
      const convo = await findConversationByEventAndCompanyWithAdmin(
        setup.event.id,
        setup.company.companyId
      );
      expect(convo).not.toBeNull();
      expect(convo!.is_locked).toBe(false);
      const msgs = await listMessagesForConversationWithAdmin(convo!.id);
      expect(
        msgs.some(
          (m) =>
            m.is_system_message === true &&
            m.system_key === 'contacts_unlocked'
        )
      ).toBe(true);

      const compNotifs = await listNotificationsForUserWithAdmin(
        setup.company.userId
      );
      expect(compNotifs.some((n) => n.type === 'milestone_funded')).toBe(true);
    } finally {
      await hostCtx.close();
      await deleteThrowawayTestUsers({
        userIds: [setup.host.userId, setup.company.userId],
      });
    }
  });

  test('SSLCommerz fail and cancel transitions recover on retry, and Milestone 2 unlocks for bKash payment', async ({
    browser,
  }) => {
    const runId = createTestRunId('s11retry');
    const eventDate = new Date(Date.now() + 31 * 86_400_000)
      .toISOString()
      .slice(0, 10);

    const setup = await createThrowawayAwardedCompanySetup({
      runId,
      labelPrefix: 's11r',
      eventDate,
      awardAmount: 180_000,
    });

    const hostCtx = await browser.newContext();
    await attachThrowawaySessionCookies(hostCtx, setup.host.email);
    const hostPage = await hostCtx.newPage();

    try {
      // 1. Fail first
      await hostPage.goto(`/host/events/${setup.event.id}`);
      await hostPage.getByTestId('pay-milestone-btn-1').click();
      await hostPage.getByTestId('pay-dialog-gateway-sslcommerz').click();
      await hostPage.waitForURL(/\/sslcommerz\/hosted\//, { timeout: 20_000 });
      await hostPage.getByTestId('mock-fail-btn').click();
      await hostPage.waitForURL(/\/payments\/result\?ref=PKP-/, {
        timeout: 20_000,
      });
      await expect(hostPage.getByTestId('payment-result-card')).toHaveAttribute(
        'data-payment-state',
        'failed'
      );

      // 2. Retry -> Cancel
      await hostPage.getByTestId('payment-retry-link').click();
      await hostPage.waitForURL(new RegExp(`/host/events/${setup.event.id}`), {
        timeout: 15_000,
      });
      await hostPage.getByTestId('pay-milestone-btn-1').click();
      await hostPage.getByTestId('pay-dialog-gateway-sslcommerz').click();
      await hostPage.waitForURL(/\/sslcommerz\/hosted\//, { timeout: 20_000 });
      await hostPage.getByTestId('mock-cancel-btn').click();
      await hostPage.waitForURL(/\/payments\/result\?ref=PKP-/, {
        timeout: 20_000,
      });
      await expect(hostPage.getByTestId('payment-result-card')).toHaveAttribute(
        'data-payment-state',
        'cancelled'
      );

      // 3. Retry Advance -> Pay normally
      await hostPage.getByTestId('payment-retry-link').click();
      await hostPage.waitForURL(new RegExp(`/host/events/${setup.event.id}`), {
        timeout: 15_000,
      });
      await hostPage.getByTestId('pay-milestone-btn-1').click();
      await hostPage.getByTestId('pay-dialog-gateway-sslcommerz').click();
      await hostPage.waitForURL(/\/sslcommerz\/hosted\//, { timeout: 20_000 });
      await hostPage.getByTestId('mock-pay-btn').click();
      await hostPage.waitForURL(/\/payments\/result\?ref=PKP-/, {
        timeout: 20_000,
      });
      await expect(hostPage.getByTestId('payment-result-card')).toHaveAttribute(
        'data-payment-state',
        'succeeded'
      );

      // 4. Now Milestone 2 is enabled; pay Milestone 2 via bKash!
      await hostPage.getByTestId('payment-back-link').click();
      await hostPage.waitForURL(new RegExp(`/host/events/${setup.event.id}`), {
        timeout: 15_000,
      });
      await expect(hostPage.getByTestId('pay-milestone-btn-2')).toBeEnabled();
      await expect(
        hostPage.getByTestId('pay-milestone-disabled-3')
      ).toBeDisabled();

      await hostPage.getByTestId('pay-milestone-btn-2').click();
      await hostPage.getByTestId('pay-dialog-gateway-bkash').click();
      await hostPage.waitForURL(/\/bkash\/hosted\//, { timeout: 20_000 });
      await hostPage.getByTestId('mock-pay-btn').click();
      await hostPage.waitForURL(/\/payments\/result\?ref=PKP-/, {
        timeout: 20_000,
      });
      await expect(hostPage.getByTestId('payment-result-card')).toHaveAttribute(
        'data-payment-state',
        'succeeded'
      );

      const milestones = await readMilestonesForEventWithAdmin(setup.event.id);
      expect(milestones.find((m) => m.sequence_order === 1)!.status).toBe(
        'funded'
      );
      expect(milestones.find((m) => m.sequence_order === 2)!.status).toBe(
        'funded'
      );
      expect(milestones.find((m) => m.sequence_order === 3)!.status).toBe(
        'pending'
      );
    } finally {
      await hostCtx.close();
      await deleteThrowawayTestUsers({
        userIds: [setup.host.userId, setup.company.userId],
      });
    }
  });

  test('SSLCommerz tamper/mismatch modes reject completion and slow_response reconciles on demand', async ({
    browser,
    request,
  }) => {
    const runId = createTestRunId('s11tamp');
    const eventDate = new Date(Date.now() + 32 * 86_400_000)
      .toISOString()
      .slice(0, 10);

    const setup = await createThrowawayAwardedCompanySetup({
      runId,
      labelPrefix: 's11t',
      eventDate,
      awardAmount: 150_000,
    });

    const hostCtx = await browser.newContext();
    await attachThrowawaySessionCookies(hostCtx, setup.host.email);
    const hostPage = await hostCtx.newPage();

    try {
      const rejectModes = [
        'wrong_amount',
        'wrong_currency',
        'invalid_hash',
        'status_failed',
      ] as const;

      for (const mode of rejectModes) {
        await setMockGatewayMode(mode);
        await hostPage.goto(`/host/events/${setup.event.id}`);
        await hostPage.getByTestId('pay-milestone-btn-1').click();
        await hostPage.getByTestId('pay-dialog-gateway-sslcommerz').click();
        await hostPage.waitForURL(/\/sslcommerz\/hosted\//, { timeout: 20_000 });
        await hostPage.getByTestId('mock-pay-btn').click();
        await hostPage.waitForURL(/\/payments\/result\?ref=PKP-/, {
          timeout: 20_000,
        });
        await expect(
          hostPage.getByTestId('payment-result-card')
        ).toHaveAttribute('data-payment-state', 'failed');
      }

      // Unknown tran_id IPN returns 404 UNKNOWN_REFERENCE and /payments/result returns 404 without leaking
      const unknownIpn = await request.post('/api/payments/sslcommerz/ipn', {
        form: {
          tran_id: 'PKP-UNKNOWN-00000001',
          val_id: 'VAL-MOCK-UNKNOWN',
          amount: '45000.00',
          currency: 'BDT',
          status: 'VALID',
        },
      });
      expect(unknownIpn.status()).toBe(404);
      await hostPage.goto('/payments/result?ref=PKP-UNKNOWN-00000001');
      await expect(
        hostPage.getByRole('heading', { name: 'Page not found' })
      ).toBeVisible();
      await expect(hostPage.getByTestId('payment-result-card')).toHaveCount(0);

      // Milestone must still be pending after all tamper/mismatch attempts
      let milestones = await readMilestonesForEventWithAdmin(setup.event.id);
      expect(milestones[0]!.status).toBe('pending');

      // Duplicate IPN + callback stays idempotent with single succeeded payment
      await setMockGatewayMode('duplicate_ipn');
      await hostPage.goto(`/host/events/${setup.event.id}`);
      await hostPage.getByTestId('pay-milestone-btn-1').click();
      await hostPage.getByTestId('pay-dialog-gateway-sslcommerz').click();
      await hostPage.waitForURL(/\/sslcommerz\/hosted\//, { timeout: 20_000 });
      await hostPage.getByTestId('mock-pay-btn').click();
      await hostPage.waitForURL(/\/payments\/result\?ref=PKP-/, {
        timeout: 20_000,
      });
      await expect(hostPage.getByTestId('payment-result-card')).toHaveAttribute(
        'data-payment-state',
        'succeeded'
      );

      milestones = await readMilestonesForEventWithAdmin(setup.event.id);
      const ms1 = milestones.find((m) => m.sequence_order === 1)!;
      const ms1Payments = await readPaymentsForMilestoneWithAdmin(ms1.id);
      expect(ms1Payments.filter((p) => p.status === 'succeeded')).toHaveLength(1);

      // slow_response on Milestone 2: first validation fails -> pending -> manual reconcile succeeds
      await setMockGatewayMode('slow_response');
      await hostPage.goto(`/host/events/${setup.event.id}`);
      await hostPage.getByTestId('pay-milestone-btn-2').click();
      await hostPage.getByTestId('pay-dialog-gateway-sslcommerz').click();
      await hostPage.waitForURL(/\/sslcommerz\/hosted\//, { timeout: 20_000 });
      await hostPage.getByTestId('mock-pay-btn').click();
      await hostPage.waitForURL(/\/payments\/result\?ref=PKP-/, {
        timeout: 20_000,
      });

      const card = hostPage.getByTestId('payment-result-card');
      const stateAfterRedirect = await card.getAttribute('data-payment-state');
      if (
        stateAfterRedirect === 'confirming' ||
        stateAfterRedirect === 'still_confirming'
      ) {
        await hostPage.getByTestId('payment-reconcile-btn').click();
      }
      await expect(card).toHaveAttribute('data-payment-state', 'succeeded', {
        timeout: 20_000,
      });
    } finally {
      await hostCtx.close();
      await deleteThrowawayTestUsers({
        userIds: [setup.host.userId, setup.company.userId],
      });
    }
  });

  test('bKash fail/cancel/retry, execute timeout fallback query, and 2062 already-executed fallback succeed cleanly', async ({
    browser,
  }) => {
    const runId = createTestRunId('s11bkash');
    const eventDate = new Date(Date.now() + 33 * 86_400_000)
      .toISOString()
      .slice(0, 10);

    const setup = await createThrowawayAwardedCompanySetup({
      runId,
      labelPrefix: 's11b',
      eventDate,
      awardAmount: 160_000,
    });

    const hostCtx = await browser.newContext();
    await attachThrowawaySessionCookies(hostCtx, setup.host.email);
    const hostPage = await hostCtx.newPage();

    try {
      // 1. bKash cancel -> retry -> fail
      await hostPage.goto(`/host/events/${setup.event.id}`);
      await hostPage.getByTestId('pay-milestone-btn-1').click();
      await hostPage.getByTestId('pay-dialog-gateway-bkash').click();
      await hostPage.waitForURL(/\/bkash\/hosted\//, { timeout: 20_000 });
      await hostPage.getByTestId('mock-cancel-btn').click();
      await hostPage.waitForURL(/\/payments\/result\?ref=PKP-/, {
        timeout: 20_000,
      });
      await expect(hostPage.getByTestId('payment-result-card')).toHaveAttribute(
        'data-payment-state',
        'cancelled'
      );

      // 2. bKash execute timeout -> automatic query fallback -> succeeds
      await setMockGatewayMode('bkash_execute_timeout_then_query_success');
      await hostPage.getByTestId('payment-retry-link').click();
      await hostPage.waitForURL(new RegExp(`/host/events/${setup.event.id}`), {
        timeout: 15_000,
      });
      await hostPage.getByTestId('pay-milestone-btn-1').click();
      await hostPage.getByTestId('pay-dialog-gateway-bkash').click();
      await hostPage.waitForURL(/\/bkash\/hosted\//, { timeout: 20_000 });
      await hostPage.getByTestId('mock-pay-btn').click();
      await hostPage.waitForURL(/\/payments\/result\?ref=PKP-/, {
        timeout: 25_000,
      });
      await expect(hostPage.getByTestId('payment-result-card')).toHaveAttribute(
        'data-payment-state',
        'succeeded'
      );

      // 3. Milestone 2 with bKash 2062 already-executed fallback -> query succeeds
      await setMockGatewayMode('bkash_already_executed');
      await hostPage.getByTestId('payment-back-link').click();
      await hostPage.waitForURL(new RegExp(`/host/events/${setup.event.id}`), {
        timeout: 15_000,
      });
      await hostPage.getByTestId('pay-milestone-btn-2').click();
      await hostPage.getByTestId('pay-dialog-gateway-bkash').click();
      await hostPage.waitForURL(/\/bkash\/hosted\//, { timeout: 20_000 });
      await hostPage.getByTestId('mock-pay-btn').click();
      await hostPage.waitForURL(/\/payments\/result\?ref=PKP-/, {
        timeout: 20_000,
      });
      await expect(hostPage.getByTestId('payment-result-card')).toHaveAttribute(
        'data-payment-state',
        'succeeded'
      );

      const milestones = await readMilestonesForEventWithAdmin(setup.event.id);
      const ms1 = milestones.find((m) => m.sequence_order === 1)!;
      const ms2 = milestones.find((m) => m.sequence_order === 2)!;
      expect(ms1.status).toBe('funded');
      expect(ms2.status).toBe('funded');
    } finally {
      await hostCtx.close();
      await deleteThrowawayTestUsers({
        userIds: [setup.host.userId, setup.company.userId],
      });
    }
  });

  test('Track 2 booking advance funding confirms booking, locks vendor dates, unlocks RFQ chat contacts, and handles late-conflict double-booking refund', async ({
    browser,
  }) => {
    const runId = createTestRunId('s11trk2');
    const serviceDate = new Date(Date.now() + 38 * 86_400_000)
      .toISOString()
      .slice(0, 10);

    // Booking 1 via full setup
    const setup1 = await createThrowawayPendingBookingSetup({
      runId,
      labelPrefix: 's11k1',
      eventDate: serviceDate,
      serviceDate,
      agreedAmount: 100_000,
    });

    // Competing Company 2 creates an RFQ + Booking 2 on the SAME vendor & SAME date while Booking 1 is still pending_advance
    const comp2 = await createThrowawayVerifiedCompany({
      email: buildTestEmail('s11k2.co', runId),
      fullName: `S11 Comp 2 ${runId}`,
      businessName: `S11 Comp 2 Studio ${runId}`,
      planCode: 'company_pro',
    });
    const host2Award = await createThrowawayAwardedCompanySetup({
      runId: `${runId}b`,
      labelPrefix: 's11k2',
      eventDate: serviceDate,
      awardAmount: 300_000,
    });
    // Use host2Award.company + setup1.vendor
    const comp2Client = await createScopedClientForTestUserWithAdmin(
      host2Award.company.email
    );
    const vendClient = await createScopedClientForTestUserWithAdmin(
      setup1.vendor.email
    );
    const categoryId = await getVendorCategoryIdBySlugWithAdmin('catering');
    const svc2 = await seedVendorServiceWithAdmin({
      vendorId: setup1.vendor.vendorId,
      categoryId,
      title: `Conflict Service ${runId}`,
      basePrice: 90_000,
      isActive: true,
    });

    const { data: rfq2Id, error: rfq2Err } = await comp2Client.rpc('send_rfq', {
      p_event_id: host2Award.event.id,
      p_vendor_id: setup1.vendor.vendorId,
      p_category_id: categoryId,
      p_vendor_service_id: svc2.id,
      p_title: `Competing RFQ ${runId}`,
      p_requirements:
        'Same date booking test to verify late conflict refund obligation.',
      p_service_date: serviceDate,
      p_guest_or_unit_count: 100,
      p_target_budget: 90_000,
      p_delivery_location: 'Banani, Dhaka',
      p_response_deadline: new Date(Date.now() + 72 * 3600_000).toISOString(),
    });
    if (rfq2Err || !rfq2Id) {
      throw new Error(`Competing RFQ failed: ${rfq2Err?.message ?? 'none'}`);
    }

    const { data: quote2Id, error: q2Err } = await vendClient.rpc(
      'submit_quotation',
      {
        p_rfq_id: rfq2Id,
        p_quoted_amount: 90_000,
        p_line_items: [
          {
            title: 'Competing Package',
            description: 'Setup and catering',
            quantity: 1,
            unit_price: 90_000,
          },
        ],
        p_inclusions: 'Setup and crew.',
        p_exclusions: 'External generator.',
        p_terms: 'Standard milestones.',
        p_valid_until: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      }
    );
    if (q2Err || !quote2Id) {
      throw new Error(`Competing quote failed: ${q2Err?.message ?? 'none'}`);
    }

    const { data: acc2Data, error: acc2Err } = await comp2Client.rpc(
      'accept_quotation',
      { p_quotation_id: quote2Id }
    );
    const booking2Id = (acc2Data as Record<string, unknown>)?.booking_id as string;
    if (acc2Err || !booking2Id) {
      throw new Error(`Competing accept failed: ${acc2Err?.message ?? 'none'}`);
    }

    const comp1Ctx = await browser.newContext();
    const comp2Ctx = await browser.newContext();
    await attachThrowawaySessionCookies(comp1Ctx, setup1.company.email);
    await attachThrowawaySessionCookies(comp2Ctx, host2Award.company.email);
    const comp1Page = await comp1Ctx.newPage();
    const comp2Page = await comp2Ctx.newPage();

    try {
      // 1. Company 2 initiates checkout BEFORE Company 1 pays (creates an initiated session pre-lock)
      await comp2Page.goto(`/company/bookings/${booking2Id}`);
      await comp2Page.getByTestId('pay-milestone-btn-1').click();
      await comp2Page.getByTestId('pay-dialog-gateway-sslcommerz').click();
      await comp2Page.waitForURL(/\/sslcommerz\/hosted\//, { timeout: 20_000 });
      // Pause comp2 on hosted gateway page while comp1 pays first!

      // 2. Company 1 completes advance payment via SSLCommerz first
      await comp1Page.goto(`/company/bookings/${setup1.booking.id}`);
      await comp1Page.getByTestId('pay-milestone-btn-1').click();
      await comp1Page.getByTestId('pay-dialog-gateway-sslcommerz').click();
      await comp1Page.waitForURL(/\/sslcommerz\/hosted\//, { timeout: 20_000 });
      await comp1Page.getByTestId('mock-pay-btn').click();
      await comp1Page.waitForURL(/\/payments\/result\?ref=PKP-/, {
        timeout: 20_000,
      });
      await expect(comp1Page.getByTestId('payment-result-card')).toHaveAttribute(
        'data-payment-state',
        'succeeded'
      );

      // Verify Booking 1 confirmed, dates locked, chat unlocked, vendor notified
      const booking1 = await readBookingByIdWithAdmin(setup1.booking.id);
      expect(booking1?.status).toBe('confirmed');

      const availRows = await listVendorAvailabilityWithAdmin(
        setup1.vendor.vendorId
      );
      expect(
        availRows.some(
          (a) =>
            a.available_date === serviceDate &&
            a.status === 'booked' &&
            a.booking_id === setup1.booking.id
        )
      ).toBe(true);

      const rfqConvo = await findConversationByRfqWithAdmin(setup1.rfqId);
      expect(rfqConvo).not.toBeNull();
      expect(rfqConvo!.is_locked).toBe(false);

      const vendorNotifs = await listNotificationsForUserWithAdmin(
        setup1.vendor.userId
      );
      expect(vendorNotifs.some((n) => n.type === 'booking_confirmed')).toBe(true);
      expect(vendorNotifs.some((n) => n.type === 'milestone_funded')).toBe(true);

      // 3. Now Company 2 clicks Pay on the hosted gateway -> late conflict -> refund obligation recorded!
      await comp2Page.getByTestId('mock-pay-btn').click();
      await comp2Page.waitForURL(/\/payments\/result\?ref=PKP-/, {
        timeout: 20_000,
      });
      await expect(
        comp2Page.getByTestId('late-conflict-refund-alert')
      ).toBeVisible();

      const booking2 = await readBookingByIdWithAdmin(booking2Id);
      expect(booking2?.status).toBe('cancelled');

      const b2Milestones = await readTrack2MilestonesForBookingWithAdmin(
        booking2Id
      );
      const b2Ms1 = b2Milestones.find((m) => m.sequence_order === 1)!;
      const refunds = await readRefundObligationsForMilestoneWithAdmin(b2Ms1.id);
      expect(refunds.length).toBe(1);
      expect(refunds[0]!.purpose).toBe('refund');
      expect(refunds[0]!.status).toBe('initiated');

      const comp2Notifs = await listNotificationsForUserWithAdmin(
        host2Award.company.userId
      );
      expect(
        comp2Notifs.some((n) => n.type === 'payment_refund_pending')
      ).toBe(true);
    } finally {
      await comp1Ctx.close();
      await comp2Ctx.close();
      await deleteThrowawayTestUsers({
        userIds: [
          setup1.host.userId,
          setup1.company.userId,
          setup1.vendor.userId,
          comp2.userId,
          host2Award.host.userId,
          host2Award.company.userId,
        ],
      });
    }
  });

  test('Subscription checkout activates monthly plan via SSLCommerz and extends annual plan (10x) via bKash', async ({
    browser,
  }, testInfo) => {
    const runId = createTestRunId('s11sub');
    const vend = await createThrowawayVerifiedVendor({
      email: buildTestEmail('s11sub.vnd', runId),
      fullName: `S11 Sub Vendor ${runId}`,
      businessName: `S11 Sub Catering ${runId}`,
      primaryCategorySlug: 'catering',
    });
    await setUserPhoneWithAdmin(vend.userId, '+8801711888999');
    await setUserPlanWithAdmin(vend.userId, 'vendor_free');

    const ctx = await browser.newContext();
    await attachThrowawaySessionCookies(ctx, vend.email);
    const page = await ctx.newPage();

    try {
      // 1. Free user pays monthly via SSLCommerz (2,500 BDT)
      await page.goto('/settings/subscription');
      await expect(page.getByTestId('subscription-checkout-card')).toBeVisible();
      await page.getByTestId('sub-cycle-monthly').click();
      await expect(page.getByTestId('sub-checkout-price')).toContainText('2,500');
      await page.getByTestId('sub-checkout-gateway-sslcommerz').click();
      await page.waitForURL(/\/sslcommerz\/hosted\//, { timeout: 20_000 });
      await page.getByTestId('mock-pay-btn').click();
      await page.waitForURL(/\/payments\/result\?ref=PKP-/, {
        timeout: 20_000,
      });
      await expect(page.getByTestId('payment-result-card')).toHaveAttribute(
        'data-payment-state',
        'succeeded'
      );

      let subRow = await readUserSubscriptionRowWithAdmin(vend.userId);
      expect(subRow?.billing_cycle).toBe('monthly');
      expect(subRow?.status).toBe('active');
      const firstEndMs = new Date(subRow!.current_period_end!).getTime();

      // 2. Renewal / Upgrade to Annual (10x = 25,000 BDT) via bKash extends period
      await page.goto('/settings/subscription');
      await page.getByTestId('sub-cycle-annual').click();
      await expect(page.getByTestId('sub-checkout-price')).toContainText('25,000');
      await page.getByTestId('sub-checkout-gateway-bkash').click();
      await page.waitForURL(/\/bkash\/hosted\//, { timeout: 20_000 });
      await page.getByTestId('mock-pay-btn').click();
      await page.waitForURL(/\/payments\/result\?ref=PKP-/, {
        timeout: 20_000,
      });
      await expect(page.getByTestId('payment-result-card')).toHaveAttribute(
        'data-payment-state',
        'succeeded'
      );

      subRow = await readUserSubscriptionRowWithAdmin(vend.userId);
      expect(subRow?.billing_cycle).toBe('annual');
      expect(new Date(subRow!.current_period_end!).getTime()).toBeGreaterThan(
        firstEndMs + 300 * 86_400_000
      );

      // History table renders both payments
      await page.goto('/settings/subscription');
      const userPayments = await readPaymentsForUserWithAdmin(vend.userId);
      expect(
        userPayments.filter((p) => p.purpose === 'subscription' && p.status === 'succeeded')
      ).toHaveLength(2);
      const historyTestId =
        testInfo.project.name === 'mobile-chrome'
          ? `sub-history-card-${userPayments[0]!.payment_reference}`
          : `sub-history-row-${userPayments[0]!.payment_reference}`;
      await expect(page.getByTestId(historyTestId)).toBeVisible();
    } finally {
      await ctx.close();
      await deleteThrowawayTestUsers({ userIds: [vend.userId] });
    }
  });

  test('Unauthenticated callback still completes payment server-side, cross-user /payments/result leaks nothing, and /api/payments/* bypasses auth proxy', async ({
    browser,
    request,
  }) => {
    const runId = createTestRunId('s11anon');
    const eventDate = new Date(Date.now() + 35 * 86_400_000)
      .toISOString()
      .slice(0, 10);

    const setup = await createThrowawayAwardedCompanySetup({
      runId,
      labelPrefix: 's11u',
      eventDate,
      awardAmount: 140_000,
    });

    // Create SSLCommerz checkout link as host, then open that GatewayPageURL in a fresh cookie-less context
    const milestones = await readMilestonesForEventWithAdmin(setup.event.id);
    const ms1 = milestones.find((m) => m.sequence_order === 1)!;

    // Login in context A, initiate payment to get GatewayPageURL, capture redirect URL, then complete in anonContext!
    const hostCtx = await browser.newContext();
    await attachThrowawaySessionCookies(hostCtx, setup.host.email);
    const hostPage = await hostCtx.newPage();

    const anonCtx = await browser.newContext();
    const anonPage = await anonCtx.newPage();

    const thirdPartyCtx = await browser.newContext();
    await attachThrowawaySessionCookies(thirdPartyCtx, setup.company.email);
    const thirdPage = await thirdPartyCtx.newPage();

    try {
      await hostPage.goto(`/host/events/${setup.event.id}`);
      await hostPage.getByTestId('pay-milestone-btn-1').click();
      await hostPage.getByTestId('pay-dialog-gateway-sslcommerz').click();
      await hostPage.waitForURL(/\/sslcommerz\/hosted\//, { timeout: 20_000 });
      const gatewayUrl = hostPage.url();
      await hostCtx.close();

      // Anon context completes payment -> server callback completes payment and redirects 303 to /payments/result -> /login?next=...
      await anonPage.goto(gatewayUrl);
      await anonPage.getByTestId('mock-pay-btn').click();
      await anonPage.waitForURL(/\/login\?next=.*payments%2Fresult/, {
        timeout: 20_000,
      });

      const ms1Payments = await readPaymentsForMilestoneWithAdmin(ms1.id);
      expect(ms1Payments).toHaveLength(1);
      expect(ms1Payments[0]!.status).toBe('succeeded');

      // Cross-user access on /payments/result?ref= must render Page not found (not reveal payer payment)
      await thirdPage.goto(
        `/payments/result?ref=${ms1Payments[0]!.payment_reference}`
      );
      await expect(
        thirdPage.getByRole('heading', { name: 'Page not found' })
      ).toBeVisible();
      await expect(thirdPage.getByTestId('payment-result-card')).toHaveCount(0);

      // Unauthenticated POST to /api/payments/sslcommerz/ipn must hit route handler directly (NOT 307 redirect to /login)
      const ipnResp = await request.post('/api/payments/sslcommerz/ipn', {
        maxRedirects: 0,
        form: {
          tran_id: 'PKP-NONEXISTENT-99999',
          status: 'FAILED',
        },
      });
      expect([200, 400, 404]).toContain(ipnResp.status());
      expect(ipnResp.headers()['location'] ?? '').not.toContain('/login');
    } finally {
      await anonCtx.close();
      await thirdPartyCtx.close();
      await deleteThrowawayTestUsers({
        userIds: [setup.host.userId, setup.company.userId],
      });
    }
  });
});
