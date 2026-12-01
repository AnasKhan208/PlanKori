'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import type { z } from 'zod';
import { getPublicEnv } from '@/env';
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  updateLocaleSchema,
} from '@/features/auth/schemas';
import { createServerSupabase } from '@/lib/supabase/server';
import {
  actionError,
  actionSuccess,
  type ActionResult,
} from '@/lib/utils/action-result';
import {
  DEFAULT_LOCALE,
  getDashboardPathForRole,
  isAuthEntryPath,
  isSupportedLocale,
  LOCALE_COOKIE_NAME,
  sanitizeRedirectPath,
  type AppLocale,
} from '@/lib/utils/auth-routing';
import { enforceRateLimit } from '@/lib/utils/rate-limit';

function extractFieldErrors(
  issues: z.core.$ZodIssue[]
): Record<string, string[]> {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of issues) {
    const key = issue.path.map(String).join('.') || 'form';
    const existing = fieldErrors[key];
    if (existing) {
      existing.push(issue.message);
    } else {
      fieldErrors[key] = [issue.message];
    }
  }
  return fieldErrors;
}

function isEmailNotConfirmedError(error: {
  code?: string;
  message?: string;
}): boolean {
  return (
    error.code === 'email_not_confirmed' ||
    Boolean(error.message && /email not confirmed/i.test(error.message))
  );
}

export async function registerUser(
  rawInput: unknown
): Promise<ActionResult<{ requiresEmailConfirm: boolean }>> {
  const t = await getTranslations('auth.errors');
  const parsed = registerSchema.safeParse(rawInput);

  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      t('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const allowed = await enforceRateLimit({
    scope: 'auth:register',
    maxRequests: 10,
    windowSeconds: 900,
    email: parsed.data.email,
  });

  if (!allowed) {
    return actionError('RATE_LIMITED', t('rateLimited'));
  }

  try {
    const cookieStore = await cookies();
    const cookieLocale = cookieStore.get(LOCALE_COOKIE_NAME)?.value;
    const preferredLocale: AppLocale = isSupportedLocale(cookieLocale)
      ? cookieLocale
      : DEFAULT_LOCALE;

    const metadata: Record<string, string> = {
      role: parsed.data.role,
      full_name: parsed.data.fullName,
      preferred_locale: preferredLocale,
    };

    if (
      (parsed.data.role === 'company' || parsed.data.role === 'vendor') &&
      parsed.data.businessName
    ) {
      metadata.business_name = parsed.data.businessName;
    }

    const env = getPublicEnv();
    const supabase = await createServerSupabase();
    const { data, error } = await supabase.auth.signUp({
      email: parsed.data.email,
      password: parsed.data.password,
      options: {
        data: metadata,
        emailRedirectTo: `${env.NEXT_PUBLIC_APP_URL}/api/auth/callback`,
      },
    });

    if (error) {
      if (error.status === 429) {
        return actionError('RATE_LIMITED', t('rateLimited'));
      }
      return actionError('VALIDATION_ERROR', t('registrationFailed'));
    }

    const requiresEmailConfirm = !data.session;

    // When "Confirm email" is OFF in Supabase, signUp returns an active session.
    // Clear the auto-session so the user sees "Account created, go to login" cleanly (Decision D2).
    if (data.session) {
      await supabase.auth.signOut();
    }

    return actionSuccess({ requiresEmailConfirm });
  } catch (err) {
    console.error('[auth:registerUser] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', t('internalError'));
  }
}

export async function loginUser(
  rawInput: unknown
): Promise<ActionResult<{ redirectTo: string }>> {
  const t = await getTranslations('auth.errors');
  const parsed = loginSchema.safeParse(rawInput);

  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      t('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const allowed = await enforceRateLimit({
    scope: 'auth:login',
    maxRequests: 10,
    windowSeconds: 900,
    email: parsed.data.email,
  });

  if (!allowed) {
    return actionError('RATE_LIMITED', t('rateLimited'));
  }

  try {
    const supabase = await createServerSupabase();
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: parsed.data.email,
      password: parsed.data.password,
    });

    if (signInError) {
      if (isEmailNotConfirmedError(signInError)) {
        return actionError('VERIFICATION_REQUIRED', t('emailNotConfirmed'));
      }
      if (signInError.status === 429) {
        return actionError('RATE_LIMITED', t('rateLimited'));
      }
      return actionError('VALIDATION_ERROR', t('invalidCredentials'));
    }

    // Authoritative server identity check + profiles.role lookup (Decision D5)
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      await supabase.auth.signOut();
      return actionError('VALIDATION_ERROR', t('invalidCredentials'));
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role, is_active, deleted_at, preferred_locale')
      .eq('id', user.id)
      .single();

    if (profileError || !profile) {
      await supabase.auth.signOut();
      return actionError('INTERNAL_ERROR', t('internalError'));
    }

    if (!profile.is_active || profile.deleted_at !== null) {
      await supabase.auth.signOut();
      return actionError('FORBIDDEN', t('accountInactive'));
    }

    if (isSupportedLocale(profile.preferred_locale)) {
      const cookieStore = await cookies();
      cookieStore.set(LOCALE_COOKIE_NAME, profile.preferred_locale, {
        path: '/',
        maxAge: 60 * 60 * 24 * 365,
        sameSite: 'lax',
      });
    }

    const roleDashboard = getDashboardPathForRole(profile.role);
    const safeNext = sanitizeRedirectPath(parsed.data.next, '');
    const redirectTo =
      safeNext && safeNext !== '/' && !isAuthEntryPath(safeNext)
        ? safeNext
        : roleDashboard;

    revalidatePath('/', 'layout');
    return actionSuccess({ redirectTo });
  } catch (err) {
    console.error('[auth:loginUser] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', t('internalError'));
  }
}

