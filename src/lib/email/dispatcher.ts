import 'server-only';
import { after } from 'next/server';
import { getServerEnv } from '@/env';
import { createAdminClient } from '@/lib/supabase/admin';
import type { NotificationType } from '@/lib/supabase/database.types';
import { sendResendEmail } from '@/lib/email/resend';
import { renderNotificationEmail } from '@/lib/email/templates';

export interface ClaimedEmailRow {
  id: string;
  recipient_id: string;
  recipient_email: string;
  preferred_locale: string;
  type: NotificationType;
  title: string;
  body: string;
  params: Record<string, unknown> | null;
  action_url: string | null;
  email_attempts: number;
  created_at: string;
}

export interface EmailDispatcherDeps {
  claimPending: (
    limit: number,
    dailyCap: number
  ) => Promise<ClaimedEmailRow[]>;
  markEmailed: (id: string, ok: boolean, error?: string | null) => Promise<void>;
  sendViaResend: typeof sendResendEmail;
  env: {
    resEndApiKey?: string;
    fromEmail: string;
    appUrl: string;
    dailyCap: number;
    dryRun: boolean;
  };
}

export interface DispatchEmailsResult {
  processed: number;
  sent: number;
  failed: number;
  dryRun: boolean;
  reason?: 'missing_api_key';
}

function getDefaultDeps(): EmailDispatcherDeps {
  const serverEnv = getServerEnv();
  const admin = createAdminClient();

  return {
    async claimPending(limit: number, dailyCap: number) {
      const { data, error } = await admin.rpc(
        'claim_pending_email_notifications',
        {
          p_limit: limit,
          p_daily_cap: dailyCap,
        }
      );
      if (error || !data) {
        return [];
      }
      return data as unknown as ClaimedEmailRow[];
    },
    async markEmailed(id: string, ok: boolean, errorMsg?: string | null) {
      await admin.rpc('mark_notification_emailed', {
        p_id: id,
        p_ok: ok,
        p_error: errorMsg ?? null,
      });
    },
    sendViaResend: sendResendEmail,
    env: {
      resEndApiKey: serverEnv.RESEND_API_KEY,
      fromEmail:
        serverEnv.RESEND_FROM_EMAIL?.trim() || 'PlanKori <onboarding@resend.dev>',
      appUrl: serverEnv.NEXT_PUBLIC_APP_URL,
      dailyCap: serverEnv.EMAIL_DAILY_CAP,
      dryRun: serverEnv.EMAIL_DRY_RUN,
    },
  };
}

/**
 * Wrapper around transactional email delivery respecting dry-run and missing API key.
 */
export async function sendTransactionalEmail(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<{ ok: boolean; dryRun: boolean; error?: string }> {
  const serverEnv = getServerEnv();
  if (serverEnv.EMAIL_DRY_RUN) {
    return { ok: true, dryRun: true };
  }
  if (!serverEnv.RESEND_API_KEY?.trim()) {
    return { ok: false, dryRun: false, error: 'RESEND_API_KEY_MISSING' };
  }

  const res = await sendResendEmail({
    apiKey: serverEnv.RESEND_API_KEY.trim(),
    from:
      serverEnv.RESEND_FROM_EMAIL?.trim() || 'PlanKori <onboarding@resend.dev>',
    to: params.to,
    subject: params.subject,
    html: params.html,
    text: params.text,
  });

  return { ok: res.ok, dryRun: false, error: res.error };
}

/**
 * Claims up to 10 pending critical email notifications (respecting `EMAIL_DAILY_CAP`
 * per Asia/Dhaka day) and dispatches them via Resend or dry-run mode.
 * If `RESEND_API_KEY` is missing (and not dry-run), leaves rows pending without errors.
 */
export async function dispatchPendingEmails(
  options: { limit?: number } = {},
  depsOverride?: EmailDispatcherDeps
): Promise<DispatchEmailsResult> {
  const deps = depsOverride ?? getDefaultDeps();
  const limit = Math.min(10, Math.max(1, Math.floor(options.limit ?? 10)));

  if (!deps.env.dryRun && !deps.env.resEndApiKey?.trim()) {
    return {
      processed: 0,
      sent: 0,
      failed: 0,
      dryRun: false,
      reason: 'missing_api_key',
    };
  }

  const rows = await deps.claimPending(limit, deps.env.dailyCap);
  let sent = 0;
  let failed = 0;

  for (const row of rows) {
    if (deps.env.dryRun) {
      await deps.markEmailed(row.id, true, 'dry-run');
      sent += 1;
      continue;
    }

    const locale = row.preferred_locale === 'bn' ? 'bn' : 'en';
    const rendered = renderNotificationEmail({
      type: row.type,
      locale,
      params:
        row.params && typeof row.params === 'object' ? row.params : {},
      fallbackTitle: row.title,
      fallbackBody: row.body,
      appUrl: deps.env.appUrl,
      actionUrl: row.action_url,
    });

    const result = await deps.sendViaResend({
      apiKey: deps.env.resEndApiKey!.trim(),
      from: deps.env.fromEmail,
      to: row.recipient_email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    });

    if (result.ok) {
      await deps.markEmailed(row.id, true, null);
      sent += 1;
    } else {
      await deps.markEmailed(
        row.id,
        false,
        (result.error ?? 'Delivery failed').slice(0, 200)
      );
      failed += 1;
    }
  }

  return {
    processed: rows.length,
    sent,
    failed,
    dryRun: deps.env.dryRun,
  };
}

/**
 * Schedules non-blocking pending email dispatch after a Server Action response
 * completes using Next.js `after()`.
 */
export function scheduleEmailDispatch(limit = 10): void {
  try {
    after(async () => {
      try {
        await dispatchPendingEmails({ limit });
      } catch (err) {
        console.error('[email:dispatch] background dispatch failed', {
          name: err instanceof Error ? err.name : 'UnknownError',
        });
      }
    });
  } catch {
    // No-op if invoked outside a Next.js request context
  }
}
