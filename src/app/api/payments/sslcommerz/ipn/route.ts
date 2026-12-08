import { NextResponse } from 'next/server';
import { parseGatewayFormOrJsonBody } from '@/lib/payments/http';
import { processSslcommerzNotification } from '@/lib/payments/process';

export async function POST(request: Request) {
  const parsed = await parseGatewayFormOrJsonBody(request);
  if (!parsed.ok) {
    return NextResponse.json(
      { received: false, outcome: 'INVALID_BODY' },
      { status: parsed.status, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const result = await processSslcommerzNotification(parsed.data, {
    source: 'ipn',
  });

  return NextResponse.json(
    {
      received: result.httpStatus < 500,
      outcome: result.outcome,
    },
    {
      status: result.httpStatus,
      headers: { 'Cache-Control': 'no-store' },
    }
  );
}
