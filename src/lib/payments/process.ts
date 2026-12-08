import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Json, PaymentGateway, PaymentPurpose, PaymentStatus } from '@/lib/supabase/database.types';
import { scheduleEmailDispatch } from '@/lib/email/dispatcher';
import {
  querySslcommerzByTranId,
  validateSslcommerzTransaction,
  verifySslcommerzPayloadIntegrity,
} from '@/lib/payments/sslcommerz';
import {
  executeAndVerifyBkashPayment,
  queryAndVerifyBkashPayment,
} from '@/lib/payments/bkash';

export interface GatewayPaymentRecord {
  id: string;
  payment_reference: string;
  gateway: PaymentGateway;
  amount: number;
  currency: string;
  status: PaymentStatus;
  purpose: PaymentPurpose;
  payer_id: string;
  payee_id: string | null;
  milestone_id: string | null;
  subscription_id: string | null;
  gateway_session_key: string | null;
  gateway_trx_id: string | null;
  metadata: Record<string, unknown> | null;
}

export interface GatewayProcessingResult {
  httpStatus: number;
  outcome: string;
  paymentReference: string | null;
}

export async function getPaymentForGateway(params: {
  paymentReference?: string | null;
  sessionKey?: string | null;
}): Promise<GatewayPaymentRecord | null> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc('get_payment_for_gateway', {
    p_payment_reference: params.paymentReference ?? null,
    p_session_key: params.sessionKey ?? null,
  });
  if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
    return null;
  }
  return data as unknown as GatewayPaymentRecord;
}

function logPaymentOutcome(
  gateway: 'sslcommerz' | 'bkash' | 'reconcile',
  paymentReference: string | null,
  outcome: string
): void {
  console.info(`[payments:${gateway}]`, {
    paymentReference: paymentReference ?? 'unknown',
    outcome,
  });
}

async function applyVerifiedOutcome(input: {
  paymentReference: string;
  gateway: 'sslcommerz' | 'bkash';
  result:
    | {
        outcome: 'valid';
        gatewayTrxId: string;
        gatewayValId?: string;
        amount: string;
        currency: string;
        rawPayload: Record<string, string | number | boolean>;
      }
    | {
        outcome: 'mismatch';
        reason: string;
        gatewayTrxId: string | null;
        gatewayValId?: string;
        amount: string;
        currency: string;
        rawPayload: Record<string, string | number | boolean>;
      }
    | {
        outcome: 'failed';
        reason: string;
      }
    | {
        outcome: 'cancelled';
        reason: string;
      }
    | {
        outcome: 'pending';
      };
}): Promise<{ httpStatus: number; outcome: string }> {
  const admin = createAdminClient();
  const { result } = input;

  if (result.outcome === 'pending') {
    return { httpStatus: 200, outcome: 'PENDING' };
  }

  if (result.outcome === 'failed' || result.outcome === 'cancelled') {
    const statusToSet: PaymentStatus =
      result.outcome === 'cancelled' ? 'cancelled' : 'failed';
    const { data, error } = await admin.rpc('fail_payment', {
      p_payment_reference: input.paymentReference,
      p_gateway: input.gateway,
      p_status: statusToSet,
      p_reason: result.reason,
    });
    if (error) {
      return { httpStatus: 500, outcome: 'DB_ERROR' };
    }
    const row = (data ?? {}) as Record<string, unknown>;
    return {
      httpStatus: 200,
      outcome: String(row.outcome ?? statusToSet.toUpperCase()),
    };
  }

  if (result.outcome === 'mismatch') {
    const { error } = await admin.rpc('fail_payment', {
      p_payment_reference: input.paymentReference,
      p_gateway: input.gateway,
      p_status: 'failed',
      p_reason: result.reason,
    });
    if (error) {
      return { httpStatus: 500, outcome: 'DB_ERROR' };
    }
    return {
      httpStatus: 400,
      outcome: result.reason,
    };
  }

  const { data, error } = await admin.rpc('complete_payment', {
    p_payment_reference: input.paymentReference,
    p_gateway: input.gateway,
    p_verified: {
      gateway_trx_id: result.gatewayTrxId,
      gateway_val_id: result.gatewayValId ?? null,
      amount: result.amount,
      currency: result.currency,
      raw_payload: result.rawPayload as Json,
    },
  });

  if (error) {
    return { httpStatus: 500, outcome: 'DB_ERROR' };
  }

  const row = (data ?? {}) as Record<string, unknown>;
  const outcome = String(row.outcome ?? 'UNKNOWN');

  if (outcome === 'SUCCEEDED' || outcome === 'LATE_CONFLICT_REFUND_RECORDED') {
    scheduleEmailDispatch();
  }

  if (outcome === 'DUPLICATE_TRX_REFUSED') {
    return { httpStatus: 409, outcome };
  }

  return { httpStatus: 200, outcome };
}

