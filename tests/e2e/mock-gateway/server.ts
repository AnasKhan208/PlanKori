import http from 'node:http';
import {
  computeSslcommerzSignature,
  formatGatewayAmount,
} from '../../../src/lib/payments/helpers';

export type MockGatewayMode =
  | 'normal'
  | 'wrong_amount'
  | 'wrong_currency'
  | 'invalid_hash'
  | 'status_failed'
  | 'unknown_tran_id'
  | 'duplicate_ipn'
  | 'slow_response'
  | 'bkash_execute_timeout_then_query_success'
  | 'bkash_already_executed'
  | 'skip_auto_ipn';

interface SslcSession {
  sessionKey: string;
  tranId: string;
  valId: string;
  bankTranId: string;
  storeId: string;
  storePasswd: string;
  amount: string;
  successUrl: string;
  failUrl: string;
  cancelUrl: string;
  ipnUrl: string;
  status: 'INITIATED' | 'VALID' | 'FAILED' | 'CANCELLED';
  slowCallbackFailedOnce: boolean;
}

interface BkashSession {
  paymentID: string;
  merchantInvoiceNumber: string;
  amount: string;
  callbackURL: string;
  trxID: string;
  transactionStatus: 'Initiated' | 'Completed' | 'Failed' | 'Cancelled';
  slowPendingOnce: boolean;
}

const PORT = Number.parseInt(process.env.MOCK_GATEWAY_PORT ?? '4100', 10);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const VALID_TOKEN = 'mock-bkash-id-token-123';

let currentMode: MockGatewayMode = 'normal';
let seqCounter = 0;
const sslcBySessionKey = new Map<string, SslcSession>();
const sslcByTranId = new Map<string, SslcSession>();
const sslcByValId = new Map<string, SslcSession>();
const bkashByPaymentId = new Map<string, BkashSession>();

function nextId(prefix: string): string {
  seqCounter += 1;
  return `${prefix}${Date.now().toString(36).toUpperCase()}${seqCounter}`;
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  body: unknown
): void {
  const json = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  });
  res.end(json);
}

function sendHtml(
  res: http.ServerResponse,
  statusCode: number,
  html: string
): void {
  res.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(html);
}

