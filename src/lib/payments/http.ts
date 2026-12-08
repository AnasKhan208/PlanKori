import 'server-only';
import { getPublicEnv } from '@/env';

const MAX_PAYMENT_BODY_BYTES = 64 * 1024;

/**
 * Reads a bounded text request body safely up to `maxBytes`.
 */
export async function readBoundedBodyText(
  request: Request,
  maxBytes: number = MAX_PAYMENT_BODY_BYTES
): Promise<{ ok: true; text: string } | { ok: false; status: number }> {
  const contentLength = request.headers.get('content-length');
  if (contentLength) {
    const parsedLen = Number.parseInt(contentLength, 10);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      return { ok: false, status: 413 };
    }
  }

  const buf = await request.arrayBuffer();
  if (buf.byteLength > maxBytes) {
    return { ok: false, status: 413 };
  }
  return { ok: true, text: new TextDecoder('utf-8').decode(buf) };
}

/**
 * Parses URL-encoded or JSON gateway webhook/callback bodies into a flat string map.
 */
export async function parseGatewayFormOrJsonBody(
  request: Request,
  maxBytes: number = MAX_PAYMENT_BODY_BYTES
): Promise<
  | { ok: true; data: Record<string, string | undefined> }
  | { ok: false; status: number }
> {
  const raw = await readBoundedBodyText(request, maxBytes);
  if (!raw.ok) {
    return raw;
  }

  const contentType = (request.headers.get('content-type') ?? '').toLowerCase();
  const data: Record<string, string | undefined> = {};

  if (contentType.includes('application/json')) {
    try {
      const parsed = JSON.parse(raw.text) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, status: 400 };
      }
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          data[k] = String(v);
        }
      }
      return { ok: true, data };
    } catch {
      return { ok: false, status: 400 };
    }
  }

  const params = new URLSearchParams(raw.text);
  for (const [k, v] of params.entries()) {
    data[k] = v;
  }
  return { ok: true, data };
}

export function buildPaymentResultRedirectUrl(
  paymentReference: string | null
): string {
  const { NEXT_PUBLIC_APP_URL } = getPublicEnv();
  const base = NEXT_PUBLIC_APP_URL.replace(/\/+$/, '');
  if (!paymentReference) {
    return `${base}/payments/result`;
  }
  return `${base}/payments/result?ref=${encodeURIComponent(paymentReference)}`;
}
