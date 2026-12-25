import { describe, expect, it, vi } from 'vitest';
import hashVectorFixture from '../fixtures/sslcommerz-hash-vectors.json';

vi.mock('server-only', () => ({}));

import { validateGatewayMockGuard } from '@/env';
import {
  amountsMatchExact,
  computeSslcommerzSignature,
  formatGatewayAmount,
  generatePaymentReference,
  getAvailableGatewaysFromEnv,
  getMilestonePayEligibility,
  getNextPayableMilestoneId,
  getSubscriptionCheckoutPrice,
  isTrack1ContractFundable,
  isTrack2ContractFundable,
  mapPaymentResultState,
  verifySslcommerzSignature,
  whitelistGatewayPayload,
} from '@/lib/payments/helpers';
import {
  validateSslcommerzTransaction,
  verifySslcommerzPayloadIntegrity,
  type SslcommerzConfig,
} from '@/lib/payments/sslcommerz';
import {
  evaluateBkashResponse,
  executeAndVerifyBkashPayment,
  type BkashConfig,
} from '@/lib/payments/bkash';

const SSLC_CONFIG: SslcommerzConfig = {
  baseUrl: 'https://sandbox.sslcommerz.com',
  appUrl: 'http://localhost:3000',
  storeId: 'testbox',
  storePassword: 'qwerty',
};

const BKASH_CONFIG: BkashConfig = {
  baseUrl: 'https://tokenized.sandbox.bka.sh/v1.2.0-beta',
  appUrl: 'http://localhost:3000',
  appKey: 'bk_key',
  appSecret: 'bk_secret',
  username: 'bk_user',
  password: 'bk_pass',
};

describe('S11a Payment reference & exact 2-decimal gateway formatting', () => {
  it('generates unique PKP-YYYYMMDD-XXXXXXXX references <= 30 chars', () => {
    const fixedDate = new Date('2026-12-08T18:30:00.000Z'); // 2026-12-09 00:30 Asia/Dhaka
    const refs = new Set<string>();
    for (let i = 0; i < 200; i += 1) {
      const ref = generatePaymentReference(fixedDate);
      expect(ref).toMatch(/^PKP-20261209-[A-Z0-9]{8}$/);
      expect(ref.length).toBeLessThanOrEqual(30);
      refs.add(ref);
    }
    expect(refs.size).toBe(200);
  });

  it('formats gateway amounts to exact 2 decimals without float drift', () => {
    expect(formatGatewayAmount(150000.1)).toBe('150000.10');
    expect(formatGatewayAmount('150000.10')).toBe('150000.10');
    expect(formatGatewayAmount(0.1 + 0.2)).toBe('0.30');
    expect(formatGatewayAmount(100)).toBe('100.00');
    expect(() => formatGatewayAmount(0)).toThrow();
    expect(() => formatGatewayAmount(-10)).toThrow();
    expect(() => formatGatewayAmount('10.123')).toThrow();

    expect(amountsMatchExact('150000.10', 150000.1)).toBe(true);
    expect(amountsMatchExact('150000.10', '150000.1')).toBe(true);
    expect(amountsMatchExact('150000.11', '150000.10')).toBe(false);
    expect(amountsMatchExact('150000.105', '150000.10')).toBe(false);
  });
});

