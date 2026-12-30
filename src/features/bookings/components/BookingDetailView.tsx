'use client';

import {
  ArrowLeftIcon,
  CalendarCheck2Icon,
  CalendarClockIcon,
  CalendarDaysIcon,
  ExternalLinkIcon,
  FileTextIcon,
  InfoIcon,
  ListChecksIcon,
  MapPinIcon,
  ReceiptIcon,
  UsersIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import {
  BookingStatusBadge,
  TaskStatusBadge,
} from '@/features/bookings/components/BookingStatusBadge';
import { BookingTimeline } from '@/features/bookings/components/BookingTimeline';
import { DeliveryActions } from '@/features/bookings/components/DeliveryActions';
import { TaskStatusControl } from '@/features/bookings/components/TaskStatusControl';
import type { BookingDetailData } from '@/features/bookings/queries';
import { Link } from '@/i18n/navigation';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDate, formatDhakaDateTime } from '@/lib/utils/date';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { CancellationOutcomeCard } from '@/features/payments/components/CancellationOutcomeCard';
import type { MilestoneCardData } from '@/features/payments/components/MilestoneCard';
import { MilestoneScheduleList } from '@/features/payments/components/MilestoneScheduleList';
import type { ContractSettlementLinkItem } from '@/features/payments/queries';
import { OpenChatButton } from '@/features/chat/components/OpenChatButton';
import {
  isTrack2ContractFundable,
  type AvailableGateways,
  type PayoutMode,
} from '@/lib/payments/helpers';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface BookingDetailViewProps {
  detail: BookingDetailData;
  perspective: 'company' | 'vendor';
  conversationId?: string | null;
  availableGateways?: AvailableGateways;
  payoutMode?: PayoutMode;
  currentUserId?: string;
  settlementLinks?: readonly ContractSettlementLinkItem[];
}

