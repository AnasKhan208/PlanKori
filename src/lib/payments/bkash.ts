import 'server-only';
import { getServerEnv } from '@/env';
import {
  GATEWAY_NEUTRAL_PLACEHOLDERS,
  GATEWAY_TIMEOUT_MS,
  amountsMatchExact,
  formatGatewayAmount,
  whitelistGatewayPayload,
} from '@/lib/payments/helpers';

export interface BkashConfig {
  baseUrl: string;
  appUrl: string;
  appKey: string;
  appSecret: string;
  username: string;
  password: string;
}

export function getBkashConfig(): BkashConfig {
  const env = getServerEnv();
  const appKey = env.BKASH_APP_KEY?.trim();
  const appSecret = env.BKASH_APP_SECRET?.trim();
  const username = env.BKASH_USERNAME?.trim();
  const password = env.BKASH_PASSWORD?.trim();
  const mockBase = env.GATEWAY_MOCK_BASE_URL?.trim();
  const configuredBase = env.BKASH_BASE_URL?.trim();

  if (!appKey || !appSecret || !username || !password || (!mockBase && !configuredBase)) {
    throw new Error('BKASH_NOT_CONFIGURED');
  }

  const baseUrl = mockBase
    ? `${mockBase.replace(/\/+$/, '')}/bkash`
    : configuredBase!.replace(/\/+$/, '');

  return {
    baseUrl,
    appUrl: env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, ''),
    appKey,
    appSecret,
    username,
    password,
  };
}

export async function grantBkashToken(
  fetchImpl: typeof fetch = fetch,
  configOverride?: BkashConfig
): Promise<string> {
  const config = configOverride ?? getBkashConfig();
  const response = await fetchImpl(
    `${config.baseUrl}/tokenized/checkout/token/grant`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        username: config.username,
        password: config.password,
      },
      body: JSON.stringify({
        app_key: config.appKey,
        app_secret: config.appSecret,
      }),
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
      cache: 'no-store',
    }
  );

  if (!response.ok) {
    throw new Error(`BKASH_GRANT_HTTP_${response.status}`);
  }

  const data = (await response.json()) as Record<string, unknown>;
  const idToken =
    typeof data.id_token === 'string' ? data.id_token.trim() : '';
  if (!idToken) {
    throw new Error('BKASH_GRANT_FAILED');
  }

  return idToken;
}

export interface CreateBkashPaymentInput {
  paymentReference: string;
  amount: number | string;
  payerPhone?: string | null;
}

export interface CreateBkashPaymentResult {
  paymentId: string;
  bkashUrl: string;
}

export async function createBkashPayment(
  input: CreateBkashPaymentInput,
  fetchImpl: typeof fetch = fetch,
  configOverride?: BkashConfig
): Promise<CreateBkashPaymentResult> {
  const config = configOverride ?? getBkashConfig();
  const idToken = await grantBkashToken(fetchImpl, config);

  const response = await fetchImpl(
    `${config.baseUrl}/tokenized/checkout/create`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        authorization: idToken,
        'x-app-key': config.appKey,
      },
      body: JSON.stringify({
        mode: '0011',
        payerReference:
          input.payerPhone?.trim() || GATEWAY_NEUTRAL_PLACEHOLDERS.phone,
        callbackURL: `${config.appUrl}/api/payments/bkash/callback`,
        amount: formatGatewayAmount(input.amount),
        currency: 'BDT',
        intent: 'sale',
        merchantInvoiceNumber: input.paymentReference,
      }),
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
      cache: 'no-store',
    }
  );

  if (!response.ok) {
    throw new Error(`BKASH_CREATE_HTTP_${response.status}`);
  }

  const data = (await response.json()) as Record<string, unknown>;
  const paymentId =
    typeof data.paymentID === 'string' ? data.paymentID.trim() : '';
  const bkashUrl =
    typeof data.bkashURL === 'string' ? data.bkashURL.trim() : '';

  if (!paymentId || !bkashUrl) {
    throw new Error('BKASH_CREATE_FAILED');
  }

  return { paymentId, bkashUrl };
}

export async function executeBkashPayment(
  input: { paymentId: string; idToken: string },
  fetchImpl: typeof fetch = fetch,
  configOverride?: BkashConfig
): Promise<Record<string, unknown>> {
  const config = configOverride ?? getBkashConfig();
  const response = await fetchImpl(
    `${config.baseUrl}/tokenized/checkout/execute`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        authorization: input.idToken,
        'x-app-key': config.appKey,
      },
      body: JSON.stringify({ paymentID: input.paymentId }),
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
      cache: 'no-store',
    }
  );

  if (!response.ok) {
    throw new Error(`BKASH_EXECUTE_HTTP_${response.status}`);
  }

  return (await response.json()) as Record<string, unknown>;
}

