'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import {
  calculateAnnualPrice,
  isSubscriberRole,
  PAID_PLAN_CODE_BY_ROLE,
} from '@/features/subscriptions/helpers';
import {
  searchAdminUserSubscriptions,
  type AdminUserSubscriptionRow,
} from '@/features/subscriptions/queries';
import {
  adminGrantSubscriptionSchema,
  adminRevokeSubscriptionSchema,
  adminSearchSubscriptionsSchema,
  adminSetCommissionRateSchema,
  initiateCheckoutSchema,
} from '@/features/subscriptions/schemas';
import type { UserRole } from '@/lib/supabase/database.types';
import { createServerSupabase } from '@/lib/supabase/server';
import {
  actionError,
  actionSuccess,
  type ActionResult,
} from '@/lib/utils/action-result';
import { enforceUserRateLimit } from '@/lib/utils/rate-limit';

const RATE_LIMIT_WINDOW_SEC = 3600;
const SUBSCRIBER_ACTION_LIMIT_MAX = 20;
const ADMIN_ACTION_LIMIT_MAX = 60;

async function getAuthenticatedActiveCaller(): Promise<
  | {
      ok: true;
      userId: string;
      role: UserRole;
      supabase: Awaited<ReturnType<typeof createServerSupabase>>;
    }
  | { ok: false; code: 'UNAUTHENTICATED' | 'FORBIDDEN' }
> {
  const supabase = await createServerSupabase();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return { ok: false, code: 'UNAUTHENTICATED' };
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role, is_active, deleted_at')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || !profile.is_active || profile.deleted_at !== null) {
    return { ok: false, code: 'FORBIDDEN' };
  }

  return {
    ok: true,
    userId: profile.id,
    role: profile.role,
    supabase,
  };
}

function mapSubscriptionRpcError<T>(
  errorMessage: string,
  tErr: Awaited<ReturnType<typeof getTranslations<'subscription.errors'>>>
): ActionResult<T> {
  if (errorMessage.includes('SUBSCRIPTION_REQUIRED')) {
    return actionError('SUBSCRIPTION_REQUIRED', tErr('subscriptionRequired'));
  }
  if (errorMessage.includes('VENDOR_NOT_ACCEPTING_RFQS')) {
    return actionError(
      'VENDOR_NOT_ACCEPTING_RFQS',
      tErr('vendorNotAcceptingRfqs')
    );
  }
  if (errorMessage.includes('QUOTA_EXCEEDED')) {
    return actionError('QUOTA_EXCEEDED', tErr('quotaExceeded'));
  }
  if (errorMessage.includes('SERVICE_LIMIT_REACHED')) {
    return actionError('SERVICE_LIMIT_REACHED', tErr('serviceLimitReached'));
  }
  if (errorMessage.includes('INVITE_LIMIT_REACHED')) {
    return actionError('INVITE_LIMIT_REACHED', tErr('inviteLimitReached'));
  }
  if (errorMessage.includes('UNAUTHENTICATED')) {
    return actionError('UNAUTHENTICATED', tErr('unauthenticated'));
  }
  if (errorMessage.includes('NOT_FOUND')) {
    return actionError('NOT_FOUND', tErr('notFound'));
  }
  if (errorMessage.includes('FORBIDDEN')) {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }
  if (errorMessage.includes('INVALID_STATE_TRANSITION')) {
    return actionError(
      'INVALID_STATE_TRANSITION',
      tErr('invalidStateTransition')
    );
  }
  if (errorMessage.includes('VALIDATION_ERROR')) {
    if (errorMessage.toLowerCase().includes('commission rate')) {
      return actionError('VALIDATION_ERROR', tErr('commissionRateBounds'));
    }
    if (errorMessage.toLowerCase().includes('match user role')) {
      return actionError('VALIDATION_ERROR', tErr('planRoleMismatch'));
    }
    if (errorMessage.toLowerCase().includes('reason')) {
      return actionError('VALIDATION_ERROR', tErr('reasonRequired'));
    }
    if (errorMessage.toLowerCase().includes('days')) {
      return actionError('VALIDATION_ERROR', tErr('daysRange'));
    }
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }
  return actionError('INTERNAL_ERROR', tErr('genericError'));
}

