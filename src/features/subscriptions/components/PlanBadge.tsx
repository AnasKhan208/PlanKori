'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { SubscriptionStatus } from '@/lib/supabase/database.types';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

interface PlanBadgeProps {
  planNameEn: string;
  planNameBn: string;
  isPaid: boolean;
  isInGrace?: boolean;
  status?: SubscriptionStatus | null;
  cancelAtPeriodEnd?: boolean;
  className?: string;
}

export function PlanBadge({
  planNameEn,
  planNameBn,
  isPaid,
  isInGrace = false,
  status,
  cancelAtPeriodEnd = false,
  className,
}: PlanBadgeProps) {
  const locale = useLocale();
  const t = useTranslations('subscription.status');
  const label = locale === 'bn' ? planNameBn : planNameEn;

  let statusLabel = t('free');
  let variant: 'default' | 'secondary' | 'warning' | 'outline' | 'success' =
    'outline';

  if (isInGrace) {
    statusLabel = t('grace');
    variant = 'warning';
  } else if (isPaid && cancelAtPeriodEnd) {
    statusLabel = t('cancelling');
    variant = 'warning';
  } else if (isPaid && status === 'trialing') {
    statusLabel = t('trial');
    variant = 'default';
  } else if (isPaid) {
    statusLabel = t('active');
    variant = 'success';
  }

  return (
    <div className={cn('inline-flex flex-wrap items-center gap-1.5', className)}>
      <Badge variant={variant} data-testid="plan-badge">
        {label}
      </Badge>
      <Badge variant="secondary" className="text-[11px]">
        {statusLabel}
      </Badge>
    </div>
  );
}