function escapeAttr(val: string): string {
  return val
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function buildSslcCallbackFields(session: SslcSession, mode: MockGatewayMode) {
  const tranId =
    mode === 'unknown_tran_id' ? 'PKP-UNKNOWN-00000001' : session.tranId;
  const amount =
    mode === 'wrong_amount'
      ? formatGatewayAmount(Number(session.amount) + 55)
      : session.amount;
  const currency = mode === 'wrong_currency' ? 'USD' : 'BDT';
  const status = mode === 'status_failed' ? 'FAILED' : 'VALID';
  const verifyKey = 'amount,bank_tran_id,currency,status,store_id,tran_id,val_id';

  const baseFields: Record<string, string> = {
    tran_id: tranId,
    val_id: session.valId,
    amount,
    currency,
    status,
    bank_tran_id: session.bankTranId,
    store_id: session.storeId,
    tran_date: '2026-12-08 19:30:00',
    risk_level: '0',
    store_amount: amount,
    // Deliberate sensitive fields that MUST be stripped by whitelistGatewayPayload:
    card_no: '411111XXXXXX1111',
    card_issuer: 'MOCK BANK BANGLADESH',
    cus_phone: '01799999999',
    cus_email: 'mock-leak@example.com',
    verify_key: verifyKey,
  };

  const signature = computeSslcommerzSignature(
    baseFields,
    verifyKey,
    session.storePasswd
  );
  baseFields.verify_sign =
    mode === 'invalid_hash' ? '0'.repeat(32) : signature;

  return baseFields;
}

async function fireSslcIpn(
  session: SslcSession,
  mode: MockGatewayMode
): Promise<number> {
  const fields = buildSslcCallbackFields(session, mode);
  const body = new URLSearchParams(fields).toString();
  const res = await fetch(session.ipnUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  return res.status;
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url ?? '/', BASE_URL);
    const { pathname } = reqUrl;

    if (req.method === 'GET' && pathname === '/health') {
      return sendJson(res, 200, { ok: true, mode: currentMode });
    }

    if (req.method === 'POST' && pathname === '/__control/reset') {
      currentMode = 'normal';
      sslcBySessionKey.clear();
      sslcByTranId.clear();
      sslcByValId.clear();
      bkashByPaymentId.clear();
      return sendJson(res, 200, { ok: true, mode: currentMode });
    }

    if (req.method === 'POST' && pathname === '/__control/mode') {
      const parsed = JSON.parse((await readBody(req)) || '{}') as {
        mode?: MockGatewayMode;
      };
      if (parsed.mode) {
        currentMode = parsed.mode;
      }
      return sendJson(res, 200, { ok: true, mode: currentMode });
    }

    if (req.method === 'GET' && pathname === '/__control/sessions') {
      return sendJson(res, 200, {
        mode: currentMode,
        sslcommerz: Array.from(sslcByTranId.values()),
        bkash: Array.from(bkashByPaymentId.values()),
      });
    }

    if (req.method === 'POST' && pathname === '/__control/trigger-ipn') {
      const parsed = JSON.parse((await readBody(req)) || '{}') as {
        tranId?: string;
        mode?: MockGatewayMode;
      };
      const session = parsed.tranId
        ? sslcByTranId.get(parsed.tranId)
        : undefined;
      if (!session) {
        return sendJson(res, 404, { ok: false, error: 'SESSION_NOT_FOUND' });
      }
      session.status = 'VALID';
      const status = await fireSslcIpn(session, parsed.mode ?? currentMode);
      return sendJson(res, 200, { ok: true, ipnStatus: status });
    }

    // ------------------------------------------------------------------------
    // SSLCOMMERZ MOCK ENDPOINTS
    // ------------------------------------------------------------------------
    if (req.method === 'POST' && pathname === '/sslcommerz/gwprocess/v4/api.php') {
      const params = new URLSearchParams(await readBody(req));
      const tranId = params.get('tran_id') ?? '';
      const amount = params.get('total_amount') ?? '0.00';
      const storeId = params.get('store_id') ?? '';
      const storePasswd = params.get('store_passwd') ?? '';
      const successUrl = params.get('success_url') ?? '';
      const failUrl = params.get('fail_url') ?? '';
      const cancelUrl = params.get('cancel_url') ?? '';
      const ipnUrl = params.get('ipn_url') ?? '';

      if (!tranId || !storeId || !storePasswd) {
        return sendJson(res, 400, {
          status: 'FAILED',
          failedreason: 'Missing required fields',
        });
      }

      const sessionKey = nextId('SSLC-MOCK-');
      const session: SslcSession = {
        sessionKey,
        tranId,
        valId: nextId('VAL-MOCK-'),
        bankTranId: nextId('BANK-MOCK-'),
        storeId,
        storePasswd,
        amount: formatGatewayAmount(amount),
        successUrl,
        failUrl,
        cancelUrl,
        ipnUrl,
        status: 'INITIATED',
        slowCallbackFailedOnce: false,
      };
      sslcBySessionKey.set(sessionKey, session);
      sslcByTranId.set(tranId, session);
      sslcByValId.set(session.valId, session);

      return sendJson(res, 200, {
        status: 'SUCCESS',
        GatewayPageURL: `${BASE_URL}/sslcommerz/hosted/${encodeURIComponent(
          sessionKey
        )}`,
        sessionkey: sessionKey,
      });
    }

    if (
      req.method === 'GET' &&
      pathname.startsWith('/sslcommerz/hosted/') &&
      !pathname.endsWith('/action')
    ) {
      const sessionKey = decodeURIComponent(
        pathname.replace('/sslcommerz/hosted/', '')
      );
      const session = sslcBySessionKey.get(sessionKey);
      if (!session) {
        return sendHtml(res, 404, '<h1>Mock SSLCommerz Session Not Found</h1>');
      }

      return sendHtml(
        res,
        200,
        `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>SSLCommerz Mock Checkout</title></head>
  <body style="font-family: sans-serif; max-width: 480px; margin: 40px auto; padding: 16px;">
    <h1>SSLCommerz Sandbox Mock</h1>
    <p>Reference: <strong>${escapeAttr(session.tranId)}</strong></p>
    <p>Amount: <strong>BDT ${escapeAttr(session.amount)}</strong></p>
    <p>Mode: <code>${escapeAttr(currentMode)}</code></p>
    <div style="display: flex; gap: 12px; margin-top: 20px;">
      <form method="POST" action="/sslcommerz/hosted/${encodeURIComponent(
        sessionKey
      )}/action?kind=pay">
        <button type="submit" data-testid="mock-pay-btn" style="padding: 12px 20px; background: #0f766e; color: white; border: 0; border-radius: 8px; cursor: pointer;">Pay</button>
      </form>
      <form method="POST" action="/sslcommerz/hosted/${encodeURIComponent(
        sessionKey
      )}/action?kind=fail">
        <button type="submit" data-testid="mock-fail-btn" style="padding: 12px 20px; background: #dc2626; color: white; border: 0; border-radius: 8px; cursor: pointer;">Fail</button>
      </form>
      <form method="POST" action="/sslcommerz/hosted/${encodeURIComponent(
        sessionKey
      )}/action?kind=cancel">
        <button type="submit" data-testid="mock-cancel-btn" style="padding: 12px 20px; background: #64748b; color: white; border: 0; border-radius: 8px; cursor: pointer;">Cancel</button>
      </form>
    </div>
  </body>
</html>`
      );
    }

    if (
      req.method === 'POST' &&
      pathname.startsWith('/sslcommerz/hosted/') &&
      pathname.endsWith('/action')
    ) {
      const sessionKey = decodeURIComponent(
        pathname
          .replace('/sslcommerz/hosted/', '')
          .replace('/action', '')
      );
      const session = sslcBySessionKey.get(sessionKey);
      if (!session) {
        return sendHtml(res, 404, '<h1>Session Not Found</h1>');
      }

      const kind = reqUrl.searchParams.get('kind') ?? 'pay';
      if (kind === 'fail' || kind === 'cancel') {
        session.status = kind === 'cancel' ? 'CANCELLED' : 'FAILED';
        const targetUrl = kind === 'cancel' ? session.cancelUrl : session.failUrl;
        const fields: Record<string, string> = {
          tran_id: session.tranId,
          status: session.status,
          store_id: session.storeId,
        };
        const inputs = Object.entries(fields)
          .map(
            ([k, v]) =>
              `<input type="hidden" name="${escapeAttr(k)}" value="${escapeAttr(v)}" />`
          )
          .join('');
        return sendHtml(
          res,
          200,
          `<!doctype html><html><body>
            <form id="f" method="POST" action="${escapeAttr(targetUrl)}">${inputs}</form>
            <script>document.getElementById('f').submit();</script>
          </body></html>`
        );
      }

      session.status =
        currentMode === 'status_failed' ? 'FAILED' : 'VALID';

      if (currentMode === 'duplicate_ipn') {
        await Promise.allSettled([
          fireSslcIpn(session, 'normal'),
          fireSslcIpn(session, 'normal'),
        ]);
      } else if (
        currentMode !== 'slow_response' &&
        currentMode !== 'skip_auto_ipn'
      ) {
        await fireSslcIpn(session, currentMode).catch(() => undefined);
      }

      const fields = buildSslcCallbackFields(session, currentMode);
      const inputs = Object.entries(fields)
        .map(
          ([k, v]) =>
            `<input type="hidden" name="${escapeAttr(k)}" value="${escapeAttr(v)}" />`
        )
        .join('');

      return sendHtml(
        res,
        200,
        `<!doctype html><html><body>
          <form id="f" method="POST" action="${escapeAttr(
            session.successUrl
          )}">${inputs}</form>
          <script>document.getElementById('f').submit();</script>
        </body></html>`
      );
    }

    if (
      req.method === 'GET' &&
      pathname === '/sslcommerz/validator/api/validationserverAPI.php'
    ) {
      const valId = reqUrl.searchParams.get('val_id') ?? '';
      const session = sslcByValId.get(valId);
      if (!session) {
        return sendJson(res, 200, { status: 'INVALID_TRANSACTION' });
      }

      if (currentMode === 'slow_response' && !session.slowCallbackFailedOnce) {
        session.slowCallbackFailedOnce = true;
        return sendJson(res, 503, { status: 'TEMPORARY_UNAVAILABLE' });
      }

      const fields = buildSslcCallbackFields(session, currentMode);
      return sendJson(res, 200, {
        status: fields.status,
        tran_id: fields.tran_id,
        val_id: fields.val_id,
        amount: fields.amount,
        currency: fields.currency,
        bank_tran_id: fields.bank_tran_id,
        tran_date: fields.tran_date,
        risk_level: fields.risk_level,
        store_amount: fields.store_amount,
        card_no: fields.card_no,
        card_issuer: fields.card_issuer,
        cus_phone: fields.cus_phone,
        cus_email: fields.cus_email,
      });
    }

    if (
      req.method === 'GET' &&
      pathname === '/sslcommerz/validator/api/merchantTransIDvalidationAPI.php'
    ) {
      const tranId = reqUrl.searchParams.get('tran_id') ?? '';
      const session = sslcByTranId.get(tranId);
      if (!session) {
        return sendJson(res, 200, { APIConnect: 'DONE', element: [] });
      }

      const fields = buildSslcCallbackFields(session, currentMode);
      return sendJson(res, 200, {
        APIConnect: 'DONE',
        element: [
          {
            tran_id: session.tranId,
            val_id: session.valId,
            amount: fields.amount,
            currency: fields.currency,
            status: session.status === 'INITIATED' ? 'PENDING' : fields.status,
            bank_tran_id: session.bankTranId,
            tran_date: fields.tran_date,
          },
        ],
      });
    }

    // ------------------------------------------------------------------------
    // BKASH TOKENIZED CHECKOUT MOCK ENDPOINTS
    // ------------------------------------------------------------------------
    if (
      req.method === 'POST' &&
      pathname === '/bkash/tokenized/checkout/token/grant'
    ) {
      return sendJson(res, 200, {
        statusCode: '0000',
        statusMessage: 'Successful',
        id_token: VALID_TOKEN,
        token_type: 'Bearer',
        expires_in: 3600,
      });
    }

    if (
      req.method === 'POST' &&
      pathname === '/bkash/tokenized/checkout/create'
    ) {
      if (req.headers.authorization !== VALID_TOKEN) {
        return sendJson(res, 401, { statusCode: '4001', statusMessage: 'Unauthorized' });
      }
      const parsed = JSON.parse((await readBody(req)) || '{}') as {
        amount?: string;
        callbackURL?: string;
        merchantInvoiceNumber?: string;
      };
      const paymentID = nextId('TR0011MOCK');
      const session: BkashSession = {
        paymentID,
        merchantInvoiceNumber: parsed.merchantInvoiceNumber ?? '',
        amount: formatGatewayAmount(parsed.amount ?? '0'),
        callbackURL: parsed.callbackURL ?? '',
        trxID: nextId('BKASH-TRX-'),
        transactionStatus: 'Initiated',
        slowPendingOnce: false,
      };
      bkashByPaymentId.set(paymentID, session);
      return sendJson(res, 200, {
        statusCode: '0000',
        statusMessage: 'Successful',
        paymentID,
        bkashURL: `${BASE_URL}/bkash/hosted/${encodeURIComponent(paymentID)}`,
        transactionStatus: 'Initiated',
      });
    }

    if (
      req.method === 'GET' &&
      pathname.startsWith('/bkash/hosted/') &&
      !pathname.endsWith('/action')
    ) {
      const paymentID = decodeURIComponent(
        pathname.replace('/bkash/hosted/', '')
      );
      const session = bkashByPaymentId.get(paymentID);
      if (!session) {
        return sendHtml(res, 404, '<h1>Mock bKash Session Not Found</h1>');
      }

      return sendHtml(
        res,
        200,
        `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>bKash Sandbox Mock</title></head>
  <body style="font-family: sans-serif; max-width: 480px; margin: 40px auto; padding: 16px;">
    <h1>bKash Checkout Mock</h1>
    <p>Invoice: <strong>${escapeAttr(session.merchantInvoiceNumber)}</strong></p>
    <p>Amount: <strong>BDT ${escapeAttr(session.amount)}</strong></p>
    <p>Mode: <code>${escapeAttr(currentMode)}</code></p>
    <div style="display: flex; gap: 12px; margin-top: 20px;">
      <a href="/bkash/hosted/${encodeURIComponent(
        paymentID
      )}/action?kind=pay" data-testid="mock-pay-btn" style="padding: 12px 20px; background: #e2136e; color: white; text-decoration: none; border-radius: 8px;">Pay</a>
      <a href="/bkash/hosted/${encodeURIComponent(
        paymentID
      )}/action?kind=fail" data-testid="mock-fail-btn" style="padding: 12px 20px; background: #dc2626; color: white; text-decoration: none; border-radius: 8px;">Fail</a>
      <a href="/bkash/hosted/${encodeURIComponent(
        paymentID
      )}/action?kind=cancel" data-testid="mock-cancel-btn" style="padding: 12px 20px; background: #64748b; color: white; text-decoration: none; border-radius: 8px;">Cancel</a>
    </div>
  </body>
</html>`
      );
    }

    if (
      req.method === 'GET' &&
      pathname.startsWith('/bkash/hosted/') &&
      pathname.endsWith('/action')
    ) {
      const paymentID = decodeURIComponent(
        pathname.replace('/bkash/hosted/', '').replace('/action', '')
      );
      const session = bkashByPaymentId.get(paymentID);
      if (!session) {
        return sendHtml(res, 404, '<h1>Session Not Found</h1>');
      }
      const kind = reqUrl.searchParams.get('kind') ?? 'pay';
      const statusParam =
        kind === 'cancel'
          ? 'cancel'
          : kind === 'fail'
            ? 'failure'
            : 'success';

      if (kind === 'pay') {
        session.transactionStatus =
          currentMode === 'status_failed' ? 'Failed' : 'Completed';
      } else {
        session.transactionStatus = kind === 'cancel' ? 'Cancelled' : 'Failed';
      }

      const redirectUrl = new URL(session.callbackURL);
      redirectUrl.searchParams.set('paymentID', paymentID);
      redirectUrl.searchParams.set('status', statusParam);
      res.writeHead(302, { Location: redirectUrl.toString() });
      return res.end();
    }

    if (
      req.method === 'POST' &&
      pathname === '/bkash/tokenized/checkout/execute'
    ) {
      const parsed = JSON.parse((await readBody(req)) || '{}') as {
        paymentID?: string;
      };
      const session = parsed.paymentID
        ? bkashByPaymentId.get(parsed.paymentID)
        : undefined;
      if (!session) {
        return sendJson(res, 404, { statusCode: '2029', statusMessage: 'Invalid paymentID' });
      }

      if (currentMode === 'bkash_execute_timeout_then_query_success') {
        session.transactionStatus = 'Completed';
        await new Promise((resolve) => setTimeout(resolve, 6_500));
        return sendJson(res, 504, { statusCode: '5004', statusMessage: 'Timeout' });
      }

      if (currentMode === 'bkash_already_executed') {
        session.transactionStatus = 'Completed';
        return sendJson(res, 200, {
          statusCode: '2062',
          statusMessage: 'The payment has already been completed',
        });
      }

      if (currentMode === 'slow_response' && !session.slowPendingOnce) {
        session.slowPendingOnce = true;
        return sendJson(res, 503, { statusCode: '5003', statusMessage: 'Busy' });
      }

      const amount =
        currentMode === 'wrong_amount'
          ? formatGatewayAmount(Number(session.amount) + 25)
          : session.amount;
      const currency = currentMode === 'wrong_currency' ? 'USD' : 'BDT';
      const invoice =
        currentMode === 'unknown_tran_id'
          ? 'PKP-UNKNOWN-00000001'
          : session.merchantInvoiceNumber;

      return sendJson(res, 200, {
        statusCode: '0000',
        statusMessage: 'Successful',
        paymentID: session.paymentID,
        trxID: session.trxID,
        transactionStatus: session.transactionStatus,
        amount,
        currency,
        merchantInvoiceNumber: invoice,
        paymentExecuteTime: '2026-12-08T19:30:00+06:00',
        customerMsisdn: '01770618575',
      });
    }

    if (
      req.method === 'POST' &&
      pathname === '/bkash/tokenized/checkout/payment/status'
    ) {
      const parsed = JSON.parse((await readBody(req)) || '{}') as {
        paymentID?: string;
      };
      const session = parsed.paymentID
        ? bkashByPaymentId.get(parsed.paymentID)
        : undefined;
      if (!session) {
        return sendJson(res, 404, { statusCode: '2029', statusMessage: 'Invalid paymentID' });
      }

      const amount =
        currentMode === 'wrong_amount'
          ? formatGatewayAmount(Number(session.amount) + 25)
          : session.amount;
      const currency = currentMode === 'wrong_currency' ? 'USD' : 'BDT';
      const invoice =
        currentMode === 'unknown_tran_id'
          ? 'PKP-UNKNOWN-00000001'
          : session.merchantInvoiceNumber;

      return sendJson(res, 200, {
        statusCode: '0000',
        statusMessage: 'Successful',
        paymentID: session.paymentID,
        trxID: session.trxID,
        transactionStatus: session.transactionStatus,
        amount,
        currency,
        merchantInvoiceNumber: invoice,
        paymentExecuteTime: '2026-12-08T19:30:00+06:00',
        customerMsisdn: '01770618575',
      });
    }

    return sendJson(res, 404, { error: 'NOT_FOUND' });
  } catch (err) {
    return sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'INTERNAL_ERROR',
    });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.info(`[mock-gateway] listening on ${BASE_URL}`);
});