function revalidateSubscriptionPaths(): void {
  revalidatePath('/settings/subscription');
  revalidatePath('/pricing');
  revalidatePath('/admin/subscriptions');
  revalidatePath('/host/dashboard');
  revalidatePath('/company/dashboard');
  revalidatePath('/company/jobs');
  revalidatePath('/vendor/dashboard');
  revalidatePath('/vendor/services');
  revalidatePath('/vendor/rfqs');
  revalidatePath('/vendors');
}

export async function scheduleCancelAtPeriodEndAction(): Promise<
  ActionResult<{ cancelAtPeriodEnd: true; currentPeriodEnd: string | null }>
> {
  const tErr = await getTranslations('subscription.errors');
  const caller = await getAuthenticatedActiveCaller();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  if (!isSubscriberRole(caller.role)) {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }

  const allowed = await enforceUserRateLimit({
    scope: 'sub_cancel',
    userId: caller.userId,
    maxRequests: SUBSCRIBER_ACTION_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { data, error } = await caller.supabase.rpc(
      'schedule_cancel_at_period_end'
    );
    if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
      return mapSubscriptionRpcError(error?.message ?? '', tErr);
    }

    const payload = data as Record<string, unknown>;
    revalidateSubscriptionPaths();
    return actionSuccess({
      cancelAtPeriodEnd: true,
      currentPeriodEnd:
        typeof payload.currentPeriodEnd === 'string'
          ? payload.currentPeriodEnd
          : null,
    });
  } catch (err) {
    console.error('[subscriptions:scheduleCancelAtPeriodEnd] failed', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('genericError'));
  }
}

export async function resumeSubscriptionAction(): Promise<
  ActionResult<{ cancelAtPeriodEnd: false; currentPeriodEnd: string | null }>
> {
  const tErr = await getTranslations('subscription.errors');
  const caller = await getAuthenticatedActiveCaller();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  if (!isSubscriberRole(caller.role)) {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }

  const allowed = await enforceUserRateLimit({
    scope: 'sub_resume',
    userId: caller.userId,
    maxRequests: SUBSCRIBER_ACTION_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { data, error } = await caller.supabase.rpc('resume_subscription');
    if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
      return mapSubscriptionRpcError(error?.message ?? '', tErr);
    }

    const payload = data as Record<string, unknown>;
    revalidateSubscriptionPaths();
    return actionSuccess({
      cancelAtPeriodEnd: false,
      currentPeriodEnd:
        typeof payload.currentPeriodEnd === 'string'
          ? payload.currentPeriodEnd
          : null,
    });
  } catch (err) {
    console.error('[subscriptions:resumeSubscription] failed', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('genericError'));
  }
}

/**
 * Session preparation only (D6): validates role, plan, billing cycle, and
 * authoritative BDT amount, then returns an unavailable notice until S11 wires
 * SSLCommerz / bKash.
 */
