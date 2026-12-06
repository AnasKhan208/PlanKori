'use client';

import { useLocale, useTranslations } from 'next-intl';
import { toBengaliDigits } from '@/lib/utils/currency';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';

interface ProgressBarProps {
  doneCount: number;
  totalCount: number;
  percentage: number;
  label?: string;
  className?: string;
  testId?: string;
}

export function ProgressBar({
  doneCount,
  totalCount,
  percentage,
  label,
  className,
  testId = 'checklist-progress-bar',
}: ProgressBarProps) {
  const locale = useLocale();
  const t = useTranslations('bookings.progress');
  const fmt = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  return (
    <div data-testid={testId} className={cn('space-y-2', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
        <span className="font-semibold text-foreground">
          {label ?? t('defaultLabel')}
        </span>
        <span className="font-mono font-bold text-primary">
          {t('summary', {
            done: fmt(doneCount),
            total: fmt(totalCount),
            pct: fmt(percentage),
          })}
        </span>
      </div>
      <Progress
        value={percentage}
        max={100}
        indicatorClassName={percentage === 100 ? 'bg-emerald-600' : 'bg-primary'}
      />
    </div>
  );
}
