'use client';

import {
  CalendarDaysIcon,
  CheckCircle2Icon,
  MapPinIcon,
  ReceiptIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { BookingStatusBadge } from '@/features/rfq/components/RfqStatusBadge';
import type { BookingSummaryItem } from '@/features/rfq/queries';
import { Link } from '@/i18n/navigation';
import { formatDhakaDate } from '@/lib/utils/date';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import type { MilestoneCardData } from '@/features/payments/components/MilestoneCard';
import { MilestoneScheduleList } from '@/features/payments/components/MilestoneScheduleList';
import {
  isTrack2ContractFundable,
  type AvailableGateways,
  type PayoutMode,
} from '@/lib/payments/helpers';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

interface BookingSummaryCardProps {
  booking: BookingSummaryItem;
  perspective: 'company' | 'vendor';
  counterpartyName?: string | null;
  categoryLabel?: string | null;
  availableGateways?: AvailableGateways;
  payoutMode?: PayoutMode;
}

export function BookingSummaryCard({
  booking,
  perspective,
  counterpartyName,
  categoryLabel,
  availableGateways = { sslcommerz: false, bkash: false },
  payoutMode = 'sandbox_auto',
}: BookingSummaryCardProps) {
  const locale = useLocale();
  const t = useTranslations('rfq.bookingSummary');
  const detailHref =
    perspective === 'company'
      ? `/company/bookings/${booking.id}`
      : `/vendor/bookings/${booking.id}`;

  return (
    <Card
      data-testid="booking-summary-card"
      className="border-emerald-600/30 bg-card shadow-xs"
    >
      <CardHeader className="space-y-2 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2Icon className="size-5 shrink-0 text-emerald-600" />
            <CardTitle className="text-base font-bold sm:text-lg">
              {t('title')}
            </CardTitle>
          </div>
          <BookingStatusBadge status={booking.status} />
        </div>

        <CardDescription className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm">
          <span className="inline-flex items-center gap-1.5 font-mono font-bold text-foreground">
            <ReceiptIcon className="size-3.5 text-primary" />
            <span data-testid="booking-reference">{booking.bookingReference}</span>
          </span>
          {counterpartyName && <span>{counterpartyName}</span>}
          {categoryLabel && <span>· {categoryLabel}</span>}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-border bg-muted/35 p-3">
            <p className="text-[11px] font-medium text-muted-foreground">
              {t('agreedAmountLabel')}
            </p>
            <CurrencyDisplay
              amount={booking.agreedAmount}
              showDecimals={true}
              className="mt-1 text-base font-extrabold text-primary"
            />
          </div>

          <div className="rounded-xl border border-border bg-muted/35 p-3">
            <p className="text-[11px] font-medium text-muted-foreground">
              {t('serviceDateLabel')}
            </p>
            <p className="mt-1 flex items-center gap-1.5 font-mono text-sm font-bold text-foreground">
              <CalendarDaysIcon className="size-3.5 text-primary" />
              <span>{formatDhakaDate(booking.serviceDate, locale)}</span>
            </p>
          </div>

          <div className="rounded-xl border border-border bg-muted/35 p-3">
            <p className="text-[11px] font-medium text-muted-foreground">
              {t('deliveryAddressLabel')}
            </p>
            <p
              data-testid="booking-delivery-address"
              className="mt-1 flex items-start gap-1.5 text-xs font-semibold text-foreground sm:text-sm"
            >
              <MapPinIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
              <span>{booking.deliveryAddress}</span>
            </p>
          </div>
        </div>

        <div className="space-y-2 border-t border-border pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold tracking-wide text-foreground uppercase">
              {t('scheduleTitle')}
            </p>
            <Link
              href={detailHref}
              className={cn(
                buttonVariants({ variant: 'outline', size: 'sm' }),
                'min-h-11 px-3 text-xs font-semibold'
              )}
            >
              {t('viewBookingDetail')}
            </Link>
          </div>
          <MilestoneScheduleList
            milestones={booking.milestones as MilestoneCardData[]}
            perspective={perspective}
            track="company_to_vendor"
            contractFundable={isTrack2ContractFundable(booking.status)}
            bookingStatus={booking.status}
            payoutMode={payoutMode}
            availableGateways={availableGateways}
          />
        </div>
      </CardContent>
    </Card>
  );
}
