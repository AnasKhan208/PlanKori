'use client';

import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';
import type { PaymentStatus } from '@/lib/supabase/database.types';

interface RefundStatusBadgeProps {
  status: PaymentStatus;
}

export function RefundStatusBadge({ status }: RefundStatusBadgeProps) {
  const t = useTranslations('cancellation.refundStatus');
  const isSettled = status === 'succeeded';

  return (
    <Badge
      variant={isSettled ? 'success' : 'warning'}
      data-testid="refund-status-badge"
      data-status={status}
    >
      {isSettled ? t('settled') : t('pending')}
    </Badge>
  );
}
