import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { getPublicEnv } from '@/env';
import type { Database } from '@/lib/supabase/database.types';
import {
  getDashboardPathForRole,
  isAuthEntryPath,
  isProtectedPath,
  sanitizeRedirectPath,
} from '@/lib/utils/auth-routing';

function redirectWithCookies(
  targetUrl: URL,
  sourceResponse: NextResponse
): NextResponse {
  const redirectResponse = NextResponse.redirect(targetUrl);
  for (const cookie of sourceResponse.cookies.getAll()) {
    redirectResponse.cookies.set(cookie);
  }
  sourceResponse.headers.forEach((value, key) => {
    if (
      key.toLowerCase() === 'cache-control' ||
      key.toLowerCase() === 'pragma' ||
      key.toLowerCase() === 'expires'
    ) {
      redirectResponse.headers.set(key, value);
    }
  });
  return redirectResponse;
}

/**
 * Next.js 16 Proxy convention (replaces deprecated `middleware.ts` per Decision D8 / ADR-023).
 * Refreshes @supabase/ssr cookies via `auth.getUser()` and enforces coarse auth guards.
 */
export async function proxy(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  });

  const env = getPublicEnv();
  const supabase = createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });
          supabaseResponse = NextResponse.next({
            request,
          });
          cookiesToSet.forEach(({ name, value, options }) => {
            supabaseResponse.cookies.set(name, value, options);
          });
          Object.entries(headers).forEach(([key, value]) => {
            supabaseResponse.headers.set(key, value);
          });
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname, search } = request.nextUrl;

  if (!user && isProtectedPath(pathname)) {
    const safeNext = sanitizeRedirectPath(`${pathname}${search}`, '');
    const loginUrl = new URL('/login', request.url);
    if (safeNext) {
      loginUrl.searchParams.set('next', safeNext);
    }
    return redirectWithCookies(loginUrl, supabaseResponse);
  }

  if (user && isAuthEntryPath(pathname)) {
    // Always read role from public.profiles — never from user_metadata (Decision D5)
    const { data: profile } = await supabase
      .from('profiles')
      .select('role, is_active, deleted_at')
      .eq('id', user.id)
      .maybeSingle();

    if (profile && profile.is_active && profile.deleted_at === null) {
      const dashboardUrl = new URL(
        getDashboardPathForRole(profile.role),
        request.url
      );
      return redirectWithCookies(dashboardUrl, supabaseResponse);
    }
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    // Excludes `/api/*` (including `/api/payments/sslcommerz/*` and `/api/payments/bkash/*`)
    // so cross-site gateway POST redirects and IPNs never redirect or require a Supabase session cookie.
    '/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
