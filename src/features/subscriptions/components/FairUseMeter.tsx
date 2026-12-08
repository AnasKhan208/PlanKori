'use client';

import { ArrowUpRightIcon, GaugeIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { isFairUseWarning } from '@/features/subscriptions/helpers';
import { Link } from '@/i18n/navigation';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDate } from '@/lib/utils/date';
import { buttonVariants } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';

export type FairUseKind = 'bids' | 'rfqs' | 'quotations' | 'services';

interface FairUseMeterProps {
  kind: FairUseKind;
  planNameEn: string;
  planNameBn: string;
  isPaid: boolean;
  canTransact: boolean;
  currentPeriodEnd: string | null;
  used: number;
  limit: number | null;
  showSettingsLink?: boolean;
  onUpgradeClick?: () => void;
  className?: string;
}

export function FairUseMeter({
  kind,
  planNameEn,
  planNameBn,
  isPaid,
  canTransact,
  currentPeriodEnd,
  used,
  limit,
  showSettingsLink = true,
  onUpgradeClick,
  className,
}: FairUseMeterProps) {
  const locale = useLocale();
  const t = useTranslations('subscription.fairUse');
  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);
  const planName = locale === 'bn' ? planNameBn : planNameEn;

  const isUnlimited = limit === null;
  const warn = isFairUseWarning(used, limit);
  const percent =
    limit !== null && limit > 0
      ? Math.min(100, Math.round((used / limit) * 100))
      : 0;

  return (
    <div
      data-testid={`fair-use-meter-${kind}`}
      className={cn(
        'rounded-xl border border-border bg-card p-4 shadow-xs',
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <GaugeIcon className="size-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-muted-foreground">
              {t(`titles.${kind}`, { plan: planName })}
            </p>
            <p className="font-mono text-sm font-bold text-foreground">
              {!canTransact && kind !== 'services'
                ? t('subscriptionRequiredLine')
                : isUnlimited
                  ? t('unlimitedServicesCount', { used: fmtNum(used) })
                  : t(`counts.${kind}`, {
                      used: fmtNum(used),
                      limit: fmtNum(limit ?? 0),
                    })}
            </p>
          </div>
        </div>

        {!isPaid && onUpgradeClick ? (
          <button
            type="button"
            onClick={onUpgradeClick}
            className={cn(
              buttonVariants({ variant: 'outline' }),
              'min-h-11 gap-1.5 px-3.5 text-xs font-semibold sm:text-sm'
            )}
          >
            <span>{t('subscribeCta')}</span>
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

      {/* Calm style: show bar only when above 80% or for vendor free active services */}
      {canTransact && !isUnlimited && (warn || kind === 'services') && (
        <div className="mt-3 space-y-1">
          <Progress
            value={percent}
            max={100}
            aria-label={t(`titles.${kind}`, { plan: planName })}
            indicatorClassName={cn(warn && 'bg-marigold')}
          />
          {warn && (
            <p className="text-xs font-medium text-accent-foreground">
              {t('highUsageHint')}
            </p>
          )}
        </div>
      )}

      {isPaid && currentPeriodEnd && (
        <p className="mt-2 text-xs text-muted-foreground">
          {t('activeUntilHint', {
            date: formatDhakaDate(currentPeriodEnd, locale),
          })}
        </p>
      )}
    </div>
  );
}