export async function queryBkashPayment(
  input: { paymentId: string; idToken: string },
  fetchImpl: typeof fetch = fetch,
  configOverride?: BkashConfig
): Promise<Record<string, unknown>> {
  const config = configOverride ?? getBkashConfig();
  const response = await fetchImpl(
    `${config.baseUrl}/tokenized/checkout/payment/status`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        authorization: input.idToken,
        'x-app-key': config.appKey,
      },
      body: JSON.stringify({ paymentID: input.paymentId }),
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
      cache: 'no-store',
    }
  );

  if (!response.ok) {
    throw new Error(`BKASH_QUERY_HTTP_${response.status}`);
  }

  return (await response.json()) as Record<string, unknown>;
}

export type BkashVerificationOutcome =
  | {
      outcome: 'valid';
      trxId: string;
      paymentId: string;
      amount: string;
      currency: string;
      merchantInvoiceNumber: string;
      rawPayload: Record<string, string | number | boolean>;
    }
  | {
      outcome: 'mismatch';
      reason: string;
      trxId: string | null;
      amount: string;
      currency: string;
      rawPayload: Record<string, string | number | boolean>;
    }
  | {
      outcome: 'failed' | 'cancelled' | 'pending';
      reason: string;
    };

export function evaluateBkashResponse(
  data: Record<string, unknown>,
  expectedReference: string,
  expectedAmount: number | string
): BkashVerificationOutcome {
  const txStatus = String(data.transactionStatus ?? '').trim();
  const currency = String(data.currency ?? '').trim().toUpperCase();
  const invoice = String(data.merchantInvoiceNumber ?? '').trim();
  const amountStr = String(data.amount ?? '').trim();
  const trxId = String(data.trxID ?? '').trim();
  const paymentId = String(data.paymentID ?? '').trim();
  const whitelisted = whitelistGatewayPayload('bkash', data);

  if (txStatus === 'Cancelled') {
    return { outcome: 'cancelled', reason: 'bkash_cancelled' };
  }
  if (txStatus === 'Initiated') {
    return { outcome: 'pending', reason: 'bkash_initiated' };
  }
  if (txStatus !== 'Completed') {
    return {
      outcome: 'failed',
      reason: `bkash_status_${txStatus.toLowerCase() || 'failed'}`,
    };
  }

  if (invoice !== expectedReference) {
    return {
      outcome: 'mismatch',
      reason: 'invoice_mismatch',
      trxId: trxId || null,
      amount: amountStr,
      currency,
      rawPayload: whitelisted,
    };
  }
  if (currency !== 'BDT') {
    return {
      outcome: 'mismatch',
      reason: 'currency_mismatch',
      trxId: trxId || null,
      amount: amountStr,
      currency,
      rawPayload: whitelisted,
    };
  }
  if (!amountsMatchExact(amountStr, expectedAmount)) {
    return {
      outcome: 'mismatch',
      reason: 'amount_mismatch',
      trxId: trxId || null,
      amount: amountStr,
      currency,
      rawPayload: whitelisted,
    };
  }
  if (!trxId) {
    return {
      outcome: 'mismatch',
      reason: 'missing_trx_id',
      trxId: null,
      amount: amountStr,
      currency,
      rawPayload: whitelisted,
    };
  }

  return {
    outcome: 'valid',
    trxId,
    paymentId,
    amount: formatGatewayAmount(amountStr),
    currency,
    merchantInvoiceNumber: invoice,
    rawPayload: whitelisted,
  };
}

function isAlreadyExecutedResponse(data: Record<string, unknown>): boolean {
  const code = String(data.statusCode ?? '').trim();
  const msg = String(data.statusMessage ?? '').toLowerCase();
  return code === '2062' || msg.includes('already');
}

export async function executeAndVerifyBkashPayment(
  input: {
    paymentId: string;
    expectedReference: string;
    expectedAmount: number | string;
  },
  fetchImpl: typeof fetch = fetch,
  configOverride?: BkashConfig
): Promise<BkashVerificationOutcome> {
  const config = configOverride ?? getBkashConfig();
  const idToken = await grantBkashToken(fetchImpl, config);

  let payload: Record<string, unknown>;
  try {
    const execRes = await executeBkashPayment(
      { paymentId: input.paymentId, idToken },
      fetchImpl,
      config
    );

    if (isAlreadyExecutedResponse(execRes)) {
      payload = await queryBkashPayment(
        { paymentId: input.paymentId, idToken },
        fetchImpl,
        config
      );
    } else {
      payload = execRes;
    }
  } catch {
    // On timeout or ambiguous execute failure, fall back to queryPayment before deciding
    payload = await queryBkashPayment(
      { paymentId: input.paymentId, idToken },
      fetchImpl,
      config
    );
  }

  return evaluateBkashResponse(
    payload,
    input.expectedReference,
    input.expectedAmount
  );
}

export async function queryAndVerifyBkashPayment(
  input: {
    paymentId: string;
    expectedReference: string;
    expectedAmount: number | string;
  },
  fetchImpl: typeof fetch = fetch,
  configOverride?: BkashConfig
): Promise<BkashVerificationOutcome> {
  const config = configOverride ?? getBkashConfig();
  const idToken = await grantBkashToken(fetchImpl, config);
  const payload = await queryBkashPayment(
    { paymentId: input.paymentId, idToken },
    fetchImpl,
    config
  );
  return evaluateBkashResponse(
    payload,
    input.expectedReference,
    input.expectedAmount
  );
}
