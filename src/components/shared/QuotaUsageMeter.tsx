'use client';

import { ArrowUpRightIcon, GaugeIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toBengaliDigits } from '@/lib/utils/currency';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';

export interface QuotaMeterState {
  used: number;
  limit: number | null;
  isUnlimited: boolean;
  isExhausted: boolean;
  remaining: number | null;
  percent: number;
  statusLevel: 'ok' | 'warning' | 'exceeded';
}

/**
 * Pure helper exported for unit testing and consistent quota bar states.
 */
export function computeQuotaMeterState(
  usedRaw: number,
  limit: number | null
): QuotaMeterState {
  const used = Math.max(0, Math.floor(Number.isFinite(usedRaw) ? usedRaw : 0));

  if (limit === null) {
    return {
      used,
      limit: null,
      isUnlimited: true,
      isExhausted: false,
      remaining: null,
      percent: 0,
      statusLevel: 'ok',
    };
  }

  const safeLimit = Math.max(0, Math.floor(limit));
  const remaining = Math.max(0, safeLimit - used);
  const isExhausted = safeLimit === 0 ? true : used >= safeLimit;
  const percent =
    safeLimit === 0 ? 100 : Math.min(100, Math.round((used / safeLimit) * 100));

  let statusLevel: QuotaMeterState['statusLevel'] = 'ok';
  if (isExhausted) {
    statusLevel = 'exceeded';
  } else if (percent >= 75 || remaining === 1) {
    statusLevel = 'warning';
  }

  return {
    used,
    limit: safeLimit,
    isUnlimited: false,
    isExhausted,
    remaining,
    percent,
    statusLevel,
  };
}

interface QuotaUsageMeterProps {
  planName: string;
  used: number;
  limit: number | null;
  onUpgradeClick?: () => void;
  namespace?:
    | 'events.quotaMeter'
    | 'bidding.quotaMeter'
    | 'vendors.quotaMeter'
    | 'rfq.companyQuotaMeter'
    | 'rfq.vendorQuotaMeter';
  className?: string;
}

export function QuotaUsageMeter({
  planName,
  used,
  limit,
  onUpgradeClick,
  namespace = 'events.quotaMeter',
  className,
}: QuotaUsageMeterProps) {
  const locale = useLocale();
  const t = useTranslations(namespace);
  const state = computeQuotaMeterState(used, limit);

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  return (
    <div
      data-testid="quota-usage-meter"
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
              {t('title', { plan: planName })}
            </p>
            <p className="font-mono text-sm font-bold text-foreground">
              {state.isUnlimited
                ? t('usedUnlimited', { used: fmtNum(state.used) })
                : t('usedOfLimit', {
                    used: fmtNum(state.used),
                    limit: fmtNum(state.limit ?? 0),
                  })}
            </p>
          </div>
        </div>

        {onUpgradeClick && !state.isUnlimited && (
          <Button
            type="button"
            variant={state.isExhausted ? 'default' : 'outline'}
            onClick={onUpgradeClick}
            className="min-h-11 gap-1.5 px-3.5 text-xs font-semibold sm:text-sm"
          >
            <span>{t('upgradeCta')}</span>
            <ArrowUpRightIcon className="size-4" />
          </Button>
        )}
      </div>

      {!state.isUnlimited && (
        <div className="mt-3 space-y-1.5">
          <Progress
            value={state.percent}
            max={100}
            aria-label={t('progressLabel')}
            indicatorClassName={cn(
              state.statusLevel === 'exceeded' && 'bg-destructive',
              state.statusLevel === 'warning' && 'bg-marigold'
            )}
          />
          <p
            className={cn(
              'text-xs font-medium',
              state.statusLevel === 'exceeded'
                ? 'text-destructive'
                : 'text-muted-foreground'
            )}
          >
            {state.isExhausted
              ? t('limitReachedHint')
              : t('remainingHint', { remaining: fmtNum(state.remaining ?? 0) })}
          </p>
        </div>
      )}
    </div>
  );
}
