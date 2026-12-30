'use client';

import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

interface RefundTierTableProps {
  activeTier?: string;
}

const TIER_ROWS = [
  { key: 'gt_30_days', refundPct: 90, retainPct: 10 },
  { key: 'd_15_to_30', refundPct: 50, retainPct: 50 },
  { key: 'd_7_to_14', refundPct: 25, retainPct: 75 },
  { key: 'd_1_to_6', refundPct: 0, retainPct: 100 },
] as const;

export function RefundTierTable({ activeTier }: RefundTierTableProps) {
  const t = useTranslations('cancellation.tierTable');

  return (
    <div
      data-testid="refund-tier-table"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="border-b border-border bg-muted/40 px-3 py-2 text-[11px] font-bold tracking-wide text-muted-foreground uppercase">
        {t('title')}
      </div>
      <div className="divide-y divide-border text-xs">
        {TIER_ROWS.map((row) => {
          const isActive = activeTier === row.key;
          return (
            <div
              key={row.key}
              data-testid={isActive ? 'refund-tier-active' : `refund-tier-${row.key}`}
              data-active={isActive ? 'true' : 'false'}
              className={cn(
                'flex flex-wrap items-center justify-between gap-2 px-3 py-2.5',
                isActive && 'bg-primary/10 font-bold text-foreground'
              )}
            >
              <span className="flex items-center gap-2">
                <span>{t(`rows.${row.key}`)}</span>
                {isActive && (
                  <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold text-primary-foreground">
                    {t('currentBadge')}
                  </span>
                )}
              </span>
              <span className="font-mono text-[11px] sm:text-xs">
                {t('splitLabel', {
                  refund: row.refundPct,
                  retain: row.retainPct,
                })}
              </span>
            </div>
          );
        })}
      </div>
      <div className="border-t border-border bg-muted/25 px-3 py-2 text-[11px] text-muted-foreground">
        {t('advanceOnlyNote')}
      </div>
    </div>
  );
}
