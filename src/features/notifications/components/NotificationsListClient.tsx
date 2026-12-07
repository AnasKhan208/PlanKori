'use client';

import { useState, useTransition } from 'react';
import { BellOffIcon, CheckCheckIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { markNotificationsRead } from '@/features/notifications/actions';
import { NotificationItem } from '@/features/notifications/components/NotificationItem';
import type { NotificationItemData } from '@/features/notifications/queries';
import { Link, useRouter } from '@/i18n/navigation';
import { toBengaliDigits } from '@/lib/utils/currency';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface NotificationsListClientProps {
  initialItems: NotificationItemData[];
  initialUnreadCount: number;
  filter: 'all' | 'unread';
  page: number;
  totalPages: number;
}

function buildPageHref(filter: 'all' | 'unread', page: number): string {
  const sp = new URLSearchParams();
  if (filter === 'unread') sp.set('filter', 'unread');
  if (page > 1) sp.set('page', String(page));
  const qs = sp.toString();
  return qs ? `/notifications?${qs}` : '/notifications';
}

export function NotificationsListClient({
  initialItems,
  initialUnreadCount,
  filter,
  page,
  totalPages,
}: NotificationsListClientProps) {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations('notifications.page');
  const [prevInitialItems, setPrevInitialItems] = useState(initialItems);
  const [items, setItems] = useState<NotificationItemData[]>(initialItems);
  const [prevUnreadProp, setPrevUnreadProp] = useState(initialUnreadCount);
  const [unreadCount, setUnreadCount] = useState(initialUnreadCount);
  const [isPending, startTransition] = useTransition();

  if (prevInitialItems !== initialItems) {
    setPrevInitialItems(initialItems);
    setItems(initialItems);
  }
  if (prevUnreadProp !== initialUnreadCount) {
    setPrevUnreadProp(initialUnreadCount);
    setUnreadCount(initialUnreadCount);
  }

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  function handleMarkAllRead() {
    startTransition(async () => {
      const res = await markNotificationsRead({});
      if (!res.success) {
        toast.error(res.error.message);
        return;
      }
      setUnreadCount(0);
      setItems((prev) =>
        filter === 'unread'
          ? []
          : prev.map((item) => ({
              ...item,
              isRead: true,
              readAt: new Date().toISOString(),
            }))
      );
      toast.success(t('markedAllToast'));
      router.refresh();
    });
  }

  function handleSingleRead(id: string) {
    setUnreadCount((prev) => Math.max(0, prev - 1));
    setItems((prev) =>
      filter === 'unread'
        ? prev.filter((item) => item.id !== id)
        : prev.map((item) =>
            item.id === id
              ? { ...item, isRead: true, readAt: new Date().toISOString() }
              : item
          )
    );
  }

  return (
    <div data-testid="notifications-page" className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
            {t('title')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>

        <Button
          type="button"
          variant="outline"
          disabled={isPending || unreadCount === 0}
          onClick={handleMarkAllRead}
          data-testid="mark-all-notifications-read-btn"
          className="min-h-11 w-full gap-2 px-4 text-sm font-semibold sm:w-auto"
        >
          <CheckCheckIcon className="size-4" />
          <span>{t('markAllRead')}</span>
        </Button>
      </div>

      {/* Filter tabs */}
      <div role="tablist" aria-label={t('title')} className="flex gap-2">
        <Link
          href={buildPageHref('all', 1)}
          role="tab"
          aria-selected={filter === 'all'}
          data-testid="notifications-tab-all"
          className={cn(
            'inline-flex min-h-11 items-center rounded-xl border px-4 text-xs font-semibold transition-colors sm:text-sm',
            filter === 'all'
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-border bg-card text-foreground hover:bg-muted'
          )}
        >
          {t('filterAll')}
        </Link>
        <Link
          href={buildPageHref('unread', 1)}
          role="tab"
          aria-selected={filter === 'unread'}
          data-testid="notifications-tab-unread"
          className={cn(
            'inline-flex min-h-11 items-center gap-2 rounded-xl border px-4 text-xs font-semibold transition-colors sm:text-sm',
            filter === 'unread'
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-border bg-card text-foreground hover:bg-muted'
          )}
        >
          <span>{t('filterUnread')}</span>
          <span
            className={cn(
              'rounded-full px-2 py-0.5 font-mono text-[11px]',
              filter === 'unread'
                ? 'bg-primary-foreground/20 text-primary-foreground'
                : 'bg-muted text-muted-foreground'
            )}
          >
            {fmtNum(unreadCount)}
          </span>
        </Link>
      </div>

      {items.length === 0 ? (
        <Card
          data-testid="notifications-empty-state"
          className="border-border bg-card shadow-xs"
        >
          <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <BellOffIcon className="size-6" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-bold text-foreground sm:text-lg">
                {filter === 'unread'
                  ? t('emptyUnreadTitle')
                  : t('emptyAllTitle')}
              </h2>
              <p className="max-w-md text-xs text-muted-foreground sm:text-sm">
                {filter === 'unread' ? t('emptyUnreadBody') : t('emptyAllBody')}
              </p>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div data-testid="notifications-list" className="space-y-2.5">
          {items.map((item) => (
            <NotificationItem
              key={item.id}
              notification={item}
              onMarkedRead={handleSingleRead}
            />
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between pt-2">
          <Link
            href={buildPageHref(filter, Math.max(1, page - 1))}
            aria-disabled={page <= 1}
            className={cn(
              buttonVariants({ variant: 'outline', size: 'sm' }),
              'min-h-11 px-4',
              page <= 1 && 'pointer-events-none opacity-50'
            )}
          >
            {t('previous')}
          </Link>
          <span className="font-mono text-xs text-muted-foreground">
            {fmtNum(page)} / {fmtNum(totalPages)}
          </span>
          <Link
            href={buildPageHref(filter, Math.min(totalPages, page + 1))}
            aria-disabled={page >= totalPages}
            className={cn(
              buttonVariants({ variant: 'outline', size: 'sm' }),
              'min-h-11 px-4',
              page >= totalPages && 'pointer-events-none opacity-50'
            )}
          >
            {t('next')}
          </Link>
        </div>
      )}
    </div>
  );
}