export function BookingDetailView({
  detail,
  perspective,
  conversationId,
  availableGateways = { sslcommerz: false, bkash: false },
  payoutMode = 'sandbox_auto',
  currentUserId,
  settlementLinks = [],
}: BookingDetailViewProps) {
  const locale = useLocale();
  const t = useTranslations('bookings.detail');
  const { booking, lineItems, tasks, canStartDeliveryWindow } = detail;

  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const backHref =
    perspective === 'company' ? '/company/bookings' : '/vendor/bookings';
  const categoryLabel =
    locale === 'bn' ? booking.categoryNameBn : booking.categoryNameEn;

  const counterpartyName =
    perspective === 'company'
      ? booking.vendor?.businessName
      : booking.company?.companyName;
  const counterpartyHref =
    perspective === 'company'
      ? booking.vendor?.slug
        ? `/vendors/${booking.vendor.slug}`
        : null
      : booking.company?.slug
        ? `/companies/${booking.company.slug}`
        : null;

  return (
    <div data-testid={`booking-detail-${perspective}`} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href={backHref}
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'sm' }),
            'min-h-11 gap-1.5 px-3 text-xs font-semibold sm:text-sm'
          )}
        >
          <ArrowLeftIcon className="size-4" />
          <span>{t('backToList')}</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          {conversationId && <OpenChatButton conversationId={conversationId} />}
          {perspective === 'company' && (
            <Link
              href={`/company/events/${booking.eventId}?tab=bookings`}
              className={cn(
                buttonVariants({ variant: 'outline', size: 'sm' }),
                'min-h-11 px-3 text-xs font-semibold sm:text-sm'
              )}
            >
              {t('openEventWorkspace')}
            </Link>
          )}
        </div>
      </div>

      {/* Header Card */}
      <Card className="border-border bg-card shadow-xs">
        <CardHeader className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">{categoryLabel}</Badge>
              <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-primary sm:text-sm">
                <ReceiptIcon className="size-3.5" />
                <span data-testid="detail-booking-reference">
                  {booking.bookingReference}
                </span>
              </span>
            </div>
            <BookingStatusBadge status={booking.status} />
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1">
              <h1 className="text-xl font-extrabold tracking-tight text-foreground sm:text-2xl">
                {booking.rfqTitle}
              </h1>
              {counterpartyName && (
                <p className="text-xs text-muted-foreground sm:text-sm">
                  {perspective === 'company'
                    ? t('vendorPartyLabel')
                    : t('companyPartyLabel')}{' '}
                  {counterpartyHref ? (
                    <Link
                      href={counterpartyHref}
                      className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                    >
                      <span>{counterpartyName}</span>
                      <ExternalLinkIcon className="size-3" />
                    </Link>
                  ) : (
                    <span className="font-semibold text-foreground">
                      {counterpartyName}
                    </span>
                  )}
                </p>
              )}
              {booking.eventTitle && (
                <p className="text-xs text-muted-foreground">
                  {t('eventLabel')}: {booking.eventTitle}
                </p>
              )}
            </div>

            <div className="shrink-0 text-left sm:text-right">
              <p className="text-[11px] font-medium text-muted-foreground">
                {t('agreedAmountLabel')}
              </p>
              <CurrencyDisplay
                amount={booking.agreedAmount}
                showDecimals={true}
                className="text-xl font-extrabold text-primary"
              />
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-5">
          {booking.status === 'pending_advance' && (
            <Alert
              data-testid="detail-pending-advance-banner"
              className="border-marigold/50 bg-marigold-tint/45 text-foreground"
            >
              <InfoIcon className="size-4 text-accent-foreground" />
              <AlertDescription className="text-xs font-medium sm:text-sm">
                {t('pendingAdvanceBanner')}
              </AlertDescription>
            </Alert>
          )}

          {(booking.status === 'confirmed' ||
            booking.status === 'in_delivery' ||
            booking.status === 'delivered' ||
            booking.status === 'completed') && (
            <Alert
              data-testid="detail-date-locked-banner"
              className="border-emerald-600/35 bg-emerald-50/60 text-foreground"
            >
              <CalendarCheck2Icon className="size-4 text-emerald-700" />
              <AlertDescription className="text-xs font-medium text-emerald-900 sm:text-sm">
                {t('dateLockedBanner')}
              </AlertDescription>
            </Alert>
          )}

          {booking.status === 'cancelled' && (
            <CancellationOutcomeCard
              entityType="booking"
              cancelledByLabel={
                currentUserId && booking.cancelledBy === currentUserId
                  ? t('cancelledByYou')
                  : (counterpartyName ?? t('cancelledByCounterparty'))
              }
              cancelledAt={booking.cancelledAt}
              cancellationReason={booking.cancellationReason}
              milestones={booking.milestones}
              settlementLinks={settlementLinks}
              showCommission={perspective === 'vendor'}
            />
          )}

          <BookingTimeline
            status={booking.status}
            createdAt={booking.createdAt}
            confirmedAt={booking.confirmedAt}
            deliveredAt={booking.deliveredAt}
            completedAt={booking.completedAt}
            cancelledAt={booking.cancelledAt}
          />

          <div className="border-t border-border pt-4">
            <DeliveryActions
              bookingId={booking.id}
              bookingReference={booking.bookingReference}
              perspective={perspective}
              status={booking.status}
              serviceDate={booking.serviceDate}
              canStartDeliveryWindow={canStartDeliveryWindow}
              hasDisputedMilestone={booking.hasDisputedMilestone}
              milestoneStatuses={booking.milestones.map((m) => m.status)}
            />
          </div>
        </CardContent>
      </Card>

      {/* Logistics & Delivery Note */}
      <Card className="border-border bg-card shadow-xs">
        <CardHeader>
          <CardTitle className="text-base font-bold sm:text-lg">
            {t('logisticsTitle')}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-border bg-muted/35 p-3.5">
              <p className="text-xs text-muted-foreground">
                {t('serviceDateLabel')}
              </p>
              <p className="mt-1 flex items-center gap-1.5 font-mono text-sm font-bold text-foreground">
                <CalendarDaysIcon className="size-4 text-primary" />
                <span>
                  {formatDhakaDate(booking.serviceDate, locale)}
                  {booking.serviceEndDate
                    ? ` – ${formatDhakaDate(booking.serviceEndDate, locale)}`
                    : ''}
                </span>
              </p>
            </div>

            <div className="rounded-xl border border-border bg-muted/35 p-3.5">
              <p className="text-xs text-muted-foreground">
                {t('guestCountLabel')}
              </p>
              <p className="mt-1 flex items-center gap-1.5 font-mono text-sm font-bold text-foreground">
                <UsersIcon className="size-4 text-primary" />
                <span>{fmtNum(detail.guestOrUnitCount)}</span>
              </p>
            </div>

            <div className="rounded-xl border border-border bg-muted/35 p-3.5">
              <p className="text-xs text-muted-foreground">
                {t('deliveryAddressLabel')}
              </p>
              <p
                data-testid="detail-delivery-address"
                className="mt-1 flex items-start gap-1.5 text-xs font-semibold text-foreground sm:text-sm"
              >
                <MapPinIcon className="mt-0.5 size-4 shrink-0 text-primary" />
                <span>{booking.deliveryAddress}</span>
              </p>
            </div>
          </div>

          {booking.specialInstructions && (
            <div className="rounded-xl border border-border bg-muted/25 p-3.5 text-xs sm:text-sm">
              <p className="font-bold text-foreground">
                {t('specialInstructionsLabel')}
              </p>
              <p className="mt-1 whitespace-pre-line text-muted-foreground">
                {booking.specialInstructions}
              </p>
            </div>
          )}

          {booking.deliveryNote && (
            <div
              data-testid="booking-delivery-note"
              className="rounded-xl border border-emerald-600/30 bg-emerald-50/40 p-3.5 text-xs sm:text-sm"
            >
              <p className="font-bold text-foreground">
                {t('deliveryNoteLabel')}
              </p>
              <p className="mt-1 whitespace-pre-line text-foreground/90">
                {booking.deliveryNote}
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Track 2 Escrow Milestone Schedule */}
      <Card className="border-border bg-card shadow-xs">
        <CardHeader>
          <CardTitle className="text-base font-bold sm:text-lg">
            {t('scheduleTitle')}
          </CardTitle>
          <CardDescription>
            {perspective === 'vendor'
              ? t('vendorScheduleDesc')
              : t('companyScheduleDesc')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <MilestoneScheduleList
            milestones={booking.milestones as MilestoneCardData[]}
            perspective={perspective}
            track="company_to_vendor"
            contractFundable={isTrack2ContractFundable(booking.status)}
            bookingStatus={booking.status}
            payoutMode={payoutMode}
            availableGateways={availableGateways}
            conversationId={conversationId}
          />
        </CardContent>
      </Card>

      {/* Agreed Line Items & Terms */}
      <Card className="border-border bg-card shadow-xs">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base font-bold sm:text-lg">
            <FileTextIcon className="size-5 text-primary" />
            <span>{t('termsAndItemsTitle')}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {lineItems.length > 0 && (
            <div className="divide-y divide-border rounded-xl border border-border">
              {lineItems.map((item, idx) => (
                <div
                  key={`${item.title}-${idx}`}
                  className="flex flex-col gap-1 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-0.5">
                    <p className="text-sm font-bold text-foreground">
                      {item.title}
                    </p>
                    {item.description && (
                      <p className="text-xs text-muted-foreground">
                        {item.description}
                      </p>
                    )}
                    <p className="font-mono text-xs text-muted-foreground">
                      {fmtNum(item.quantity)} ×{' '}
                      <CurrencyDisplay amount={item.unit_price} />
                    </p>
                  </div>
                  <CurrencyDisplay
                    amount={item.quantity * item.unit_price}
                    showDecimals={true}
                    className="font-mono text-sm font-extrabold text-foreground"
                  />
                </div>
              ))}
            </div>
          )}

          {(detail.inclusions || detail.exclusions || detail.termsAndConditions) && (
            <div className="grid gap-3 sm:grid-cols-3">
              {detail.inclusions && (
                <div className="rounded-xl border border-border bg-muted/25 p-3 text-xs">
                  <p className="font-bold text-foreground">
                    {t('inclusionsLabel')}
                  </p>
                  <p className="mt-1 whitespace-pre-line text-muted-foreground">
                    {detail.inclusions}
                  </p>
                </div>
              )}
              {detail.exclusions && (
                <div className="rounded-xl border border-border bg-muted/25 p-3 text-xs">
                  <p className="font-bold text-foreground">
                    {t('exclusionsLabel')}
                  </p>
                  <p className="mt-1 whitespace-pre-line text-muted-foreground">
                    {detail.exclusions}
                  </p>
                </div>
              )}
              {detail.termsAndConditions && (
                <div className="rounded-xl border border-border bg-muted/25 p-3 text-xs">
                  <p className="font-bold text-foreground">{t('termsLabel')}</p>
                  <p className="mt-1 whitespace-pre-line text-muted-foreground">
                    {detail.termsAndConditions}
                  </p>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Linked Execution Tasks */}
      <Card
        data-testid="booking-linked-tasks-section"
        className="border-border bg-card shadow-xs"
      >
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base font-bold sm:text-lg">
              <ListChecksIcon className="size-5 text-primary" />
              <span>{t('linkedTasksTitle')}</span>
            </CardTitle>
            <CardDescription>{t('linkedTasksDesc')}</CardDescription>
          </div>
          {perspective === 'company' && (
            <Link
              href={`/company/events/${booking.eventId}?tab=checklist`}
              className={cn(
                buttonVariants({ variant: 'outline', size: 'sm' }),
                'min-h-11 px-3 text-xs font-semibold'
              )}
            >
              {t('manageEventChecklistCta')}
            </Link>
          )}
        </CardHeader>
        <CardContent>
          {tasks.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border bg-muted/20 p-6 text-center text-xs text-muted-foreground sm:text-sm">
              {t('linkedTasksEmpty')}
            </p>
          ) : (
            <div className="space-y-3">
              {tasks.map((task) => (
                <div
                  key={task.id}
                  data-testid={`booking-task-row-${task.id}`}
                  className="flex flex-col gap-3 rounded-xl border border-border bg-background/70 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <TaskStatusBadge status={task.status} />
                      <p className="text-sm font-bold text-foreground">
                        {task.title}
                      </p>
                    </div>
                    {task.description && (
                      <p className="text-xs text-muted-foreground">
                        {task.description}
                      </p>
                    )}
                    {task.dueAt && (
                      <p className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
                        <CalendarClockIcon className="size-3 text-primary" />
                        <span>{formatDhakaDateTime(task.dueAt, locale)}</span>
                      </p>
                    )}
                  </div>

                  {booking.status !== 'cancelled' && (
                    <TaskStatusControl
                      taskId={task.id}
                      currentStatus={task.status}
                      role={perspective}
                    />
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
