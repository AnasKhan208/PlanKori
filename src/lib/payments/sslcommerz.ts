import 'server-only';
import { getServerEnv } from '@/env';
import {
  GATEWAY_NEUTRAL_PLACEHOLDERS,
  GATEWAY_TIMEOUT_MS,
  amountsMatchExact,
  formatGatewayAmount,
  verifySslcommerzSignature,
  whitelistGatewayPayload,
} from '@/lib/payments/helpers';

export interface SslcommerzConfig {
  baseUrl: string;
  appUrl: string;
  storeId: string;
  storePassword: string;
}

export function getSslcommerzConfig(): SslcommerzConfig {
  const env = getServerEnv();
  const storeId = env.SSLCOMMERZ_STORE_ID?.trim();
  const storePassword = env.SSLCOMMERZ_STORE_PASSWORD?.trim();
  if (!storeId || !storePassword) {
    throw new Error('SSLCOMMERZ_NOT_CONFIGURED');
  }

  const mockBase = env.GATEWAY_MOCK_BASE_URL?.trim();
  const baseUrl = mockBase
    ? `${mockBase.replace(/\/+$/, '')}/sslcommerz`
    : env.SSLCOMMERZ_IS_LIVE === 'true'
      ? 'https://securepay.sslcommerz.com'
      : 'https://sandbox.sslcommerz.com';

  return {
    baseUrl,
    appUrl: env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, ''),
    storeId,
    storePassword,
  };
}

export interface CreateSslcommerzSessionInput {
  paymentReference: string;
  amount: number | string;
  description: string;
  customerName?: string | null;
  customerEmail?: string | null;
  customerPhone?: string | null;
  customerAddress?: string | null;
  customerCity?: string | null;
}

export interface CreateSslcommerzSessionResult {
  gatewayPageUrl: string;
  sessionKey: string;
}

export async function createSslcommerzSession(
  input: CreateSslcommerzSessionInput,
  fetchImpl: typeof fetch = fetch,
  configOverride?: SslcommerzConfig
): Promise<CreateSslcommerzSessionResult> {
  const config = configOverride ?? getSslcommerzConfig();
  const callbackBase = `${config.appUrl}/api/payments/sslcommerz/callback`;

  const params = new URLSearchParams({
    store_id: config.storeId,
    store_passwd: config.storePassword,
    total_amount: formatGatewayAmount(input.amount),
    currency: 'BDT',
    tran_id: input.paymentReference,
    success_url: `${callbackBase}?hint=success`,
    fail_url: `${callbackBase}?hint=fail`,
    cancel_url: `${callbackBase}?hint=cancel`,
    ipn_url: `${config.appUrl}/api/payments/sslcommerz/ipn`,
    shipping_method: 'NO',
    num_of_item: '1',
    product_name: input.description.slice(0, 250) || 'PlanKori Payment',
    product_category: 'Event Services',
    product_profile: 'non-physical-goods',
    cus_name:
      input.customerName?.trim() || GATEWAY_NEUTRAL_PLACEHOLDERS.name,
    cus_email:
      input.customerEmail?.trim() || GATEWAY_NEUTRAL_PLACEHOLDERS.email,
    cus_add1:
      input.customerAddress?.trim() || GATEWAY_NEUTRAL_PLACEHOLDERS.address,
    cus_city:
      input.customerCity?.trim() || GATEWAY_NEUTRAL_PLACEHOLDERS.city,
    cus_postcode: GATEWAY_NEUTRAL_PLACEHOLDERS.postcode,
    cus_country: GATEWAY_NEUTRAL_PLACEHOLDERS.country,
    cus_phone:
      input.customerPhone?.trim() || GATEWAY_NEUTRAL_PLACEHOLDERS.phone,
  });

  const response = await fetchImpl(`${config.baseUrl}/gwprocess/v4/api.php`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: params.toString(),
    signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error(`SSLCOMMERZ_HTTP_${response.status}`);
  }

  const data = (await response.json()) as Record<string, unknown>;
  const status = String(data.status ?? '').toUpperCase();
  const gatewayPageUrl =
    typeof data.GatewayPageURL === 'string' ? data.GatewayPageURL.trim() : '';
  const sessionKey =
    typeof data.sessionkey === 'string' ? data.sessionkey.trim() : '';

  if (status !== 'SUCCESS' || !gatewayPageUrl || !sessionKey) {
    throw new Error('SSLCOMMERZ_SESSION_FAILED');
  }

  return { gatewayPageUrl, sessionKey };
}

export type SslcommerzValidationOutcome =
  | {
      outcome: 'valid';
      gatewayTrxId: string;
      gatewayValId: string;
      amount: string;
      currency: string;
      tranId: string;
      rawPayload: Record<string, string | number | boolean>;
    }
  | {
      outcome: 'mismatch';
      reason: string;
      gatewayTrxId: string | null;
      gatewayValId: string;
      amount: string;
      currency: string;
      rawPayload: Record<string, string | number | boolean>;
    }
  | {
      outcome: 'failed' | 'cancelled';
      reason: string;
    };

