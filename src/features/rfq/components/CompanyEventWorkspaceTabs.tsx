'use client';

import { useState } from 'react';
import {
  AlertTriangleIcon,
  BanIcon,
  CalendarDaysIcon,
  ClockIcon,
  FolderKanbanIcon,
  MapPinIcon,
  SearchIcon,
  UsersIcon,
  WalletIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { BookingCard } from '@/features/bookings/components/BookingCard';
import { ChecklistBuilder } from '@/features/bookings/components/ChecklistBuilder';
import { EventCompletionPanel } from '@/features/bookings/components/EventCompletionPanel';
import type { CompanyEventExecutionData } from '@/features/bookings/queries';
import { EventDetailAttachmentsSection } from '@/features/events/components/EventDetailAttachmentsSection';
import { EventStatusBadge } from '@/features/events/components/EventStatusBadge';
import { BookingSummaryCard } from '@/features/rfq/components/BookingSummaryCard';
import { RfqCard } from '@/features/rfq/components/RfqCard';
import { CompanyRfqQuotaSection } from '@/features/rfq/components/RfqQuotaSections';
import { VendorDirectoryPickerSheet } from '@/features/rfq/components/VendorDirectoryPickerSheet';
import type { CompanyAwardedEventDetail } from '@/features/rfq/queries';
import {
  getDistrictLabel,
  getDivisionLabel,
} from '@/lib/constants/bd-locations';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDate, normalizeTimeToHHMM } from '@/lib/utils/date';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { CancellationDialog } from '@/features/payments/components/CancellationDialog';
import { CancellationOutcomeCard } from '@/features/payments/components/CancellationOutcomeCard';
import type { MilestoneCardData } from '@/features/payments/components/MilestoneCard';
import { MilestoneScheduleList } from '@/features/payments/components/MilestoneScheduleList';
import type { ContractSettlementLinkItem } from '@/features/payments/queries';
import {
  evaluateCancellationEligibility,
  type AvailableGateways,
  type PayoutMode,
} from '@/lib/payments/helpers';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface CompanyEventWorkspaceTabsProps {
  detail: CompanyAwardedEventDetail;
  execution: CompanyEventExecutionData;
  initialTab?: 'overview' | 'sourcing' | 'checklist' | 'bookings';
  availableGateways?: AvailableGateways;
  payoutMode?: PayoutMode;
  conversationId?: string | null;
  currentUserId?: string;
  settlementLinks?: readonly ContractSettlementLinkItem[];
}