export async function processSslcommerzNotification(
  payload: Record<string, string | undefined>,
  options: { source: 'ipn' | 'callback'; hint?: string }
): Promise<GatewayProcessingResult> {
  const tranId = payload.tran_id?.trim() ?? '';
  if (!tranId) {
    logPaymentOutcome('sslcommerz', null, 'MISSING_TRAN_ID');
    return { httpStatus: 400, outcome: 'MISSING_TRAN_ID', paymentReference: null };
  }

  const payment = await getPaymentForGateway({ paymentReference: tranId });
  if (!payment) {
    logPaymentOutcome('sslcommerz', tranId, 'UNKNOWN_REFERENCE');
    return { httpStatus: 404, outcome: 'UNKNOWN_REFERENCE', paymentReference: tranId };
  }

  if (payment.gateway !== 'sslcommerz') {
    logPaymentOutcome('sslcommerz', tranId, 'GATEWAY_MISMATCH');
    return { httpStatus: 400, outcome: 'GATEWAY_MISMATCH', paymentReference: tranId };
  }

  if (payment.status === 'succeeded') {
    logPaymentOutcome('sslcommerz', tranId, 'ALREADY_PROCESSED');
    return { httpStatus: 200, outcome: 'ALREADY_PROCESSED', paymentReference: tranId };
  }

  const payloadStatus = (payload.status ?? '').trim().toUpperCase();
  const valId = payload.val_id?.trim() ?? '';
  const hint = options.hint?.trim().toLowerCase();

  if (
    ((hint === 'fail' || hint === 'cancel') && !valId) ||
    payloadStatus === 'FAILED' ||
    payloadStatus === 'CANCELLED'
  ) {
    const failStatus: PaymentStatus =
      hint === 'cancel' || payloadStatus === 'CANCELLED' ? 'cancelled' : 'failed';
    const admin = createAdminClient();
    const { error } = await admin.rpc('fail_payment', {
      p_payment_reference: tranId,
      p_gateway: 'sslcommerz',
      p_status: failStatus,
      p_reason: `sslc_${failStatus}`,
    });
    if (error) {
      logPaymentOutcome('sslcommerz', tranId, 'DB_ERROR');
      return { httpStatus: 500, outcome: 'DB_ERROR', paymentReference: tranId };
    }
    logPaymentOutcome('sslcommerz', tranId, failStatus.toUpperCase());
    return {
      httpStatus: 200,
      outcome: failStatus.toUpperCase(),
      paymentReference: tranId,
    };
  }

  if (!valId) {
    logPaymentOutcome('sslcommerz', tranId, 'MISSING_VAL_ID');
    return { httpStatus: 400, outcome: 'MISSING_VAL_ID', paymentReference: tranId };
  }

  let signatureValid = false;
  try {
    signatureValid = verifySslcommerzPayloadIntegrity(payload);
  } catch {
    logPaymentOutcome('sslcommerz', tranId, 'CONFIG_ERROR');
    return { httpStatus: 500, outcome: 'CONFIG_ERROR', paymentReference: tranId };
  }

  if (!signatureValid) {
    const admin = createAdminClient();
    await admin.rpc('fail_payment', {
      p_payment_reference: tranId,
      p_gateway: 'sslcommerz',
      p_status: 'failed',
      p_reason: 'invalid_signature',
    });
    logPaymentOutcome('sslcommerz', tranId, 'INVALID_SIGNATURE');
    return { httpStatus: 400, outcome: 'INVALID_SIGNATURE', paymentReference: tranId };
  }

  let validated;
  try {
    validated = await validateSslcommerzTransaction({
      valId,
      expectedReference: payment.payment_reference,
      expectedAmount: payment.amount,
    });
  } catch {
    logPaymentOutcome('sslcommerz', tranId, 'GATEWAY_UNAVAILABLE');
    return {
      httpStatus: 503,
      outcome: 'GATEWAY_UNAVAILABLE',
      paymentReference: tranId,
    };
  }

  const applied = await applyVerifiedOutcome({
    paymentReference: payment.payment_reference,
    gateway: 'sslcommerz',
    result: validated,
  });

  logPaymentOutcome('sslcommerz', tranId, applied.outcome);
  return {
    httpStatus: applied.httpStatus,
    outcome: applied.outcome,
    paymentReference: payment.payment_reference,
  };
}

