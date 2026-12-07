'use client';

import { useLocale } from 'next-intl';
import { toBengaliDigits } from '@/lib/utils/currency';
import { cn } from '@/lib/utils';

interface UnreadBadgeProps {
  count: number;
  className?: string;
  testId?: string;
  ariaLabel?: string;
}

export function UnreadBadge({
  count,
  className,
  testId,
  ariaLabel,
}: UnreadBadgeProps) {
  const locale = useLocale();

  if (!Number.isFinite(count) || count <= 0) {
    return null;
  }

  const label = count > 99 ? '99+' : String(count);
  const localized = locale === 'bn' ? toBengaliDigits(label) : label;

  return (
    <span
      data-testid={testId}
      aria-live="polite"
      aria-label={ariaLabel}
      className={cn(
        'inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 font-mono text-[11px] leading-none font-bold text-primary-foreground',
        className
      )}
    >
      {localized}
    </span>
  );
}
