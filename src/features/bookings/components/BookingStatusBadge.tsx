'use client';

import { useTranslations } from 'next-intl';
import type { BookingStatus, TaskStatus } from '@/lib/supabase/database.types';
import { Badge } from '@/components/ui/badge';

type BadgeVariant =
  | 'default'
  | 'secondary'
  | 'outline'
  | 'success'
  | 'warning'
  | 'destructive';

export function BookingStatusBadge({ status }: { status: BookingStatus }) {
  const t = useTranslations('bookings.status');
  const variant: BadgeVariant =
    status === 'confirmed' || status === 'completed'
      ? 'success'
      : status === 'cancelled' || status === 'disputed'
        ? 'destructive'
        : status === 'pending_advance'
          ? 'warning'
          : 'default';

  return (
    <Badge variant={variant} data-testid="booking-status-badge">
      {t(status)}
    </Badge>
  );
}

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  const t = useTranslations('bookings.taskStatus');
  const variant: BadgeVariant =
    status === 'done'
      ? 'success'
      : status === 'blocked'
        ? 'destructive'
        : status === 'in_progress'
          ? 'default'
          : status === 'cancelled'
            ? 'secondary'
            : 'outline';

  return (
    <Badge variant={variant} data-testid="task-status-badge">
      {t(status)}
    </Badge>
  );
}