export async function processBkashCallback(input: {
  paymentId: string;
  statusHint?: string;
}): Promise<GatewayProcessingResult> {
  const paymentId = input.paymentId.trim();
  if (!paymentId) {
    logPaymentOutcome('bkash', null, 'MISSING_PAYMENT_ID');
    return { httpStatus: 400, outcome: 'MISSING_PAYMENT_ID', paymentReference: null };
  }

  const payment = await getPaymentForGateway({ sessionKey: paymentId });
  if (!payment) {
    logPaymentOutcome('bkash', null, 'UNKNOWN_SESSION');
    return { httpStatus: 404, outcome: 'UNKNOWN_SESSION', paymentReference: null };
  }

  if (payment.gateway !== 'bkash') {
    logPaymentOutcome('bkash', payment.payment_reference, 'GATEWAY_MISMATCH');
    return {
      httpStatus: 400,
      outcome: 'GATEWAY_MISMATCH',
      paymentReference: payment.payment_reference,
    };
  }

  if (payment.status === 'succeeded') {
    logPaymentOutcome('bkash', payment.payment_reference, 'ALREADY_PROCESSED');
    return {
      httpStatus: 200,
      outcome: 'ALREADY_PROCESSED',
      paymentReference: payment.payment_reference,
    };
  }

  const hint = input.statusHint?.trim().toLowerCase();
  if (hint === 'failure' || hint === 'cancel') {
    const failStatus: PaymentStatus = hint === 'cancel' ? 'cancelled' : 'failed';
    const admin = createAdminClient();
    const { error } = await admin.rpc('fail_payment', {
      p_payment_reference: payment.payment_reference,
      p_gateway: 'bkash',
      p_status: failStatus,
      p_reason: `bkash_${hint}`,
    });
    if (error) {
      logPaymentOutcome('bkash', payment.payment_reference, 'DB_ERROR');
      return {
        httpStatus: 500,
        outcome: 'DB_ERROR',
        paymentReference: payment.payment_reference,
      };
    }
    logPaymentOutcome('bkash', payment.payment_reference, failStatus.toUpperCase());
    return {
      httpStatus: 200,
      outcome: failStatus.toUpperCase(),
      paymentReference: payment.payment_reference,
    };
  }

  let verified;
  try {
    verified = await executeAndVerifyBkashPayment({
      paymentId,
      expectedReference: payment.payment_reference,
      expectedAmount: payment.amount,
    });
  } catch {
    logPaymentOutcome('bkash', payment.payment_reference, 'GATEWAY_UNAVAILABLE');
    return {
      httpStatus: 503,
      outcome: 'GATEWAY_UNAVAILABLE',
      paymentReference: payment.payment_reference,
    };
  }

  const applied = await applyVerifiedOutcome({
    paymentReference: payment.payment_reference,
    gateway: 'bkash',
    result:
      verified.outcome === 'valid'
        ? {
            outcome: 'valid',
            gatewayTrxId: verified.trxId,
            amount: verified.amount,
            currency: verified.currency,
            rawPayload: verified.rawPayload,
          }
        : verified.outcome === 'mismatch'
          ? {
              outcome: 'mismatch',
              reason: verified.reason,
              gatewayTrxId: verified.trxId,
              amount: verified.amount,
              currency: verified.currency,
              rawPayload: verified.rawPayload,
            }
          : verified,
  });

  logPaymentOutcome('bkash', payment.payment_reference, applied.outcome);
  return {
    httpStatus: applied.httpStatus,
    outcome: applied.outcome,
    paymentReference: payment.payment_reference,
  };
}

