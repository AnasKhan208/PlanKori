import { z } from 'zod';
import { isSafeActionUrl } from '@/lib/email/templates';
import type { NotificationType } from '@/lib/supabase/database.types';

export const ALL_NOTIFICATION_TYPES: readonly NotificationType[] = [
  'event_invited',
  'invitation_declined',
  'bid_received',
  'bid_withdrawn',
  'bid_shortlisted',
  'bid_accepted',
  'bid_rejected',
  'event_cancelled',
  'event_completed',
  'rfq_received',
  'rfq_updated',
  'quotation_received',
  'quotation_updated',
  'booking_created',
  'booking_confirmed',
  'booking_delivered',
  'booking_completed',
  'booking_cancelled',
  'milestone_funded',
  'milestone_release_requested',
  'milestone_release_approved',
  'milestone_released',
  'chat_message',
  'subscription_expiring',
  'verification_updated',
  'dispute_opened',
  'dispute_resolved',
  'review_received',
  'payment_refund_pending',
  'contract_cancelled',
  'refund_settled',
  'strike_threshold',
] as const;

export const CRITICAL_EMAIL_NOTIFICATION_TYPES: readonly NotificationType[] = [
  'event_invited',
  'bid_accepted',
  'verification_updated',
  'booking_confirmed',
  'milestone_funded',
  'milestone_released',
  'dispute_opened',
  'dispute_resolved',
  'subscription_expiring',
  'payment_refund_pending',
  'contract_cancelled',
  'refund_settled',
] as const;

export function isCriticalEmailNotificationType(
  type: NotificationType
): boolean {
  return (CRITICAL_EMAIL_NOTIFICATION_TYPES as readonly string[]).includes(
    type
  );
}

export const markNotificationsReadSchema = z.object({
  notificationIds: z.array(z.string().uuid()).min(1).max(100).optional(),
});

export function isSafeNotificationActionUrl(
  url: string | null | undefined
): url is string {
  return isSafeActionUrl(url);
}

/**
 * Visibility-aware polling guard (D8): pauses unread polling while the browser
 * tab is hidden or offline.
 */
export function shouldPollUnreadCount(state: {
  isHidden: boolean;
  isOnline?: boolean;
}): boolean {
  if (state.isHidden) {
    return false;
  }
  if (state.isOnline === false) {
    return false;
  }
  return true;
}

export function normalizeNotificationParams(
  params: Record<string, unknown> | null | undefined
): Record<string, string | number> {
  if (!params || typeof params !== 'object') {
    return {};
  }
  const out: Record<string, string | number> = {};
  for (const [key, val] of Object.entries(params)) {
    if (typeof val === 'string') {
      out[key] = val;
    } else if (typeof val === 'number' && Number.isFinite(val)) {
      out[key] = val;
    }
  }
  return out;
}
