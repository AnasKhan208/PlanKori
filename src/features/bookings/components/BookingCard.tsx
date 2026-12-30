'use client';

import { useState } from 'react';
import {
  ArrowRightIcon,
  CalendarCheck2Icon,
  CalendarDaysIcon,
  ClockIcon,
  CreditCardIcon,
  InfoIcon,
  MapPinIcon,
  ReceiptIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { BookingStatusBadge } from '@/features/bookings/components/BookingStatusBadge';
import { DeliveryActions } from '@/features/bookings/components/DeliveryActions';
import type { BookingListItem } from '@/features/bookings/queries';
import type { MilestoneCardData } from '@/features/payments/components/MilestoneCard';
import { MilestoneScheduleList } from '@/features/payments/components/MilestoneScheduleList';
import { PayMilestoneDialog } from '@/features/payments/components/PayMilestoneDialog';
import { Link } from '@/i18n/navigation';
import {
  getNextPayableMilestoneId,
  isTrack2ContractFundable,
  type AvailableGateways,
  type PayoutMode,
} from '@/lib/payments/helpers';
import {
  canVendorStartDeliveryInDhaka,
  formatDhakaDate,
} from '@/lib/utils/date';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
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
  availableGateways?: AvailableGateways;
  payoutMode?: PayoutMode;
}

export function BookingCard({
  booking,
  perspective,
  showMilestones = false,
  showActions = false,
  availableGateways = { sslcommerz: false, bkash: false },
  payoutMode = 'sandbox_auto',
}: BookingCardProps) {
  const locale = useLocale();
  const t = useTranslations('bookings.card');
  const tPay = useTranslations('payments.milestones');
  const [payOpen, setPayOpen] = useState(false);

  const contractFundable = isTrack2ContractFundable(booking.status);
  const nextPayableId =
    perspective === 'company'
      ? getNextPayableMilestoneId(booking.milestones, contractFundable)
      : null;
  const nextPayableMilestone = nextPayableId
    ? (booking.milestones.find((m) => m.id === nextPayableId) ?? null)
    : null;
  const isDateLocked =
    booking.status === 'confirmed' ||
    booking.status === 'in_delivery' ||
    booking.status === 'delivered' ||
    booking.status === 'completed';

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

        {isDateLocked && (
          <Alert
            data-testid="booking-card-date-locked"
            className="border-emerald-600/35 bg-emerald-50/60 text-foreground"
          >
            <CalendarCheck2Icon className="size-4 text-emerald-700" />
            <AlertDescription className="text-xs font-medium text-emerald-900">
              {t('dateLockedBanner')}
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
            <MilestoneScheduleList
              milestones={booking.milestones as MilestoneCardData[]}
              perspective={perspective}
              track="company_to_vendor"
              contractFundable={contractFundable}
              bookingStatus={booking.status}
              payoutMode={payoutMode}
              availableGateways={availableGateways}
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
              milestoneStatuses={booking.milestones.map((m) => m.status)}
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

          <div className="flex flex-wrap items-center gap-2">
            {perspective === 'company' && nextPayableMilestone && (
              <Button
                type="button"
                size="sm"
                onClick={() => setPayOpen(true)}
                data-testid={`booking-card-pay-btn-${booking.id}`}
                className="min-h-11 gap-1.5 px-4 text-xs font-semibold sm:text-sm"
              >
                <CreditCardIcon className="size-4" />
                <span>
                  {nextPayableMilestone.sequenceOrder === 1
                    ? tPay('payAdvanceButton')
                    : tPay('payMilestoneButton')}
                </span>
              </Button>
            )}

            <Link
              href={detailHref}
              data-testid={`view-booking-detail-${booking.id}`}
              className={cn(
                buttonVariants({
                  variant:
                    perspective === 'company' && nextPayableMilestone
                      ? 'outline'
                      : 'default',
                  size: 'sm',
                }),
                'min-h-11 gap-1.5 px-4 text-xs font-semibold sm:text-sm'
              )}
            >
              <span>{t('viewDetailsCta')}</span>
              <ArrowRightIcon className="size-4" />
            </Link>
          </div>
        </div>
      </CardContent>

      {perspective === 'company' && nextPayableMilestone && (
        <PayMilestoneDialog
          open={payOpen}
          onOpenChange={setPayOpen}
          milestone={{
            id: nextPayableMilestone.id,
            title: nextPayableMilestone.title,
            sequenceOrder: nextPayableMilestone.sequenceOrder,
            grossAmount: nextPayableMilestone.grossAmount,
            track: 'company_to_vendor',
          }}
          availableGateways={availableGateways}
        />
      )}
    </Card>
  );
}
