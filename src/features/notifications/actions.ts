'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { markNotificationsReadSchema } from '@/features/notifications/schemas';
import { createServerSupabase } from '@/lib/supabase/server';
import {
  actionError,
  actionSuccess,
  type ActionResult,
} from '@/lib/utils/action-result';
import { enforceUserRateLimit } from '@/lib/utils/rate-limit';

const MARK_READ_RATE_LIMIT_MAX = 120;
const HOUR_WINDOW_SEC = 3600;

export async function markNotificationsRead(
  rawInput: unknown = {}
): Promise<ActionResult<{ updatedCount: number }>> {
  const tErr = await getTranslations('notifications.errors');
  const supabase = await createServerSupabase();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return actionError('UNAUTHENTICATED', tErr('unauthenticated'));
  }

  const parsed = markNotificationsReadSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  const withinLimit = await enforceUserRateLimit({
    scope: 'mark-read',
    userId: user.id,
    maxRequests: MARK_READ_RATE_LIMIT_MAX,
    windowSeconds: HOUR_WINDOW_SEC,
  });

  if (!withinLimit) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { data, error } = await supabase.rpc('mark_notifications_read', {
      p_ids: parsed.data.notificationIds ?? null,
    });

    if (error) {
      return actionError('INTERNAL_ERROR', tErr('internalError'));
    }

    revalidatePath('/notifications');
    return actionSuccess({ updatedCount: data ?? 0 });
  } catch (err) {
    console.error('[notifications:markNotificationsRead] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}
