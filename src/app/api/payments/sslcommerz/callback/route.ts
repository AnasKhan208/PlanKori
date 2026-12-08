import { NextResponse } from 'next/server';
import {
  buildPaymentResultRedirectUrl,
  parseGatewayFormOrJsonBody,
} from '@/lib/payments/http';
import { processSslcommerzNotification } from '@/lib/payments/process';

export async function POST(request: Request) {
  const url = new URL(request.url);
  const hint = url.searchParams.get('hint') ?? undefined;

  const parsed = await parseGatewayFormOrJsonBody(request);
  if (!parsed.ok) {
    return NextResponse.redirect(buildPaymentResultRedirectUrl(null), 303);
  }

  const result = await processSslcommerzNotification(parsed.data, {
    source: 'callback',
    hint,
  });

  return NextResponse.redirect(
    buildPaymentResultRedirectUrl(result.paymentReference),
    303
  );
}
