'use client';

import { useLocale } from 'next-intl';
import { formatBdt, formatBdtRange } from '@/lib/utils/currency';
import { cn } from '@/lib/utils';

interface CurrencyDisplayProps {
  amount?: number | string | null;
  minAmount?: number | string | null;
  maxAmount?: number | string | null;
  showDecimals?: boolean;
  className?: string;
}

export function CurrencyDisplay({
  amount,
  minAmount,
  maxAmount,
  showDecimals = false,
  className,
}: CurrencyDisplayProps) {
  const locale = useLocale();

  const text =
    minAmount !== undefined &&
    minAmount !== null &&
    maxAmount !== undefined &&
    maxAmount !== null
      ? formatBdtRange(minAmount, maxAmount, { locale, showDecimals })
      : formatBdt(amount ?? 0, { locale, showDecimals });

  return (
    <span className={cn('font-mono tabular-nums', className)}>{text}</span>
  );
}
