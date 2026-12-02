'use client';

import { ClockIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { isBidDerivedExpired } from '@/lib/constants/state-transitions';
import type { BidStatus } from '@/lib/supabase/database.types';
import { Badge } from '@/components/ui/badge';

interface BidStatusBadgeProps {
  status: BidStatus;
  validUntil?: string;
}

function getBidStatusVariant(
  status: BidStatus,
  derivedExpired: boolean
): 'default' | 'secondary' | 'outline' | 'success' | 'warning' | 'destructive' {
  if (derivedExpired || status === 'expired') {
    return 'warning';
  }
  switch (status) {
    case 'submitted':
      return 'default';
    case 'shortlisted':
      return 'warning';
    case 'accepted':
      return 'success';
    case 'rejected':
      return 'destructive';
    case 'withdrawn':
      return 'secondary';
  }
}

export function BidStatusBadge({ status, validUntil }: BidStatusBadgeProps) {
  const t = useTranslations('bidding.status');
  const derivedExpired = validUntil
    ? isBidDerivedExpired(status, validUntil)
    : false;

  const displayKey: BidStatus = derivedExpired ? 'expired' : status;

  return (
    <Badge
      variant={getBidStatusVariant(status, derivedExpired)}
      className="gap-1"
    >
      {derivedExpired && <ClockIcon className="size-3" />}
      <span>{t(displayKey)}</span>
    </Badge>
  );
}