export async function logoutUser(): Promise<ActionResult<void>> {
  const t = await getTranslations('auth.errors');
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return actionError('UNAUTHENTICATED', t('unauthenticated'));
  }

  await supabase.auth.signOut();
  revalidatePath('/', 'layout');
  redirect('/login');
}

export async function requestPasswordReset(
  rawInput: unknown
): Promise<ActionResult<{ sent: true }>> {
  const t = await getTranslations('auth.errors');
  const parsed = forgotPasswordSchema.safeParse(rawInput);

  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      t('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const allowed = await enforceRateLimit({
    scope: 'auth:forgot-password',
    maxRequests: 5,
    windowSeconds: 900,
    email: parsed.data.email,
  });

  if (!allowed) {
    return actionError('RATE_LIMITED', t('rateLimited'));
  }

  try {
    const env = getPublicEnv();
    const supabase = await createServerSupabase();
    await supabase.auth.resetPasswordForEmail(parsed.data.email, {
      redirectTo: `${env.NEXT_PUBLIC_APP_URL}/api/auth/callback?next=/reset-password`,
    });

    // Always return { sent: true } regardless of whether the email exists
    return actionSuccess({ sent: true });
  } catch (err) {
    console.error('[auth:requestPasswordReset] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionSuccess({ sent: true });
  }
}

export async function resendVerificationEmail(
  rawInput: unknown
): Promise<ActionResult<{ sent: true }>> {
  const t = await getTranslations('auth.errors');
  const parsed = resendVerificationSchema.safeParse(rawInput);

  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      t('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const allowed = await enforceRateLimit({
    scope: 'auth:resend-verification',
    maxRequests: 5,
    windowSeconds: 900,
    email: parsed.data.email,
  });

  if (!allowed) {
    return actionError('RATE_LIMITED', t('rateLimited'));
  }

  try {
    const env = getPublicEnv();
    const supabase = await createServerSupabase();
    await supabase.auth.resend({
      type: 'signup',
      email: parsed.data.email,
      options: {
        emailRedirectTo: `${env.NEXT_PUBLIC_APP_URL}/api/auth/callback`,
      },
    });

    // Never reveal whether an email exists (Decision D2)
    return actionSuccess({ sent: true });
  } catch (err) {
    console.error('[auth:resendVerificationEmail] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionSuccess({ sent: true });
  }
}

export async function resetPassword(
  rawInput: unknown
): Promise<ActionResult<{ redirectTo: string }>> {
  const t = await getTranslations('auth.errors');
  const parsed = resetPasswordSchema.safeParse(rawInput);

  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      t('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  try {
    const supabase = await createServerSupabase();
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return actionError('UNAUTHENTICATED', t('resetSessionExpired'));
    }

    const allowed = await enforceRateLimit({
      scope: 'auth:reset-password',
      maxRequests: 5,
      windowSeconds: 900,
      email: user.email,
    });

    if (!allowed) {
      return actionError('RATE_LIMITED', t('rateLimited'));
    }

    const { error: updateError } = await supabase.auth.updateUser({
      password: parsed.data.password,
    });

    if (updateError) {
      return actionError('VALIDATION_ERROR', t('passwordResetFailed'));
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();

    const redirectTo = profile
      ? getDashboardPathForRole(profile.role)
      : '/login';

    revalidatePath('/', 'layout');
    return actionSuccess({ redirectTo });
  } catch (err) {
    console.error('[auth:resetPassword] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', t('internalError'));
  }
}

export async function updateLocalePreference(
  rawInput: unknown
): Promise<ActionResult<{ locale: AppLocale }>> {
  const t = await getTranslations('auth.errors');
  const parsed = updateLocaleSchema.safeParse(rawInput);

  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      t('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  try {
    const supabase = await createServerSupabase();
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return actionError('UNAUTHENTICATED', t('unauthenticated'));
    }

    const { error: updateError } = await supabase
      .from('profiles')
      .update({ preferred_locale: parsed.data.locale })
      .eq('id', user.id);

    if (updateError) {
      return actionError('INTERNAL_ERROR', t('internalError'));
    }

    const cookieStore = await cookies();
    cookieStore.set(LOCALE_COOKIE_NAME, parsed.data.locale, {
      path: '/',
      maxAge: 60 * 60 * 24 * 365,
      sameSite: 'lax',
    });

    revalidatePath('/', 'layout');
    return actionSuccess({ locale: parsed.data.locale });
  } catch (err) {
    console.error('[auth:updateLocalePreference] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', t('internalError'));
  }
}
