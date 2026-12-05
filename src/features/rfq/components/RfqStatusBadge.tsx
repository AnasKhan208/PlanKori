'use client';

import { useTranslations } from 'next-intl';
import {
  isQuotationDerivedExpired,
  isRfqDerivedExpired,
} from '@/lib/constants/state-transitions';
import type {
  BookingStatus,
  QuotationStatus,
  RfqStatus,
} from '@/lib/supabase/database.types';
import { Badge } from '@/components/ui/badge';

type BadgeVariant =
  | 'default'
  | 'secondary'
  | 'outline'
  | 'success'
  | 'warning'
  | 'destructive';

function getRfqVariant(
  status: RfqStatus,
  derivedExpired: boolean
): BadgeVariant {
  if (derivedExpired || status === 'expired') return 'secondary';
  switch (status) {
    case 'accepted':
      return 'success';
    case 'quoted':
    case 'negotiating':
      return 'default';
    case 'declined':
    case 'cancelled':
      return 'destructive';
    case 'sent':
    default:
      return 'warning';
  }
}

export function RfqStatusBadge({
  status,
  responseDeadline,
  quotationStatus,
  quotationValidUntil,
}: {
  status: RfqStatus;
  responseDeadline?: string;
  quotationStatus?: QuotationStatus | null;
  quotationValidUntil?: string | null;
}) {
  const t = useTranslations('rfq.status');
  const rfqExpired = responseDeadline
    ? isRfqDerivedExpired(status, responseDeadline)
    : false;
  const quoteExpired =
    quotationStatus && quotationValidUntil && (status === 'quoted' || status === 'negotiating')
      ? isQuotationDerivedExpired(quotationStatus, quotationValidUntil)
      : false;
  const derivedExpired = rfqExpired || quoteExpired;
  const labelKey = derivedExpired ? 'expired' : status;

  return (
    <Badge
      variant={getRfqVariant(status, derivedExpired)}
      data-testid="rfq-status-badge"
    >
      {t(labelKey)}
    </Badge>
  );
}

function getQuotationVariant(
  status: QuotationStatus,
  derivedExpired: boolean
): BadgeVariant {
  if (derivedExpired || status === 'expired') return 'secondary';
  switch (status) {
    case 'accepted':
      return 'success';
    case 'countered_by_company':
      return 'warning';
    case 'rejected':
    case 'withdrawn':
      return 'destructive';
    case 'submitted':
    case 'revised_by_vendor':
    default:
      return 'default';
  }
}

export function QuotationStatusBadge({
  status,
  validUntil,
}: {
  status: QuotationStatus;
  validUntil?: string;
}) {
  const t = useTranslations('rfq.quotationStatus');
  const derivedExpired = validUntil
    ? isQuotationDerivedExpired(status, validUntil)
    : false;
  const labelKey = derivedExpired ? 'expired' : status;

  return (
    <Badge
      variant={getQuotationVariant(status, derivedExpired)}
      data-testid="quotation-status-badge"
    >
      {t(labelKey)}
    </Badge>
  );
}

export function BookingStatusBadge({ status }: { status: BookingStatus }) {
  const t = useTranslations('rfq.bookingStatus');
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
