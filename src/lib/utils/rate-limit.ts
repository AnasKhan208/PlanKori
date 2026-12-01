import 'server-only';
import { createHash } from 'node:crypto';
import { headers } from 'next/headers';
import { createAdminClient } from '@/lib/supabase/admin';

function hashIdentifier(value: string): string {
  return createHash('sha256')
    .update(value.trim().toLowerCase())
    .digest('hex')
    .slice(0, 24);
}

export async function getCallerIp(): Promise<string> {
  const reqHeaders = await headers();
  const forwardedFor = reqHeaders.get('x-forwarded-for');
  if (forwardedFor) {
    const firstIp = forwardedFor.split(',')[0]?.trim();
    if (firstIp) {
      return firstIp;
    }
  }
  const realIp = reqHeaders.get('x-real-ip')?.trim();
  if (realIp) {
    return realIp;
  }
  return 'unknown-ip';
}

export interface RateLimitCheckOptions {
  scope: string;
  maxRequests: number;
  windowSeconds: number;
  email?: string;
}

export interface UserRateLimitCheckOptions {
  scope: string;
  userId: string;
  maxRequests: number;
  windowSeconds: number;
}

/**
 * Enforces server-side fixed-window rate limiting via `public.check_rate_limit`,
 * which is executable ONLY by `service_role` (Decision D4 / ADR-020).
 * Checks caller IP from request headers and, when provided, normalized email.
 */
export async function enforceRateLimit({
  scope,
  maxRequests,
  windowSeconds,
  email,
}: RateLimitCheckOptions): Promise<boolean> {
  const admin = createAdminClient();
  const ip = await getCallerIp();
  const ipKey = `${scope}:ip:${hashIdentifier(ip)}`;

  const { data: ipAllowed, error: ipError } = await admin.rpc(
    'check_rate_limit',
    {
      p_key: ipKey,
      p_max_requests: maxRequests,
      p_window_seconds: windowSeconds,
    }
  );

  if (ipError || ipAllowed === false) {
    return false;
  }

  if (email) {
    const emailKey = `${scope}:email:${hashIdentifier(email)}`;
    const { data: emailAllowed, error: emailError } = await admin.rpc(
      'check_rate_limit',
      {
        p_key: emailKey,
        p_max_requests: maxRequests,
        p_window_seconds: windowSeconds,
      }
    );

    if (emailError || emailAllowed === false) {
      return false;
    }
  }

  return true;
}

/**
 * Enforces authenticated user-scoped rate limiting (`<scope>:<user_id>`, e.g. `upload:<user_id>` 20/hr)
 * per docs/09-RLS-AND-SECURITY.md §4.
 */
export async function enforceUserRateLimit({
  scope,
  userId,
  maxRequests,
  windowSeconds,
}: UserRateLimitCheckOptions): Promise<boolean> {
  const admin = createAdminClient();
  const key = `${scope}:${userId.trim().toLowerCase()}`;

  const { data: allowed, error } = await admin.rpc('check_rate_limit', {
    p_key: key,
    p_max_requests: maxRequests,
    p_window_seconds: windowSeconds,
  });

  if (error || allowed === false) {
    return false;
  }

  return true;
}