export async function reconcilePaymentWithGateway(
  payment: GatewayPaymentRecord
): Promise<GatewayProcessingResult> {
  if (payment.status !== 'initiated' && payment.status !== 'processing') {
    return {
      httpStatus: 200,
      outcome: 'ALREADY_TERMINAL',
      paymentReference: payment.payment_reference,
    };
  }

  if (payment.gateway === 'sslcommerz') {
    let queried;
    try {
      queried = await querySslcommerzByTranId({
        paymentReference: payment.payment_reference,
        expectedAmount: payment.amount,
      });
    } catch {
      logPaymentOutcome(
        'reconcile',
        payment.payment_reference,
        'GATEWAY_UNAVAILABLE'
      );
      return {
        httpStatus: 503,
        outcome: 'GATEWAY_UNAVAILABLE',
        paymentReference: payment.payment_reference,
      };
    }

    const applied = await applyVerifiedOutcome({
      paymentReference: payment.payment_reference,
      gateway: 'sslcommerz',
      result: queried,
    });
    logPaymentOutcome('reconcile', payment.payment_reference, applied.outcome);
    return {
      httpStatus: applied.httpStatus,
      outcome: applied.outcome,
      paymentReference: payment.payment_reference,
    };
  }

  if (payment.gateway === 'bkash') {
    if (!payment.gateway_session_key) {
      return {
        httpStatus: 200,
        outcome: 'NO_SESSION_KEY',
        paymentReference: payment.payment_reference,
      };
    }

    let queried;
    try {
      queried = await queryAndVerifyBkashPayment({
        paymentId: payment.gateway_session_key,
        expectedReference: payment.payment_reference,
        expectedAmount: payment.amount,
      });
    } catch {
      logPaymentOutcome(
        'reconcile',
        payment.payment_reference,
        'GATEWAY_UNAVAILABLE'
      );
      return {
        httpStatus: 503,
        outcome: 'GATEWAY_UNAVAILABLE',
        paymentReference: payment.payment_reference,
      };
    }

    const applied = await applyVerifiedOutcome({
      paymentReference: payment.payment_reference,
      gateway: 'bkash',
      result:
        queried.outcome === 'valid'
          ? {
              outcome: 'valid',
              gatewayTrxId: queried.trxId,
              amount: queried.amount,
              currency: queried.currency,
              rawPayload: queried.rawPayload,
            }
          : queried.outcome === 'mismatch'
            ? {
                outcome: 'mismatch',
                reason: queried.reason,
                gatewayTrxId: queried.trxId,
                amount: queried.amount,
                currency: queried.currency,
                rawPayload: queried.rawPayload,
              }
            : queried,
    });
    logPaymentOutcome('reconcile', payment.payment_reference, applied.outcome);
    return {
      httpStatus: applied.httpStatus,
      outcome: applied.outcome,
      paymentReference: payment.payment_reference,
    };
  }

  return {
    httpStatus: 400,
    outcome: 'UNSUPPORTED_GATEWAY',
    paymentReference: payment.payment_reference,
  };
}
