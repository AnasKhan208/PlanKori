import { NextResponse, type NextRequest } from 'next/server';
import type { EmailOtpType } from '@supabase/supabase-js';
import { createServerSupabase } from '@/lib/supabase/server';
import {
  getDashboardPathForRole,
  sanitizeRedirectPath,
} from '@/lib/utils/auth-routing';

const ALLOWED_OTP_TYPES: ReadonlySet<string> = new Set([
  'signup',
  'recovery',
  'email',
  'invite',
  'magiclink',
]);

export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get('code');
  const tokenHash = searchParams.get('token_hash');
  const rawType = searchParams.get('type');
  const safeNext = sanitizeRedirectPath(searchParams.get('next'), '');

  const supabase = await createServerSupabase();
  let exchanged = false;

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    exchanged = !error;
  } else if (tokenHash && rawType && ALLOWED_OTP_TYPES.has(rawType)) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: rawType as EmailOtpType,
    });
    exchanged = !error;
  }

  if (!exchanged) {
    return NextResponse.redirect(
      new URL('/login?error=callback_failed', origin)
    );
  }

  if (safeNext) {
    return NextResponse.redirect(new URL(safeNext, origin));
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.redirect(new URL('/login', origin));
  }

  // Authoritative role lookup from public.profiles (Decision D5)
  const { data: profile } = await supabase
    .from('profiles')
    .select('role, is_active, deleted_at')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || !profile.is_active || profile.deleted_at !== null) {
    await supabase.auth.signOut();
    return NextResponse.redirect(
      new URL('/login?error=account_inactive', origin)
    );
  }

  return NextResponse.redirect(
    new URL(getDashboardPathForRole(profile.role), origin)
  );
}