export async function initiateSubscriptionCheckoutAction(
  rawInput: unknown
): Promise<ActionResult<{ expectedAmountBdt: number }>> {
  const tErr = await getTranslations('subscription.errors');
  const caller = await getAuthenticatedActiveCaller();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  if (!isSubscriberRole(caller.role)) {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }

  const parsed = initiateCheckoutSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  if (PAID_PLAN_CODE_BY_ROLE[caller.role] !== parsed.data.planCode) {
    return actionError('VALIDATION_ERROR', tErr('planRoleMismatch'));
  }

  const allowed = await enforceUserRateLimit({
    scope: 'sub_checkout',
    userId: caller.userId,
    maxRequests: SUBSCRIBER_ACTION_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  const { data: plan } = await caller.supabase
    .from('subscription_plans')
    .select('code, target_role, price_monthly_bdt, price_annual_bdt, is_active')
    .eq('code', parsed.data.planCode)
    .eq('is_active', true)
    .maybeSingle();

  if (!plan || plan.target_role !== caller.role) {
    return actionError('NOT_FOUND', tErr('notFound'));
  }

  const monthly = Number(plan.price_monthly_bdt);
  const annual = Number(plan.price_annual_bdt);
  const expectedAnnual = calculateAnnualPrice(monthly);
  if (annual !== expectedAnnual) {
    return actionError('INTERNAL_ERROR', tErr('genericError'));
  }

  return actionError(
    'PAYMENT_ERROR',
    tErr('paymentUnavailable'),
    undefined,
    'PAYMENTS_OPEN_SOON'
  );
}

export async function grantSubscriptionAction(
  rawInput: unknown
): Promise<ActionResult<{ subscriptionId: string }>> {
  const tErr = await getTranslations('subscription.errors');
  const caller = await getAuthenticatedActiveCaller();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  if (caller.role !== 'admin') {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }

  const parsed = adminGrantSubscriptionSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  const allowed = await enforceUserRateLimit({
    scope: 'admin_sub_grant',
    userId: caller.userId,
    maxRequests: ADMIN_ACTION_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { data, error } = await caller.supabase.rpc(
      'admin_grant_subscription',
      {
        p_user_id: parsed.data.userId,
        p_plan_code: parsed.data.planCode,
        p_days: parsed.data.days,
        p_status: parsed.data.status,
        p_reason: parsed.data.reason,
      }
    );

    if (error || !data) {
      return mapSubscriptionRpcError(error?.message ?? '', tErr);
    }

    revalidateSubscriptionPaths();
    return actionSuccess({ subscriptionId: data });
  } catch (err) {
    console.error('[subscriptions:grantSubscription] failed', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('genericError'));
  }
}

export async function revokeSubscriptionAction(
  rawInput: unknown
): Promise<ActionResult<{ subscriptionId: string }>> {
  const tErr = await getTranslations('subscription.errors');
  const caller = await getAuthenticatedActiveCaller();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  if (caller.role !== 'admin') {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }

  const parsed = adminRevokeSubscriptionSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  const allowed = await enforceUserRateLimit({
    scope: 'admin_sub_revoke',
    userId: caller.userId,
    maxRequests: ADMIN_ACTION_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { data, error } = await caller.supabase.rpc(
      'admin_revoke_subscription',
      {
        p_user_id: parsed.data.userId,
        p_reason: parsed.data.reason,
      }
    );

    if (error || !data) {
      return mapSubscriptionRpcError(error?.message ?? '', tErr);
    }

    revalidateSubscriptionPaths();
    return actionSuccess({ subscriptionId: data });
  } catch (err) {
    console.error('[subscriptions:revokeSubscription] failed', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('genericError'));
  }
}

export async function setCommissionRateAction(
  rawInput: unknown
): Promise<ActionResult<{ party: 'company' | 'vendor'; pct: number }>> {
  const tErr = await getTranslations('subscription.errors');
  const caller = await getAuthenticatedActiveCaller();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  if (caller.role !== 'admin') {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }

  const parsed = adminSetCommissionRateSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('commissionRateBounds'));
  }

  const allowed = await enforceUserRateLimit({
    scope: 'admin_commission',
    userId: caller.userId,
    maxRequests: ADMIN_ACTION_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { data, error } = await caller.supabase.rpc(
      'admin_set_commission_rate',
      {
        p_party: parsed.data.party,
        p_pct: parsed.data.pct,
      }
    );

    if (error || data === null || data === undefined) {
      return mapSubscriptionRpcError(error?.message ?? '', tErr);
    }

    revalidateSubscriptionPaths();
    return actionSuccess({
      party: parsed.data.party,
      pct: Number(data),
    });
  } catch (err) {
    console.error('[subscriptions:setCommissionRate] failed', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('genericError'));
  }
}

export async function searchAdminSubscriptionsAction(
  rawInput: unknown
): Promise<ActionResult<{ rows: AdminUserSubscriptionRow[] }>> {
  const tErr = await getTranslations('subscription.errors');
  const caller = await getAuthenticatedActiveCaller();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  if (caller.role !== 'admin') {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }

  const parsed = adminSearchSubscriptionsSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  const rows = await searchAdminUserSubscriptions(parsed.data.query, 25);
  return actionSuccess({ rows });
}
