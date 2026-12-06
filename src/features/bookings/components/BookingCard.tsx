'use client';

import {
  ArrowRightIcon,
  CalendarDaysIcon,
  ClockIcon,
  InfoIcon,
  MapPinIcon,
  ReceiptIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { BookingStatusBadge } from '@/features/bookings/components/BookingStatusBadge';
import { DeliveryActions } from '@/features/bookings/components/DeliveryActions';
import type { BookingListItem } from '@/features/bookings/queries';
import { Link } from '@/i18n/navigation';
import {
  canVendorStartDeliveryInDhaka,
  formatDhakaDate,
} from '@/lib/utils/date';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { EscrowMilestoneStepper } from '@/components/shared/EscrowMilestoneStepper';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface BookingCardProps {
  booking: BookingListItem;
  perspective: 'company' | 'vendor';
  showMilestones?: boolean;
  showActions?: boolean;
}

export function BookingCard({
  booking,
  perspective,
  showMilestones = false,
  showActions = false,
}: BookingCardProps) {
  const locale = useLocale();
  const t = useTranslations('bookings.card');

  const categoryLabel =
    locale === 'bn' ? booking.categoryNameBn : booking.categoryNameEn;
  const counterpartyName =
    perspective === 'company'
      ? booking.vendor?.businessName
      : booking.company?.companyName;
  const detailHref =
    perspective === 'company'
      ? `/company/bookings/${booking.id}`
      : `/vendor/bookings/${booking.id}`;

  return (
    <Card
      data-testid={`booking-card-${booking.id}`}
      className="border-border bg-card shadow-xs transition-colors hover:border-primary/40"
    >
      <CardHeader className="space-y-2 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-primary sm:text-sm">
              <ReceiptIcon className="size-3.5" />
              <span data-testid="booking-card-ref">
                {booking.bookingReference}
              </span>
            </span>
            <span className="text-xs text-muted-foreground">
              · {categoryLabel}
            </span>
          </div>
          <BookingStatusBadge status={booking.status} />
        </div>

        <CardTitle className="line-clamp-2 text-base font-bold text-foreground sm:text-lg">
          {booking.rfqTitle}
        </CardTitle>

        <CardDescription className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          {counterpartyName && (
            <span className="font-semibold text-foreground">
              {counterpartyName}
            </span>
          )}
          {booking.eventTitle && (
            <span>· {booking.eventTitle}</span>
          )}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4 pt-0">
        {booking.status === 'pending_advance' && (
          <Alert
            data-testid="pending-advance-banner"
            className="border-marigold/50 bg-marigold-tint/45 text-foreground"
          >
            <InfoIcon className="size-4 text-accent-foreground" />
            <AlertDescription className="text-xs font-medium">
              {t('pendingAdvanceBanner')}
            </AlertDescription>
          </Alert>
        )}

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
            <p className="mt-1 flex items-center gap-1.5 font-mono text-xs font-bold text-foreground sm:text-sm">
              <CalendarDaysIcon className="size-3.5 text-primary" />
              <span>
                {formatDhakaDate(booking.serviceDate, locale)}
                {booking.serviceEndDate
                  ? ` – ${formatDhakaDate(booking.serviceEndDate, locale)}`
                  : ''}
              </span>
            </p>
          </div>

          <div className="rounded-xl border border-border bg-muted/35 p-3">
            <p className="text-[11px] font-medium text-muted-foreground">
              {t('deliveryAddressLabel')}
            </p>
            <p className="mt-1 flex items-start gap-1.5 text-xs font-semibold text-foreground">
              <MapPinIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
              <span className="line-clamp-2">{booking.deliveryAddress}</span>
            </p>
          </div>
        </div>

        {showMilestones && booking.milestones.length > 0 && (
          <div className="border-t border-border pt-3">
            <EscrowMilestoneStepper
              milestones={booking.milestones}
              perspective={perspective}
              showCommission={perspective === 'vendor'}
              showDecimals={true}
              showPaymentsNote={true}
            />
          </div>
        )}

        {showActions && (
          <div className="border-t border-border pt-3">
            <DeliveryActions
              bookingId={booking.id}
              bookingReference={booking.bookingReference}
              perspective={perspective}
              status={booking.status}
              serviceDate={booking.serviceDate}
              canStartDeliveryWindow={canVendorStartDeliveryInDhaka(
                booking.serviceDate
              )}
              hasDisputedMilestone={booking.hasDisputedMilestone}
            />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <span className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
            <ClockIcon className="size-3.5" />
            <span>
              {t('createdOn', {
                date: formatDhakaDate(booking.createdAt.slice(0, 10), locale),
              })}
            </span>
          </span>

          <Link
            href={detailHref}
            data-testid={`view-booking-detail-${booking.id}`}
            className={cn(
              buttonVariants({ variant: 'default', size: 'sm' }),
              'min-h-11 gap-1.5 px-4 text-xs font-semibold sm:text-sm'
            )}
          >
            <span>{t('viewDetailsCta')}</span>
            <ArrowRightIcon className="size-4" />
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}
