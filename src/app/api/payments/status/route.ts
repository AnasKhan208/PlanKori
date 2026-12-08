import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { enforceUserRateLimit } from '@/lib/utils/rate-limit';

export async function GET(request: Request) {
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
    scope: 'pay-status',
    userId: user.id,
    maxRequests: 30,
    windowSeconds: 60,
  });
  if (!allowed) {
    return NextResponse.json(
      { error: 'RATE_LIMITED' },
      { status: 429, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const url = new URL(request.url);
  const ref = url.searchParams.get('ref')?.trim() ?? '';
  if (ref.length < 5 || ref.length > 30) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const { data: payment, error } = await supabase
    .from('payments')
    .select('status, purpose')
    .eq('payment_reference', ref)
    .eq('payer_id', user.id)
    .maybeSingle();

  if (error || !payment) {
    return NextResponse.json(
      { error: 'NOT_FOUND' },
      { status: 404, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  return NextResponse.json(
    {
      status: payment.status,
      purpose: payment.purpose,
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}