describe('S11a SSLCommerz hash verification & validation API logic', () => {
  it('matches documented SSLCommerz hash vectors and rejects tampered payloads', () => {
    for (const vec of hashVectorFixture.vectors) {
      const computed = computeSslcommerzSignature(
        vec.payload,
        vec.verifyKey,
        vec.storePassword
      );
      expect(computed, vec.name).toBe(vec.expectedSign);

      expect(
        verifySslcommerzSignature(
          {
            ...vec.payload,
            verify_key: vec.verifyKey,
            verify_sign: vec.expectedSign,
          },
          vec.storePassword
        ),
        `verify:${vec.name}`
      ).toBe(true);

      // Tampered amount fails constant-time check
      expect(
        verifySslcommerzSignature(
          {
            ...vec.payload,
            amount: '999999.00',
            verify_key: vec.verifyKey,
            verify_sign: vec.expectedSign,
          },
          vec.storePassword
        )
      ).toBe(false);

      // Tampered store_id check
      if (vec.payload.store_id) {
        expect(
          verifySslcommerzPayloadIntegrity(
            {
              ...vec.payload,
              store_id: 'wrong_store',
              verify_key: vec.verifyKey,
              verify_sign: vec.expectedSign,
            },
            { ...SSLC_CONFIG, storeId: 'testbox', storePassword: vec.storePassword }
          )
        ).toBe(false);
      }
    }
  });

  it('validates VALID, VALIDATED, FAILED, wrong amount, wrong currency, wrong tran_id, and timeout via mocked fetch', async () => {
    const mkFetch = (status: number, body: unknown): typeof fetch =>
      vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

    const validRes = await validateSslcommerzTransaction(
      { valId: 'VAL1', expectedReference: 'PKP-20261208-ABC12345', expectedAmount: 150000.1 },
      mkFetch(200, {
        status: 'VALID',
        currency: 'BDT',
        tran_id: 'PKP-20261208-ABC12345',
        val_id: 'VAL1',
        amount: '150000.10',
        bank_tran_id: 'BANK1',
        card_no: '4111XXXX',
      }),
      SSLC_CONFIG
    );
    expect(validRes.outcome).toBe('valid');
    if (validRes.outcome === 'valid') {
      expect(validRes.gatewayTrxId).toBe('BANK1');
      expect(validRes.rawPayload).not.toHaveProperty('card_no');
    }

    const validatedRes = await validateSslcommerzTransaction(
      { valId: 'VAL2', expectedReference: 'PKP-20261208-ABC12345', expectedAmount: 3000 },
      mkFetch(200, {
        status: 'VALIDATED',
        currency: 'BDT',
        tran_id: 'PKP-20261208-ABC12345',
        val_id: 'VAL2',
        amount: '3000.00',
      }),
      SSLC_CONFIG
    );
    expect(validatedRes.outcome).toBe('valid');

    const failedRes = await validateSslcommerzTransaction(
      { valId: 'VAL3', expectedReference: 'PKP-20261208-ABC12345', expectedAmount: 3000 },
      mkFetch(200, { status: 'FAILED' }),
      SSLC_CONFIG
    );
    expect(failedRes.outcome).toBe('failed');

    const wrongAmt = await validateSslcommerzTransaction(
      { valId: 'VAL4', expectedReference: 'PKP-20261208-ABC12345', expectedAmount: 3000 },
      mkFetch(200, {
        status: 'VALID',
        currency: 'BDT',
        tran_id: 'PKP-20261208-ABC12345',
        val_id: 'VAL4',
        amount: '2999.00',
      }),
      SSLC_CONFIG
    );
    expect(wrongAmt).toMatchObject({ outcome: 'mismatch', reason: 'amount_mismatch' });

    const wrongCur = await validateSslcommerzTransaction(
      { valId: 'VAL5', expectedReference: 'PKP-20261208-ABC12345', expectedAmount: 3000 },
      mkFetch(200, {
        status: 'VALID',
        currency: 'USD',
        tran_id: 'PKP-20261208-ABC12345',
        val_id: 'VAL5',
        amount: '3000.00',
      }),
      SSLC_CONFIG
    );
    expect(wrongCur).toMatchObject({ outcome: 'mismatch', reason: 'currency_mismatch' });

    const wrongTran = await validateSslcommerzTransaction(
      { valId: 'VAL6', expectedReference: 'PKP-20261208-ABC12345', expectedAmount: 3000 },
      mkFetch(200, {
        status: 'VALID',
        currency: 'BDT',
        tran_id: 'PKP-OTHER-99999999',
        val_id: 'VAL6',
        amount: '3000.00',
      }),
      SSLC_CONFIG
    );
    expect(wrongTran).toMatchObject({ outcome: 'mismatch', reason: 'tran_id_mismatch' });

    const timeoutFetch = vi.fn(async () => {
      throw new DOMException('The operation was aborted', 'TimeoutError');
    }) as unknown as typeof fetch;
    await expect(
      validateSslcommerzTransaction(
        { valId: 'VAL7', expectedReference: 'PKP-20261208-ABC12345', expectedAmount: 3000 },
        timeoutFetch,
        SSLC_CONFIG
      )
    ).rejects.toThrow();
  });
});

