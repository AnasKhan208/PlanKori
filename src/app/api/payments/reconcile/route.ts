import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createServerSupabase } from '@/lib/supabase/server';
import { enforceUserRateLimit } from '@/lib/utils/rate-limit';
import { readBoundedBodyText } from '@/lib/payments/http';
import {
  getPaymentForGateway,
  reconcilePaymentWithGateway,
} from '@/lib/payments/process';

const reconcileBodySchema = z.object({
  paymentReference: z.string().trim().min(5).max(30),
});

export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      { error: 'UNAUTHENTICATED' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const allowed = await enforceUserRateLimit({
    scope: 'pay-reconcile',
    userId: user.id,
    maxRequests: 6,
    windowSeconds: 60,
  });
  if (!allowed) {
    return NextResponse.json(
      { error: 'RATE_LIMITED' },
      { status: 429, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const rawBody = await readBoundedBodyText(request, 4096);
  if (!rawBody.ok) {
    return NextResponse.json(
      { error: 'INVALID_BODY' },
      { status: rawBody.status, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody.text);
  } catch {
    return NextResponse.json(
      { error: 'INVALID_JSON' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const parsed = reconcileBodySchema.safeParse(parsedJson);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const { data: ownedRow, error: ownedErr } = await supabase
    .from('payments')
    .select('payment_reference, status, purpose')
    .eq('payment_reference', parsed.data.paymentReference)
    .eq('payer_id', user.id)
    .maybeSingle();

  if (ownedErr || !ownedRow) {
    return NextResponse.json(
      { error: 'NOT_FOUND' },
      { status: 404, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  if (ownedRow.status !== 'initiated' && ownedRow.status !== 'processing') {
    return NextResponse.json(
      {
        status: ownedRow.status,
        purpose: ownedRow.purpose,
        outcome: 'ALREADY_TERMINAL',
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const gatewayRow = await getPaymentForGateway({
    paymentReference: ownedRow.payment_reference,
  });
  if (!gatewayRow) {
    return NextResponse.json(
      { error: 'NOT_FOUND' },
      { status: 404, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const reconciled = await reconcilePaymentWithGateway(gatewayRow);

  const { data: refreshed } = await supabase
    .from('payments')
    .select('status, purpose')
    .eq('payment_reference', ownedRow.payment_reference)
    .eq('payer_id', user.id)
    .maybeSingle();

  return NextResponse.json(
    {
      status: refreshed?.status ?? ownedRow.status,
      purpose: refreshed?.purpose ?? ownedRow.purpose,
      outcome: reconciled.outcome,
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}
