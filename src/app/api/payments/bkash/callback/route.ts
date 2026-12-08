import { NextResponse } from 'next/server';
import { buildPaymentResultRedirectUrl } from '@/lib/payments/http';
import { processBkashCallback } from '@/lib/payments/process';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const paymentId = url.searchParams.get('paymentID') ?? '';
  const statusHint = url.searchParams.get('status') ?? undefined;

  const result = await processBkashCallback({
    paymentId,
    statusHint,
  });

  return NextResponse.redirect(
    buildPaymentResultRedirectUrl(result.paymentReference),
    303
  );
}
