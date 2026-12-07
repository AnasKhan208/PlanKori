'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';
import { BellIcon, CheckCheckIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { getPublicEnv } from '@/env';
import { UnreadBadge } from '@/features/chat/components/UnreadBadge';
import { markNotificationsRead } from '@/features/notifications/actions';
import { NotificationItem } from '@/features/notifications/components/NotificationItem';
import type { NotificationItemData } from '@/features/notifications/queries';
import { shouldPollUnreadCount } from '@/features/notifications/schemas';
import { Link, useRouter } from '@/i18n/navigation';
import { toBengaliDigits } from '@/lib/utils/currency';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';

interface NotificationBellProps {
  initialUnreadCount: number;
  initialRecent: NotificationItemData[];
}

export function NotificationBell({
  initialUnreadCount,
  initialRecent,
}: NotificationBellProps) {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations('notifications.bell');
  const [open, setOpen] = useState(false);
  const [prevUnreadProp, setPrevUnreadProp] = useState(initialUnreadCount);
  const [unreadCount, setUnreadCount] = useState(initialUnreadCount);
  const [prevRecentProp, setPrevRecentProp] = useState(initialRecent);
  const [recent, setRecent] = useState<NotificationItemData[]>(initialRecent);
  const [isPending, startTransition] = useTransition();

  if (prevUnreadProp !== initialUnreadCount) {
    setPrevUnreadProp(initialUnreadCount);
    setUnreadCount(initialUnreadCount);
  }
  if (prevRecentProp !== initialRecent) {
    setPrevRecentProp(initialRecent);
    setRecent(initialRecent);
  }

  const fetchUnreadCount = useCallback(async () => {
    if (
      typeof document !== 'undefined' &&
      !shouldPollUnreadCount({
        isHidden: document.hidden,
        isOnline:
          typeof navigator !== 'undefined' ? navigator.onLine : undefined,
      })
    ) {
      return;
    }

    try {
      const res = await fetch('/api/notifications/unread-count', {
        method: 'GET',
        cache: 'no-store',
      });
      if (!res.ok) return;
      const payload = (await res.json()) as { count?: unknown };
      if (typeof payload.count === 'number' && Number.isFinite(payload.count)) {
        setUnreadCount(payload.count);
      }
    } catch {
      // Ignore transient network poll failures
    }
  }, []);

  useEffect(() => {
    let pollMs = 60_000;
    try {
      pollMs = getPublicEnv().NEXT_PUBLIC_NOTIF_POLL_MS;
    } catch {
      pollMs = 60_000;
    }

    const timer = window.setInterval(() => {
      void fetchUnreadCount();
    }, pollMs);

    const handleVisibility = () => {
      if (!document.hidden) {
        void fetchUnreadCount();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [fetchUnreadCount]);

  function handleMarkAllRead() {
    startTransition(async () => {
      const res = await markNotificationsRead({});
      if (!res.success) {
        toast.error(res.error.message);
        return;
      }
      setUnreadCount(0);
      setRecent((prev) =>
        prev.map((item) => ({
          ...item,
          isRead: true,
          readAt: new Date().toISOString(),
        }))
      );
      router.refresh();
    });
  }

  function handleSingleMarkedRead(id: string) {
    setUnreadCount((prev) => Math.max(0, prev - 1));
    setRecent((prev) =>
      prev.map((item) =>
        item.id === id
          ? { ...item, isRead: true, readAt: new Date().toISOString() }
          : item
      )
    );
  }

  const fmtCount =
    locale === 'bn'
      ? toBengaliDigits(String(unreadCount))
      : String(unreadCount);

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        aria-label={t('ariaLabel')}
        data-testid="notification-bell-trigger"
        className="relative inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-border bg-card text-foreground transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <BellIcon className="size-4.5" />
        {unreadCount > 0 && (
          <UnreadBadge
            count={unreadCount}
            testId="notification-bell-badge"
            ariaLabel={t('unreadCountLabel', { count: fmtCount })}
            className="absolute -top-1 -right-1 ring-2 ring-card"
          />
        )}
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="end"
        data-testid="notification-bell-dropdown"
        className="w-80 max-w-[calc(100vw-1rem)] p-0 sm:w-96"
      >
        <div className="flex items-center justify-between gap-2 px-3 py-2.5">
          <span className="text-sm font-bold text-foreground">
            {t('heading')}
          </span>
          {unreadCount > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isPending}
              onClick={handleMarkAllRead}
              data-testid="bell-mark-all-read-btn"
              className="min-h-9 gap-1 px-2 text-xs font-semibold text-primary"
            >
              <CheckCheckIcon className="size-3.5" />
              <span>{t('markAllRead')}</span>
            </Button>
          )}
        </div>

        <DropdownMenuSeparator className="my-0" />

        <div className="max-h-80 overflow-y-auto p-1.5">
          {recent.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-muted-foreground">
              {t('empty')}
            </p>
          ) : (
            <div className="space-y-1">
              {recent.map((item) => (
                <NotificationItem
                  key={item.id}
                  notification={item}
                  compact
                  onMarkedRead={handleSingleMarkedRead}
                  onNavigate={() => setOpen(false)}
                />
              ))}
            </div>
          )}
        </div>

        <DropdownMenuSeparator className="my-0" />

        <div className="p-2">
          <Link
            href="/notifications"
            onClick={() => setOpen(false)}
            data-testid="bell-view-all-link"
            className="flex min-h-11 w-full items-center justify-center rounded-lg text-xs font-semibold text-primary transition-colors hover:bg-muted"
          >
            {t('viewAll')}
          </Link>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