export function CompanyEventWorkspaceTabs({
  detail,
  execution,
  initialTab = 'sourcing',
  availableGateways = { sslcommerz: false, bkash: false },
  payoutMode = 'sandbox_auto',
  conversationId = null,
  currentUserId,
  settlementLinks = [],
}: CompanyEventWorkspaceTabsProps) {
  const locale = useLocale();
  const t = useTranslations('rfq.eventWorkspace');
  const tBkg = useTranslations('bookings.eventTabs');
  const tBlocks = useTranslations('cancellation.blocked');
  const tCancel = useTranslations('cancellation.companyWorkspace');
  const [activeTab, setActiveTab] = useState<
    'overview' | 'sourcing' | 'checklist' | 'bookings'
  >(initialTab);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);

  const {
    event,
    attachments,
    track1Milestones,
    rfqsByCategory,
    bookings,
    costSummary,
    quota,
    vendorCategories,
  } = detail;

  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const categoryName =
    locale === 'bn' ? event.categoryNameBn : event.categoryNameEn;
  const startTimeFormatted = normalizeTimeToHHMM(event.startTime);
  const canSource =
    event.status === 'awarded' || event.status === 'in_progress';

  const withdrawEligibility = canSource
    ? evaluateCancellationEligibility({
        targetType: 'company_withdrawal',
        actorRole: 'company',
        status: event.status,
        targetDateYmd: event.eventDate,
        milestoneStatuses: track1Milestones.map((m) => m.status),
        cascadedBookingMilestoneStatuses: execution.bookings.flatMap((bk) =>
          bk.milestones.map((m) => m.status)
        ),
      })
    : null;

  const withdrawBlockedLabel = (() => {
    const first = withdrawEligibility?.blockedReasons[0];
    if (first === 'on_or_after_target_date') {
      return tBlocks('onOrAfterTargetDate');
    }
    if (first === 'pending_release') {
      return tBlocks('pendingRelease');
    }
    if (first === 'disputed_milestone') {
      return tBlocks('disputedMilestone');
    }
    return tBlocks('invalidStatus');
  })();

  const cancelledByLabel =
    currentUserId && event.cancelledBy === currentUserId
      ? tCancel('cancelledByYou')
      : tCancel('cancelledByHost');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold tracking-wide text-primary uppercase">
              {categoryName}
            </span>
            <EventStatusBadge status={event.status} />
          </div>
          {canSource && withdrawEligibility?.canCancel && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="open-withdraw-event-dialog"
              onClick={() => setWithdrawOpen(true)}
              className="min-h-11 gap-1.5 border-destructive/40 px-3 text-xs font-semibold text-destructive hover:bg-destructive/10"
            >
              <BanIcon className="size-4" />
              <span>{tCancel('withdrawButton')}</span>
            </Button>
          )}
        </div>

        {canSource && withdrawEligibility && !withdrawEligibility.canCancel && (
          <Alert
            variant="destructive"
            data-testid="withdraw-blocked-reason"
            className="border-destructive/40 bg-destructive/5"
          >
            <AlertTriangleIcon className="size-4 shrink-0" />
            <AlertDescription className="text-xs">
              {withdrawBlockedLabel}
            </AlertDescription>
          </Alert>
        )}

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="text-xl font-extrabold tracking-tight text-foreground sm:text-2xl">
            {event.title}
          </h1>
          {event.agreedTotalAmount !== null && (
            <div className="shrink-0">
              <p className="text-[11px] font-medium text-muted-foreground">
                {t('awardTotalLabel')}
              </p>
              <CurrencyDisplay
                amount={event.agreedTotalAmount}
                className="text-lg font-extrabold text-primary"
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground sm:text-sm">
          <span className="inline-flex items-center gap-1.5">
            <CalendarDaysIcon className="size-4 text-primary" />
            <span className="font-mono">
              {formatDhakaDate(event.eventDate, locale)}
              {event.eventEndDate
                ? ` – ${formatDhakaDate(event.eventEndDate, locale)}`
                : ''}
            </span>
          </span>
          {startTimeFormatted && (
            <span className="inline-flex items-center gap-1.5">
              <ClockIcon className="size-4 text-primary" />
              <span className="font-mono">{startTimeFormatted}</span>
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <MapPinIcon className="size-4 text-primary" />
            <span>
              {event.venueName ? `${event.venueName}, ` : ''}
              {getDistrictLabel(event.district, locale)},{' '}
              {getDivisionLabel(event.division, locale)}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <UsersIcon className="size-4 text-primary" />
            <span className="font-mono">
              {t('guestsCount', { count: fmtNum(event.guestCount) })}
            </span>
          </span>
        </div>

        {/* Workspace Tab Switcher */}
        <div
          role="tablist"
          aria-label={t('tabsAriaLabel')}
          className="flex flex-wrap gap-2 border-t border-border pt-4"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'overview'}
            data-testid="tab-overview"
            onClick={() => setActiveTab('overview')}
            className={cn(
              'min-h-11 rounded-lg px-4 text-xs font-semibold transition-colors sm:text-sm',
              activeTab === 'overview'
                ? 'bg-primary text-primary-foreground'
                : 'border border-border bg-background text-foreground hover:bg-muted'
            )}
          >
            {t('overviewTab')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'sourcing'}
            data-testid="tab-sourcing"
            onClick={() => setActiveTab('sourcing')}
            className={cn(
              'min-h-11 rounded-lg px-4 text-xs font-semibold transition-colors sm:text-sm',
              activeTab === 'sourcing'
                ? 'bg-primary text-primary-foreground'
                : 'border border-border bg-background text-foreground hover:bg-muted'
            )}
          >
            {t('sourcingTab', { count: fmtNum(event.rfqCount) })}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'checklist'}
            data-testid="tab-checklist"
            onClick={() => setActiveTab('checklist')}
            className={cn(
              'min-h-11 rounded-lg px-4 text-xs font-semibold transition-colors sm:text-sm',
              activeTab === 'checklist'
                ? 'bg-primary text-primary-foreground'
                : 'border border-border bg-background text-foreground hover:bg-muted'
            )}
          >
            {tBkg('checklistTab', {
              count: fmtNum(execution.allProgress.totalCount),
            })}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'bookings'}
            data-testid="tab-bookings"
            onClick={() => setActiveTab('bookings')}
            className={cn(
              'min-h-11 rounded-lg px-4 text-xs font-semibold transition-colors sm:text-sm',
              activeTab === 'bookings'
                ? 'bg-primary text-primary-foreground'
                : 'border border-border bg-background text-foreground hover:bg-muted'
            )}
          >
            {tBkg('bookingsTab', {
              count: fmtNum(execution.bookings.length),
            })}
          </button>
        </div>
      </div>

      {event.status === 'cancelled' && (
        <CancellationOutcomeCard
          entityType="event"
          cancelledByLabel={cancelledByLabel}
          cancelledAt={event.cancelledAt}
          cancellationReason={event.cancellationReason}
          milestones={track1Milestones}
          settlementLinks={settlementLinks}
          showCommission={true}
        />
      )}

      {activeTab === 'overview' ? (
        <div className="space-y-6">
          <Card className="border-border bg-card shadow-xs">
            <CardHeader>
              <CardTitle className="text-base font-bold sm:text-lg">
                {t('briefTitle')}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="whitespace-pre-line text-sm leading-relaxed text-foreground/90">
                {event.description}
              </p>

              {event.addressLine && (
                <div className="rounded-xl border border-border bg-muted/35 p-3.5 text-xs sm:text-sm">
                  <p className="font-semibold text-foreground">
                    {t('venueAddressLabel')}
                  </p>
                  <p className="mt-1 text-muted-foreground">
                    {event.addressLine}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="border-border bg-card shadow-xs">
            <CardHeader>
              <CardTitle className="text-base font-bold sm:text-lg">
                {t('attachmentsTitle')}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <EventDetailAttachmentsSection
                eventId={event.id}
                canModify={false}
                attachments={attachments}
              />
            </CardContent>
          </Card>

          <Card className="border-border bg-card shadow-xs">
            <CardHeader>
              <CardTitle className="text-base font-bold sm:text-lg">
                {t('track1MilestonesTitle')}
              </CardTitle>
              <CardDescription>{t('track1MilestonesDesc')}</CardDescription>
            </CardHeader>
            <CardContent>
              <MilestoneScheduleList
                milestones={track1Milestones as MilestoneCardData[]}
                perspective="company"
                track="host_to_company"
                contractFundable={false}
                eventStatus={event.status}
                eventReadyForCompletionAt={event.readyForCompletionAt}
                payoutMode={payoutMode}
                conversationId={conversationId}
              />
            </CardContent>
          </Card>
        </div>
      ) : activeTab === 'checklist' ? (
        <ChecklistBuilder
          eventId={event.id}
          eventStatus={event.status}
          initialTasks={execution.tasks}
          bookings={execution.bookings}
          assignees={execution.assignees}
          initialAllProgress={execution.allProgress}
          initialHostVisibleProgress={execution.hostVisibleProgress}
        />
      ) : activeTab === 'bookings' ? (
        <div data-testid="event-bookings-tab-panel" className="space-y-6">
          {event.status === 'in_progress' && (
            <EventCompletionPanel
              eventId={event.id}
              role="company"
              readiness={execution.readiness}
              readyForCompletionAt={event.readyForCompletionAt}
            />
          )}

          {execution.bookings.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-muted/20 p-10 text-center">
              <div className="space-y-1">
                <h2 className="text-base font-bold text-foreground">
                  {tBkg('emptyBookingsTitle')}
                </h2>
                <p className="max-w-md text-xs text-muted-foreground sm:text-sm">
                  {tBkg('emptyBookingsBody')}
                </p>
              </div>
              <Button
                type="button"
                onClick={() => setActiveTab('sourcing')}
                className="min-h-11 px-5 font-semibold"
              >
                {tBkg('goToSourcingCta')}
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              {execution.bookings.map((bk) => (
                <BookingCard
                  key={bk.id}
                  booking={bk}
                  perspective="company"
                  showMilestones={true}
                  showActions={true}
                  availableGateways={availableGateways}
                  payoutMode={payoutMode}
                />
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          <CompanyRfqQuotaSection quota={quota} />

          {/* Cost Summary vs Host Award */}
          <Card
            data-testid="sourcing-cost-summary"
            className="border-border bg-card shadow-xs"
          >
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-base font-bold sm:text-lg">
                  <WalletIcon className="size-5 text-primary" />
                  <span>{t('costSummaryTitle')}</span>
                </CardTitle>
                <CardDescription>{t('costSummaryDesc')}</CardDescription>
              </div>

              {canSource && (
                <Button
                  type="button"
                  data-testid="find-vendors-btn"
                  onClick={() => setPickerOpen(true)}
                  className="min-h-11 w-full gap-1.5 px-4 font-semibold sm:w-auto"
                >
                  <SearchIcon className="size-4" />
                  <span>{t('findVendorsButton')}</span>
                </Button>
              )}
            </CardHeader>

            <CardContent>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-border bg-muted/35 p-3.5">
                  <p className="text-xs font-medium text-muted-foreground">
                    {t('awardBudgetLabel')}
                  </p>
                  <CurrencyDisplay
                    amount={costSummary.awardTotal}
                    showDecimals={true}
                    data-testid="cost-award-total"
                    className="mt-1 text-base font-extrabold text-foreground"
                  />
                </div>

                <div className="rounded-xl border border-border bg-muted/35 p-3.5">
                  <p className="text-xs font-medium text-muted-foreground">
                    {t('acceptedVendorsLabel')}
                  </p>
                  <CurrencyDisplay
                    amount={costSummary.acceptedVendorTotal}
                    showDecimals={true}
                    data-testid="cost-accepted-total"
                    className="mt-1 text-base font-extrabold text-primary"
                  />
                </div>

                <div className="rounded-xl border border-border bg-muted/35 p-3.5">
                  <p className="text-xs font-medium text-muted-foreground">
                    {t('remainingMarginLabel')}
                  </p>
                  <CurrencyDisplay
                    amount={costSummary.remainingMargin}
                    showDecimals={true}
                    data-testid="cost-remaining-margin"
                    className={cn(
                      'mt-1 text-base font-extrabold',
                      costSummary.remainingMargin >= 0
                        ? 'text-emerald-700'
                        : 'text-destructive'
                    )}
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Created Bookings */}
          {bookings.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-base font-bold text-foreground sm:text-lg">
                {t('bookingsSectionTitle', { count: fmtNum(bookings.length) })}
              </h2>
              <div className="space-y-4">
                {bookings.map((bk) => (
                  <BookingSummaryCard
                    key={bk.id}
                    booking={bk}
                    perspective="company"
                    counterpartyName={bk.vendor?.businessName}
                    categoryLabel={
                      locale === 'bn' ? bk.categoryNameBn : bk.categoryNameEn
                    }
                    availableGateways={availableGateways}
                  />
                ))}
              </div>
            </div>
          )}

          {/* RFQs Grouped by Vendor Category */}
          {rfqsByCategory.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-muted/20 p-10 text-center">
              <div className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                <FolderKanbanIcon className="size-6" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-bold text-foreground">
                  {t('emptyRfqsTitle')}
                </h2>
                <p className="max-w-md text-xs text-muted-foreground sm:text-sm">
                  {t('emptyRfqsBody')}
                </p>
              </div>
              {canSource && (
                <Button
                  type="button"
                  onClick={() => setPickerOpen(true)}
                  className="min-h-11 gap-1.5 px-5 font-semibold"
                >
                  <SearchIcon className="size-4" />
                  <span>{t('findVendorsButton')}</span>
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-6">
              {rfqsByCategory.map((group) => (
                <div
                  key={group.category.id}
                  data-testid={`rfq-category-group-${group.category.slug}`}
                  className="space-y-3"
                >
                  <div className="flex items-center justify-between border-b border-border pb-2">
                    <h2 className="text-base font-bold text-foreground">
                      {locale === 'bn'
                        ? group.category.name_bn
                        : group.category.name_en}
                    </h2>
                    <span className="font-mono text-xs font-semibold text-muted-foreground">
                      {fmtNum(group.rfqs.length)}
                    </span>
                  </div>

                  <div className="grid gap-4 md:grid-cols-2">
                    {group.rfqs.map((rfq) => (
                      <RfqCard
                        key={rfq.id}
                        rfq={rfq}
                        perspective="company"
                        href={`/company/rfqs/${rfq.id}`}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <VendorDirectoryPickerSheet
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        event={{
          id: event.id,
          title: event.title,
          eventDate: event.eventDate,
          eventEndDate: event.eventEndDate,
          division: event.division,
          district: event.district,
          venueName: event.venueName,
          guestCount: event.guestCount,
        }}
        categories={vendorCategories}
        quota={quota}
      />

      <CancellationDialog
        open={withdrawOpen}
        onOpenChange={setWithdrawOpen}
        targetType="company_withdrawal"
        targetId={event.id}
        targetLabel={event.title}
      />
    </div>
  );
}
