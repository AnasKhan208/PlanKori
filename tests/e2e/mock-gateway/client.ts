import type { MockGatewayMode } from './server';

const MOCK_GATEWAY_URL =
  process.env.GATEWAY_MOCK_BASE_URL?.trim() || 'http://127.0.0.1:4100';

export async function setMockGatewayMode(mode: MockGatewayMode): Promise<void> {
  const res = await fetch(`${MOCK_GATEWAY_URL}/__control/mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode }),
  });
  if (!res.ok) {
    throw new Error(`Failed to set mock gateway mode (${res.status})`);
  }
}

export async function resetMockGateway(): Promise<void> {
  const res = await fetch(`${MOCK_GATEWAY_URL}/__control/reset`, {
    method: 'POST',
  });
  if (!res.ok) {
    throw new Error(`Failed to reset mock gateway (${res.status})`);
  }
}

export async function triggerMockSslcommerzIpn(
  tranId: string,
  mode?: MockGatewayMode
): Promise<{ ipnStatus: number }> {
  const res = await fetch(`${MOCK_GATEWAY_URL}/__control/trigger-ipn`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tranId, ...(mode ? { mode } : {}) }),
  });
  if (!res.ok) {
    throw new Error(`Failed to trigger mock IPN (${res.status})`);
  }
  return (await res.json()) as { ipnStatus: number };
}

export function getMockGatewayBaseUrl(): string {
  return MOCK_GATEWAY_URL;
}
