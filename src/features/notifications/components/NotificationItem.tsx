'use client';

import { BellIcon, CheckCircle2Icon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { markNotificationsRead } from '@/features/notifications/actions';
import type { NotificationItemData } from '@/features/notifications/queries';
import {
  ALL_NOTIFICATION_TYPES,
  isSafeNotificationActionUrl,
  normalizeNotificationParams,
} from '@/features/notifications/schemas';
import { useRouter } from '@/i18n/navigation';
import type { NotificationType } from '@/lib/supabase/database.types';
import { formatDhakaDateTime } from '@/lib/utils/date';
import { cn } from '@/lib/utils';

interface NotificationItemProps {
  notification: NotificationItemData;
  compact?: boolean;
  onMarkedRead?: (id: string) => void;
  onNavigate?: () => void;
}

function isKnownNotificationType(type: string): type is NotificationType {
  return (ALL_NOTIFICATION_TYPES as readonly string[]).includes(type);
}

function getSafeIcuParams(
  params: Record<string, unknown>
): Record<string, string | number> {
  const normalized = normalizeNotificationParams(params);
  return {
    eventTitle: '',
    companyName: '',
    vendorName: '',
    bookingReference: '',
    entityName: '',
    status: '',
    rfqTitle: '',
    conversationTitle: '',
    milestoneTitle: '',
    amount: '',
    planName: '',
    refundedAmount: '',
    retainedAmount: '',
    retainedNetAmount: '',
    providerName: '',
    providerType: '',
    strikeCount: '',
    paymentReference: '',
    cancelledByRole: '',
    ...normalized,
  };
}

export function NotificationItem({
  notification,
  compact = false,
  onMarkedRead,
  onNavigate,
}: NotificationItemProps) {
  const locale = useLocale();
  const router = useRouter();
  const tTypes = useTranslations('notifications.types');

  const icuParams = getSafeIcuParams(notification.params);
  const localizedTitle = isKnownNotificationType(notification.type)
    ? tTypes(`${notification.type}.title`, icuParams)
    : notification.title;
  const localizedBody = isKnownNotificationType(notification.type)
    ? tTypes(`${notification.type}.body`, icuParams)
    : notification.body;

  const safeHref = isSafeNotificationActionUrl(notification.actionUrl)
    ? notification.actionUrl
    : null;

  async function handleClick() {
    if (!notification.isRead) {
      onMarkedRead?.(notification.id);
      await markNotificationsRead({ notificationIds: [notification.id] });
    }
    onNavigate?.();
    if (safeHref) {
      router.push(safeHref);
    }
  }

  const content = (
    <div
      className={cn(
        'flex w-full items-start gap-3 text-left transition-colors',
        compact ? 'px-3 py-2.5' : 'p-4'
      )}
    >
      <span
        className={cn(
          'mt-1 flex size-8 shrink-0 items-center justify-center rounded-full',
          notification.isRead
            ? 'bg-muted text-muted-foreground'
            : 'bg-primary/10 text-primary'
        )}
      >
        {notification.isRead ? (
          <CheckCircle2Icon className="size-4" />
        ) : (
          <BellIcon className="size-4" />
        )}
      </span>

      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex items-start justify-between gap-2">
          <p
            className={cn(
              'text-xs sm:text-sm',
              notification.isRead
                ? 'font-medium text-foreground'
                : 'font-bold text-foreground'
            )}
          >
            {localizedTitle}
          </p>
          {!notification.isRead && (
            <span
              aria-hidden="true"
              className="mt-1.5 size-2 shrink-0 rounded-full bg-primary"
            />
          )}
        </div>
        <p className="line-clamp-2 text-xs text-muted-foreground">
          {localizedBody}
        </p>
        <p className="text-[11px] text-muted-foreground/80">
          {formatDhakaDateTime(notification.createdAt, locale)}
        </p>
      </div>
    </div>
  );

  if (!safeHref && notification.isRead) {
    return (
      <div
        data-testid={`notification-item-${notification.id}`}
        className="rounded-xl border border-border bg-card"
      >
        {content}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      data-testid={`notification-item-${notification.id}`}
      className={cn(
        'w-full rounded-xl border text-left transition-colors hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
        compact
          ? 'min-h-11 border-transparent'
          : 'min-h-14 border-border bg-card shadow-xs',
        !notification.isRead && !compact && 'border-primary/35 bg-primary/5'
      )}
    >
      {content}
    </button>
  );
}
