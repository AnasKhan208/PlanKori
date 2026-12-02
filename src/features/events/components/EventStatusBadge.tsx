'use client';

import { ClockIcon, LockIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { EventStatus } from '@/lib/supabase/database.types';
import { isBiddingDeadlinePassed } from '@/lib/utils/date';
import { Badge } from '@/components/ui/badge';

interface EventStatusBadgeProps {
  status: EventStatus;
  biddingDeadline?: string;
  isInviteOnly?: boolean;
}

function getStatusVariant(
  status: EventStatus
): 'default' | 'secondary' | 'outline' | 'success' | 'warning' | 'destructive' {
  switch (status) {
    case 'draft':
      return 'secondary';
    case 'published':
      return 'default';
    case 'bidding_closed':
      return 'warning';
    case 'awarded':
    case 'in_progress':
    case 'completed':
      return 'success';
    case 'cancelled':
    case 'expired':
    case 'disputed':
      return 'destructive';
  }
}

export function EventStatusBadge({
  status,
  biddingDeadline,
  isInviteOnly = false,
}: EventStatusBadgeProps) {
  const t = useTranslations('events.status');
  const deadlinePassed = biddingDeadline
    ? isBiddingDeadlinePassed(status, biddingDeadline)
    : false;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge variant={getStatusVariant(status)}>{t(status)}</Badge>
      {deadlinePassed && (
        <Badge variant="warning" className="gap-1">
          <ClockIcon className="size-3" />
          <span>{t('deadlinePassed')}</span>
        </Badge>
      )}
      {isInviteOnly && (
        <Badge variant="outline" className="gap-1">
          <LockIcon className="size-3" />
          <span>{t('inviteOnlyBadge')}</span>
        </Badge>
      )}
    </div>
  );
}
