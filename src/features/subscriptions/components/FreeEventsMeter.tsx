'use client';

import { ArrowUpRightIcon, CalendarDaysIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { getHostLifetimeAllowanceState } from '@/features/subscriptions/helpers';
import { Link } from '@/i18n/navigation';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDate } from '@/lib/utils/date';
import { buttonVariants } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';

interface FreeEventsMeterProps {
  publishedCount: number;
  maxEventsLifetime: number | null;
  planNameEn: string;
  planNameBn: string;
  isPaid: boolean;
  currentPeriodEnd: string | null;
  showSettingsLink?: boolean;
  onUpgradeClick?: () => void;
  className?: string;
}

export function FreeEventsMeter({
  publishedCount,
  maxEventsLifetime,
  planNameEn,
  planNameBn,
  isPaid,
  currentPeriodEnd,
  showSettingsLink = true,
  onUpgradeClick,
  className,
}: FreeEventsMeterProps) {
  const locale = useLocale();
  const t = useTranslations('subscription.freeEventsMeter');
  const state = getHostLifetimeAllowanceState(
    publishedCount,
    maxEventsLifetime
  );

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);
  const planName = locale === 'bn' ? planNameBn : planNameEn;
  const percent =
    state.limit && state.limit > 0
      ? Math.min(100, Math.round((state.used / state.limit) * 100))
      : 0;

  return (
    <div
      data-testid="free-events-meter"
      className={cn(
        'rounded-xl border border-border bg-card p-4 shadow-xs',
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <CalendarDaysIcon className="size-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-muted-foreground">
              {planName}
            </p>
            <p className="text-sm font-bold text-foreground">
              {state.isUnlimited || isPaid
                ? currentPeriodEnd
                  ? t('activeUntil', {
                      date: formatDhakaDate(currentPeriodEnd, locale),
                    })
                  : t('unlimitedActive')
                : t('usedOfLimit', {
                    used: fmtNum(state.used),
                    limit: fmtNum(state.limit ?? 5),
                  })}
            </p>
          </div>
        </div>

        {!state.isUnlimited && onUpgradeClick ? (
          <button
            type="button"
            onClick={onUpgradeClick}
            className={cn(
              buttonVariants({
                variant: state.isExhausted ? 'default' : 'outline',
              }),
              'min-h-11 gap-1.5 px-3.5 text-xs font-semibold sm:text-sm'
            )}
          >
            <span>{t('upgradeCta')}</span>
            <ArrowUpRightIcon className="size-4" />
          </button>
        ) : (
          showSettingsLink && (
            <Link
              href="/settings/subscription"
              className={cn(
                buttonVariants({ variant: 'outline' }),
                'min-h-11 gap-1.5 px-3.5 text-xs font-semibold sm:text-sm'
              )}
            >
              <span>{t('manageCta')}</span>
              <ArrowUpRightIcon className="size-4" />
            </Link>
          )
        )}
      </div>

      {!state.isUnlimited && !isPaid && (
        <div className="mt-3 space-y-1.5">
          <Progress
            value={percent}
            max={100}
            aria-label={t('progressLabel')}
            indicatorClassName={cn(
              state.isExhausted && 'bg-destructive',
              !state.isExhausted && percent >= 80 && 'bg-marigold'
            )}
          />
          <p
            className={cn(
              'text-xs font-medium',
              state.isExhausted ? 'text-destructive' : 'text-muted-foreground'
            )}
          >
            {state.isExhausted
              ? t('exhaustedHint')
              : t('remainingHint', {
                  remaining: fmtNum(state.remaining ?? 0),
                })}
          </p>
        </div>
      )}
    </div>
  );
}