export async function validateSslcommerzTransaction(
  input: {
    valId: string;
    expectedReference: string;
    expectedAmount: number | string;
  },
  fetchImpl: typeof fetch = fetch,
  configOverride?: SslcommerzConfig
): Promise<SslcommerzValidationOutcome> {
  const config = configOverride ?? getSslcommerzConfig();
  const url = new URL(`${config.baseUrl}/validator/api/validationserverAPI.php`);
  url.searchParams.set('val_id', input.valId);
  url.searchParams.set('store_id', config.storeId);
  url.searchParams.set('store_passwd', config.storePassword);
  url.searchParams.set('v', '1');
  url.searchParams.set('format', 'json');

  const response = await fetchImpl(url.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error(`SSLCOMMERZ_VALIDATION_HTTP_${response.status}`);
  }

  const data = (await response.json()) as Record<string, unknown>;
  const status = String(data.status ?? '').toUpperCase();
  const currency = String(data.currency ?? '').toUpperCase();
  const tranId = String(data.tran_id ?? '').trim();
  const valId = String(data.val_id ?? input.valId).trim();
  const amountStr = String(data.amount ?? '').trim();
  const bankTranId = String(data.bank_tran_id ?? '').trim();
  const gatewayTrxId = bankTranId || valId;
  const whitelisted = whitelistGatewayPayload('sslcommerz', data);

  if (status === 'CANCELLED') {
    return { outcome: 'cancelled', reason: 'gateway_cancelled' };
  }
  if (status !== 'VALID' && status !== 'VALIDATED') {
    return {
      outcome: 'failed',
      reason: `gateway_status_${status.toLowerCase() || 'invalid'}`,
    };
  }

  if (tranId !== input.expectedReference) {
    return {
      outcome: 'mismatch',
      reason: 'tran_id_mismatch',
      gatewayTrxId,
      gatewayValId: valId,
      amount: amountStr,
      currency,
      rawPayload: whitelisted,
    };
  }
  if (currency !== 'BDT') {
    return {
      outcome: 'mismatch',
      reason: 'currency_mismatch',
      gatewayTrxId,
      gatewayValId: valId,
      amount: amountStr,
      currency,
      rawPayload: whitelisted,
    };
  }
  if (!amountsMatchExact(amountStr, input.expectedAmount)) {
    return {
      outcome: 'mismatch',
      reason: 'amount_mismatch',
      gatewayTrxId,
      gatewayValId: valId,
      amount: amountStr,
      currency,
      rawPayload: whitelisted,
    };
  }

  return {
    outcome: 'valid',
    gatewayTrxId,
    gatewayValId: valId,
    amount: formatGatewayAmount(amountStr),
    currency,
    tranId,
    rawPayload: whitelisted,
  };
}

export type SslcommerzQueryOutcome =
  | SslcommerzValidationOutcome
  | { outcome: 'pending' };

export async function querySslcommerzByTranId(
  input: {
    paymentReference: string;
    expectedAmount: number | string;
  },
  fetchImpl: typeof fetch = fetch,
  configOverride?: SslcommerzConfig
): Promise<SslcommerzQueryOutcome> {
  const config = configOverride ?? getSslcommerzConfig();
  const url = new URL(
    `${config.baseUrl}/validator/api/merchantTransIDvalidationAPI.php`
  );
  url.searchParams.set('tran_id', input.paymentReference);
  url.searchParams.set('store_id', config.storeId);
  url.searchParams.set('store_passwd', config.storePassword);
  url.searchParams.set('v', '1');
  url.searchParams.set('format', 'json');

  const response = await fetchImpl(url.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error(`SSLCOMMERZ_QUERY_HTTP_${response.status}`);
  }

  const data = (await response.json()) as Record<string, unknown>;
  const elements = Array.isArray(data.element)
    ? (data.element as Array<Record<string, unknown>>)
    : [];

  if (elements.length === 0) {
    return { outcome: 'pending' };
  }

  const matching =
    elements.find(
      (el) => String(el.tran_id ?? '').trim() === input.paymentReference
    ) ?? elements[0];

  if (!matching) {
    return { outcome: 'pending' };
  }

  const elStatus = String(matching.status ?? '').toUpperCase();
  const valId = String(matching.val_id ?? '').trim();

  if ((elStatus === 'VALID' || elStatus === 'VALIDATED') && valId) {
    return validateSslcommerzTransaction(
      {
        valId,
        expectedReference: input.paymentReference,
        expectedAmount: input.expectedAmount,
      },
      fetchImpl,
      config
    );
  }

  if (elStatus === 'FAILED' || elStatus === 'INVALID_TRANSACTION') {
    return { outcome: 'failed', reason: 'gateway_failed' };
  }
  if (elStatus === 'CANCELLED') {
    return { outcome: 'cancelled', reason: 'gateway_cancelled' };
  }

  return { outcome: 'pending' };
}

export function verifySslcommerzPayloadIntegrity(
  payload: Record<string, string | undefined>,
  configOverride?: SslcommerzConfig
): boolean {
  const config = configOverride ?? getSslcommerzConfig();
  if (payload.store_id && payload.store_id.trim() !== config.storeId) {
    return false;
  }
  return verifySslcommerzSignature(payload, config.storePassword);
}