describe('S11a bKash Tokenized Checkout validation & timeout fallback logic', () => {
  it('evaluates success, failure, cancel, amount mismatch, and wrong invoice number', () => {
    expect(
      evaluateBkashResponse(
        {
          paymentID: 'PID1',
          trxID: 'TRX1',
          transactionStatus: 'Completed',
          amount: '2500.00',
          currency: 'BDT',
          merchantInvoiceNumber: 'PKP-20261208-BKASH001',
          customerMsisdn: '01770618575',
        },
        'PKP-20261208-BKASH001',
        2500
      )
    ).toMatchObject({ outcome: 'valid', trxId: 'TRX1' });

    expect(
      evaluateBkashResponse(
        { transactionStatus: 'Cancelled' },
        'PKP-20261208-BKASH001',
        2500
      ).outcome
    ).toBe('cancelled');

    expect(
      evaluateBkashResponse(
        { transactionStatus: 'Failed' },
        'PKP-20261208-BKASH001',
        2500
      ).outcome
    ).toBe('failed');

    expect(
      evaluateBkashResponse(
        {
          paymentID: 'PID1',
          trxID: 'TRX1',
          transactionStatus: 'Completed',
          amount: '2400.00',
          currency: 'BDT',
          merchantInvoiceNumber: 'PKP-20261208-BKASH001',
        },
        'PKP-20261208-BKASH001',
        2500
      )
    ).toMatchObject({ outcome: 'mismatch', reason: 'amount_mismatch' });

    expect(
      evaluateBkashResponse(
        {
          paymentID: 'PID1',
          trxID: 'TRX1',
          transactionStatus: 'Completed',
          amount: '2500.00',
          currency: 'BDT',
          merchantInvoiceNumber: 'PKP-OTHER-00000001',
        },
        'PKP-20261208-BKASH001',
        2500
      )
    ).toMatchObject({ outcome: 'mismatch', reason: 'invoice_mismatch' });
  });

  it('falls back to queryPayment when execute times out or returns 2062 already executed', async () => {
    // 1. Execute times out -> queryPayment succeeds
    const fetchTimeoutThenQuery = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.endsWith('/token/grant')) {
        return new Response(JSON.stringify({ id_token: 'tok-1' }), { status: 200 });
      }
      if (u.endsWith('/execute')) {
        throw new DOMException('Timed out', 'TimeoutError');
      }
      if (u.endsWith('/payment/status')) {
        return new Response(
          JSON.stringify({
            paymentID: 'PID-TO',
            trxID: 'TRX-TO',
            transactionStatus: 'Completed',
            amount: '2500.00',
            currency: 'BDT',
            merchantInvoiceNumber: 'PKP-20261208-BKASHTO1',
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;

    const timeoutRes = await executeAndVerifyBkashPayment(
      {
        paymentId: 'PID-TO',
        expectedReference: 'PKP-20261208-BKASHTO1',
        expectedAmount: 2500,
      },
      fetchTimeoutThenQuery,
      BKASH_CONFIG
    );
    expect(timeoutRes).toMatchObject({ outcome: 'valid', trxId: 'TRX-TO' });

    // 2. Execute returns 2062 already executed -> queryPayment confirms
    const fetchAlreadyExecuted = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.endsWith('/token/grant')) {
        return new Response(JSON.stringify({ id_token: 'tok-2' }), { status: 200 });
      }
      if (u.endsWith('/execute')) {
        return new Response(
          JSON.stringify({ statusCode: '2062', statusMessage: 'Already completed' }),
          { status: 200 }
        );
      }
      if (u.endsWith('/payment/status')) {
        return new Response(
          JSON.stringify({
            paymentID: 'PID-2062',
            trxID: 'TRX-2062',
            transactionStatus: 'Completed',
            amount: '2500.00',
            currency: 'BDT',
            merchantInvoiceNumber: 'PKP-20261208-BKASH206',
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;

    const res2062 = await executeAndVerifyBkashPayment(
      {
        paymentId: 'PID-2062',
        expectedReference: 'PKP-20261208-BKASH206',
        expectedAmount: 2500,
      },
      fetchAlreadyExecuted,
      BKASH_CONFIG
    );
    expect(res2062).toMatchObject({ outcome: 'valid', trxId: 'TRX-2062' });
  });
});

describe('S11a Env mock-URL guard, sequence/fundability helpers, whitelist & availability', () => {
  it('refuses GATEWAY_MOCK_BASE_URL in production or when SSLCOMMERZ_IS_LIVE=true', () => {
    expect(() =>
      validateGatewayMockGuard({
        nodeEnv: 'development',
        sslcommerzIsLive: 'false',
        gatewayMockBaseUrl: 'http://127.0.0.1:4100',
      })
    ).not.toThrow();

    expect(() =>
      validateGatewayMockGuard({
        nodeEnv: 'production',
        sslcommerzIsLive: 'false',
        gatewayMockBaseUrl: 'http://127.0.0.1:4100',
      })
    ).toThrow(/GATEWAY_MOCK_BASE_URL/);

    expect(() =>
      validateGatewayMockGuard({
        nodeEnv: 'development',
        sslcommerzIsLive: 'true',
        gatewayMockBaseUrl: 'http://127.0.0.1:4100',
      })
    ).toThrow(/GATEWAY_MOCK_BASE_URL/);

    expect(() =>
      validateGatewayMockGuard({
        nodeEnv: 'production',
        sslcommerzIsLive: 'true',
        gatewayMockBaseUrl: '',
      })
    ).not.toThrow();
  });

  it('enforces milestone sequence order and contract fundability per state', () => {
    const milestones = [
      { id: 'm1', sequenceOrder: 1, status: 'pending' as const },
      { id: 'm2', sequenceOrder: 2, status: 'pending' as const },
      { id: 'm3', sequenceOrder: 3, status: 'pending' as const },
    ];
    expect(getNextPayableMilestoneId(milestones, true)).toBe('m1');
    expect(getMilestonePayEligibility(milestones[1]!, milestones, true)).toEqual({
      payable: false,
      reason: 'earlier_unpaid',
    });

    const m1Funded = [
      { id: 'm1', sequenceOrder: 1, status: 'funded' as const },
      { id: 'm2', sequenceOrder: 2, status: 'pending' as const },
      { id: 'm3', sequenceOrder: 3, status: 'pending' as const },
    ];
    expect(getNextPayableMilestoneId(m1Funded, true)).toBe('m2');
    expect(getNextPayableMilestoneId(m1Funded, false)).toBeNull();

    expect(isTrack1ContractFundable('awarded', 'accepted')).toBe(true);
    expect(isTrack1ContractFundable('in_progress', 'accepted')).toBe(true);
    expect(isTrack1ContractFundable('cancelled', 'accepted')).toBe(false);
    expect(isTrack1ContractFundable('completed', 'accepted')).toBe(false);

    expect(isTrack2ContractFundable('pending_advance')).toBe(true);
    expect(isTrack2ContractFundable('confirmed')).toBe(true);
    expect(isTrack2ContractFundable('in_delivery')).toBe(true);
    expect(isTrack2ContractFundable('delivered')).toBe(true);
    expect(isTrack2ContractFundable('cancelled')).toBe(false);
    expect(isTrack2ContractFundable('completed')).toBe(false);
  });

  it('computes 10x annual subscription price and result-page states', () => {
    expect(
      getSubscriptionCheckoutPrice(
        { priceMonthlyBdt: 3000, priceAnnualBdt: 30000 },
        'monthly'
      )
    ).toBe(3000);
    expect(
      getSubscriptionCheckoutPrice(
        { priceMonthlyBdt: 3000, priceAnnualBdt: 30000 },
        'annual'
      )
    ).toBe(30000);

    expect(
      mapPaymentResultState({ status: 'processing', timedOut: false, reconciled: false })
    ).toBe('confirming');
    expect(
      mapPaymentResultState({ status: 'processing', timedOut: true, reconciled: true })
    ).toBe('still_confirming');
    expect(
      mapPaymentResultState({ status: 'succeeded', timedOut: false, reconciled: false })
    ).toBe('succeeded');
    expect(
      mapPaymentResultState({
        status: 'succeeded',
        timedOut: false,
        reconciled: false,
        hasLateConflictRefund: true,
      })
    ).toBe('late_conflict_refund');
    expect(
      mapPaymentResultState({ status: 'failed', timedOut: false, reconciled: false })
    ).toBe('failed');
    expect(
      mapPaymentResultState({ status: 'cancelled', timedOut: false, reconciled: false })
    ).toBe('cancelled');
  });

  it('whitelists gateway payloads stripping card and customer contact fields', () => {
    const sslcClean = whitelistGatewayPayload('sslcommerz', {
      tran_id: 'PKP-1',
      val_id: 'VAL-1',
      status: 'VALID',
      amount: '3000.00',
      currency: 'BDT',
      bank_tran_id: 'BK-1',
      tran_date: '2026-12-08',
      risk_level: '0',
      store_amount: '2925.00',
      card_no: '411111XXXXXX1111',
      card_issuer: 'City Bank',
      cus_email: 'user@example.com',
      cus_phone: '01711111111',
    });
    expect(Object.keys(sslcClean)).toEqual([
      'tran_id',
      'val_id',
      'status',
      'amount',
      'currency',
      'bank_tran_id',
      'tran_date',
      'risk_level',
      'store_amount',
    ]);

    const bkashClean = whitelistGatewayPayload('bkash', {
      paymentID: 'PID-1',
      trxID: 'TRX-1',
      transactionStatus: 'Completed',
      amount: '2500.00',
      currency: 'BDT',
      merchantInvoiceNumber: 'PKP-2',
      paymentExecuteTime: '2026-12-08T19:00:00',
      customerMsisdn: '01770618575',
      id_token: 'secret-jwt',
    });
    expect(Object.keys(bkashClean)).toEqual([
      'paymentID',
      'trxID',
      'transactionStatus',
      'amount',
      'currency',
      'merchantInvoiceNumber',
      'paymentExecuteTime',
    ]);
  });

  it('computes gateway availability from PAYMENT_GATEWAYS_ENABLED and credentials', () => {
    expect(
      getAvailableGatewaysFromEnv({
        PAYMENT_GATEWAYS_ENABLED: 'sslcommerz,bkash',
        SSLCOMMERZ_STORE_ID: 'id',
        SSLCOMMERZ_STORE_PASSWORD: 'pw',
        BKASH_APP_KEY: 'k',
        BKASH_APP_SECRET: 's',
        BKASH_USERNAME: 'u',
        BKASH_PASSWORD: 'p',
        BKASH_BASE_URL: 'https://tokenized.sandbox.bka.sh/v1.2.0-beta',
      })
    ).toEqual({ sslcommerz: true, bkash: true });

    expect(
      getAvailableGatewaysFromEnv({
        PAYMENT_GATEWAYS_ENABLED: 'bkash',
        SSLCOMMERZ_STORE_ID: 'id',
        SSLCOMMERZ_STORE_PASSWORD: 'pw',
        BKASH_APP_KEY: 'k',
        BKASH_APP_SECRET: 's',
        BKASH_USERNAME: 'u',
        BKASH_PASSWORD: 'p',
        GATEWAY_MOCK_BASE_URL: 'http://127.0.0.1:4100',
      })
    ).toEqual({ sslcommerz: false, bkash: true });

    expect(
      getAvailableGatewaysFromEnv({
        PAYMENT_GATEWAYS_ENABLED: 'sslcommerz,bkash',
      })
    ).toEqual({ sslcommerz: false, bkash: false });
  });
});
