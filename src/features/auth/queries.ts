import 'server-only';
import { redirect } from 'next/navigation';
import { getActiveSubscriptionWithUsage } from '@/features/subscriptions/queries';
import { createServerSupabase } from '@/lib/supabase/server';
import type { SubscriptionStatus, UserRole } from '@/lib/supabase/database.types';
import { getDashboardPathForRole } from '@/lib/utils/auth-routing';

export interface AuthenticatedSessionData {
  userId: string;
  fullName: string;
  email: string;
  avatarUrl: string | null;
  role: UserRole;
  preferredLocale: 'en' | 'bn';
  plan: {
    code: string;
    tier: 'free' | 'basic' | 'premium';
    nameEn: string;
    nameBn: string;
    maxPortfolioImages: number;
    canTransact: boolean;
    isPaid: boolean;
    isInGrace: boolean;
    expiringSoon: boolean;
    daysRemaining: number;
    graceDaysRemaining: number;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
    subscriptionStatus: SubscriptionStatus | null;
  } | null;
}

export async function getOptionalSessionProfile(): Promise<AuthenticatedSessionData | null> {
  const supabase = await createServerSupabase();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return null;
  }

  // Authoritative server role & profile lookup through RLS (Decision D5 / ADR-021)
  const { data: profile } = await supabase
    .from('profiles')
    .select(
      'id, role, full_name, email, avatar_url, preferred_locale, is_active, deleted_at'
    )
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || !profile.is_active || profile.deleted_at !== null) {
    return null;
  }

  // Read effective plan strictly via cron-independent get_my_subscription_summary() RPC (D3)
  const summary =
    profile.role === 'admin' ? null : await getActiveSubscriptionWithUsage();

  return {
    userId: profile.id,
    fullName: profile.full_name,
    email: profile.email,
    avatarUrl: profile.avatar_url,
    role: profile.role,
    preferredLocale: profile.preferred_locale === 'bn' ? 'bn' : 'en',
    plan:
      summary && summary.effectiveTier !== 'admin'
        ? {
            code: summary.effectivePlanCode,
            tier: summary.effectiveTier,
            nameEn: summary.effectivePlanNameEn,
            nameBn: summary.effectivePlanNameBn,
            maxPortfolioImages: summary.limits.maxPortfolioImages,
            canTransact: summary.canTransact,
            isPaid: summary.isPaid,
            isInGrace: summary.isInGrace,
            expiringSoon: summary.expiringSoon,
            daysRemaining: summary.daysRemaining,
            graceDaysRemaining: summary.graceDaysRemaining,
            currentPeriodEnd: summary.currentPeriodEnd,
            cancelAtPeriodEnd: summary.cancelAtPeriodEnd,
            subscriptionStatus: summary.subscriptionStatus,
          }
        : null,
  };
}

export async function requireAuthenticatedProfile(): Promise<AuthenticatedSessionData> {
  const session = await getOptionalSessionProfile();
  if (!session) {
    redirect('/login');
  }
  return session;
}

/**
 * Enforces authoritative server-side role guard on role layouts (Decision D5 / FR-AUTH-005).
 * Redirects cross-role visitors directly to their own dashboard.
 */
export async function requireRoleProfile(
  expectedRole: UserRole
): Promise<AuthenticatedSessionData> {
  const session = await requireAuthenticatedProfile();
  if (session.role !== expectedRole) {
    redirect(getDashboardPathForRole(session.role));
  }
  return session;
}
