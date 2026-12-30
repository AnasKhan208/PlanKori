import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  ArrowLeftIcon,
  AwardIcon,
  CalendarDaysIcon,
  ClockIcon,
  ExternalLinkIcon,
  GavelIcon,
  LockIcon,
  MapPinIcon,
  ShieldCheckIcon,
  StarIcon,
  UsersIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { EventCompletionPanel } from '@/features/bookings/components/EventCompletionPanel';
import { HostProgressSection } from '@/features/bookings/components/HostProgressSection';
import { getHostEventProgress } from '@/features/bookings/queries';
import { OpenChatButton } from '@/features/chat/components/OpenChatButton';
import { getHostEventConversationMap } from '@/features/chat/queries';
import { EventDetailActions } from '@/features/events/components/EventDetailActions';
import { EventDetailAttachmentsSection } from '@/features/events/components/EventDetailAttachmentsSection';
import { EventStatusBadge } from '@/features/events/components/EventStatusBadge';
import { InvitationList } from '@/features/events/components/InvitationList';
import {
  getHostEventDetail,
  getHostMonthlyQuotaSummary,
} from '@/features/events/queries';
import { Link } from '@/i18n/navigation';
import {
  getDistrictLabel,
  getDivisionLabel,
} from '@/lib/constants/bd-locations';
import {
  canHostEditEventContent,
  evaluateEventCompletionReadiness,
} from '@/lib/constants/state-transitions';
import { toBengaliDigits } from '@/lib/utils/currency';
import {
  formatDhakaDate,
  formatDhakaDateTime,
  hasEventDatePassedInDhaka,
  normalizeTimeToHHMM,
} from '@/lib/utils/date';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { getAvailableGateways } from '@/features/payments/actions';
import {
  getContractSettlementLinks,
  getPayoutMode,
} from '@/features/payments/queries';
import { CancellationOutcomeCard } from '@/features/payments/components/CancellationOutcomeCard';
import { MilestoneScheduleList } from '@/features/payments/components/MilestoneScheduleList';
import type { MilestoneCardData } from '@/features/payments/components/MilestoneCard';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface HostEventDetailPageProps {
  params: Promise<{
    id: string;
  }>;
}

export async function generateMetadata({
  params,
}: HostEventDetailPageProps): Promise<Metadata> {
  const { id } = await params;
  const session = await requireRoleProfile('host');
  const [t, event] = await Promise.all([
    getTranslations('events.detail'),
    getHostEventDetail(session.userId, id),
  ]);
  if (!event) {
    return { title: t('metaTitle') };
  }
  return { title: `${event.title} | PlanKori` };
}

export default async function HostEventDetailPage({
  params,
}: HostEventDetailPageProps) {
  const { id } = await params;
  const session = await requireRoleProfile('host');

  const [locale, t, event, quota, availableGateways, payoutMode] =
    await Promise.all([
      getLocale(),
      getTranslations('events.detail'),
      getHostEventDetail(session.userId, id),
      getHostMonthlyQuotaSummary(session.userId),
      getAvailableGateways(),
      getPayoutMode(),
    ]);

  if (!event) {
    notFound();
  }

  const showHostProgress =
    event.status === 'awarded' ||
    event.status === 'in_progress' ||
    event.status === 'completed' ||
    event.status === 'disputed';

  const isPostAwardCancelled =
    event.status === 'cancelled' && event.milestones.length > 0;

  const [hostProgress, awardedConversationMap, settlementLinks] =
    await Promise.all([
      showHostProgress ? getHostEventProgress(event.id) : Promise.resolve(null),
      (showHostProgress || isPostAwardCancelled) && event.awardedCompany?.id
        ? getHostEventConversationMap(event.id)
        : Promise.resolve({} as Record<string, string>),
      isPostAwardCancelled
        ? getContractSettlementLinks(event.milestones.map((m) => m.id))
        : Promise.resolve([]),
    ]);

  const awardedConversationId = event.awardedCompany?.id
    ? (awardedConversationMap[event.awardedCompany.id] ?? null)
    : null;

  const cancelledByLabel =
    event.cancelledBy === session.userId
      ? t('cancelledByYou')
      : (event.awardedCompany?.companyName ?? t('cancelledByCompany'));

  const finalMilestone =
    event.milestones.find((m) => m.milestoneType === 'final') ?? null;

  const hostCompletionReadiness = showHostProgress
    ? evaluateEventCompletionReadiness({
        eventStatus: event.status,
        hasEventDatePassed: hasEventDatePassedInDhaka(
          event.eventDate,
          event.eventEndDate
        ),
        bookingStatuses: (hostProgress?.categoryBookings ?? []).map(
          (b) => b.status
        ),
        readyForCompletionAt: event.readyForCompletionAt,
        finalMilestoneStatus: finalMilestone?.status ?? null,
      })
    : null;

  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const categoryLabel = event.category
    ? locale === 'bn'
      ? event.category.nameBn
      : event.category.nameEn
    : '—';

  const startTimeFormatted = normalizeTimeToHHMM(event.startTime);

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/host/events"
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'sm' }),
            'min-h-11 gap-1.5 px-3 text-xs font-semibold sm:text-sm'
          )}
        >
          <ArrowLeftIcon className="size-4" />
          <span>{t('backToList')}</span>
        </Link>
      </div>

      {/* Header + Actions */}
      <div className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold tracking-wide text-primary uppercase">
            {categoryLabel}
          </span>
          <EventStatusBadge
            status={event.status}
            biddingDeadline={event.biddingDeadline}
            isInviteOnly={event.isInviteOnly}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-extrabold tracking-tight text-foreground sm:text-2xl lg:text-3xl">
            {event.title}
          </h1>
          {event.status !== 'draft' && (
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="host-event-detail-bids-count"
                className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-3 py-1 font-mono text-xs font-semibold text-primary"
              >
                <GavelIcon className="size-3.5" />
                <span>
                  {t('bidsReceivedCount', { count: fmtNum(event.bidsCount) })}
                </span>
              </span>
              <Link
                href={`/host/events/${event.id}/bids`}
                data-testid="host-view-bids-link"
                className={cn(
                  buttonVariants({ variant: 'default', size: 'sm' }),
                  'min-h-11 gap-1.5 px-4 text-xs font-semibold sm:text-sm'
                )}
              >
                <GavelIcon className="size-4" />
                <span>
                  {t('viewBidsCta', { count: fmtNum(event.bidsCount) })}
                </span>
              </Link>
            </div>
          )}
        </div>

        <EventDetailActions
          eventId={event.id}
          eventTitle={event.title}
          eventDate={event.eventDate}
          status={event.status}
          quota={quota}
          activeBidsCount={event.activeBidsCount}
          milestoneStatuses={event.milestones.map((m) => m.status)}
        />
      </div>

      {isPostAwardCancelled ? (
        <div className="space-y-4">
          <CancellationOutcomeCard
            entityType="event"
            cancelledByLabel={cancelledByLabel}
            cancelledAt={event.cancelledAt}
            cancellationReason={event.cancellationReason}
            milestones={event.milestones}
            settlementLinks={settlementLinks}
            showCommission={false}
          />
          <Card className="border-border bg-card shadow-xs">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base font-bold text-foreground sm:text-lg">
                {t('awardedSectionTitle')}
              </CardTitle>
              {awardedConversationId && (
                <OpenChatButton conversationId={awardedConversationId} />
              )}
            </CardHeader>
            <CardContent>
              <MilestoneScheduleList
                milestones={event.milestones as MilestoneCardData[]}
                perspective="host"
                track="host_to_company"
                contractFundable={false}
                eventStatus={event.status}
                eventReadyForCompletionAt={event.readyForCompletionAt}
                payoutMode={payoutMode}
                availableGateways={availableGateways}
                conversationId={awardedConversationId}
              />
            </CardContent>
          </Card>
        </div>
      ) : (
        event.status === 'cancelled' &&
        event.cancellationReason && (
          <Alert variant="destructive">
            <AlertTitle>{t('cancelledReasonTitle')}</AlertTitle>
            <AlertDescription>{event.cancellationReason}</AlertDescription>
          </Alert>
        )
      )}

      {/* Awarded Summary & Track 1 Escrow Schedule (D9) */}
      {(event.status === 'awarded' ||
        event.status === 'in_progress' ||
        event.status === 'completed' ||
        event.status === 'disputed') &&
        event.agreedTotalAmount !== null && (
          <Card
            data-testid="host-awarded-summary-card"
            className="border-emerald-600/30 bg-card shadow-xs"
          >
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base font-bold text-foreground sm:text-lg">
                <AwardIcon className="size-5 text-emerald-600" />
                <span>{t('awardedSectionTitle')}</span>
              </CardTitle>
              {awardedConversationId && (
                <OpenChatButton conversationId={awardedConversationId} />
              )}
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-border bg-muted/25 p-4">
                  <p className="text-xs font-medium text-muted-foreground">
                    {t('awardedToLabel')}
                  </p>
                  {event.awardedCompany ? (
                    <div className="mt-1.5 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-extrabold text-foreground">
                          {event.awardedCompany.companyName}
                        </span>
                        <ShieldCheckIcon className="size-4 text-emerald-600" />
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1 font-mono">
                          <StarIcon className="size-3.5 fill-marigold text-marigold" />
                          {fmtNum(event.awardedCompany.avgRating.toFixed(1))} (
                          {fmtNum(event.awardedCompany.reviewCount)})
                        </span>
                        {event.awardedCompany.slug && (
                          <Link
                            href={`/companies/${event.awardedCompany.slug}`}
                            className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                          >
                            <span>{t('viewCompanyProfileCta')}</span>
                            <ExternalLinkIcon className="size-3" />
                          </Link>
                        )}
                      </div>
                    </div>
                  ) : (
                    <p className="mt-1 text-sm font-bold text-foreground">—</p>
                  )}
                </div>

                <div className="rounded-xl border border-primary/25 bg-primary/5 p-4">
                  <p className="text-xs font-medium text-muted-foreground">
                    {t('agreedTotalLabel')}
                  </p>
                  <CurrencyDisplay
                    amount={event.agreedTotalAmount}
                    showDecimals={true}
                    className="mt-1 block text-2xl font-extrabold text-primary"
                  />
                </div>
              </div>

              {event.milestones.length > 0 && (
                <MilestoneScheduleList
                  milestones={event.milestones as MilestoneCardData[]}
                  perspective="host"
                  track="host_to_company"
                  contractFundable={
                    event.status === 'awarded' || event.status === 'in_progress'
                  }
                  eventStatus={event.status}
                  eventReadyForCompletionAt={event.readyForCompletionAt}
                  payoutMode={payoutMode}
                  availableGateways={availableGateways}
                  conversationId={awardedConversationId}
                />
              )}
            </CardContent>
          </Card>
        )}

      {/* Event Completion Sign-off (S8/S11b, only visible when in_progress) */}
      {hostCompletionReadiness && event.status === 'in_progress' && (
        <EventCompletionPanel
          eventId={event.id}
          role="host"
          readiness={hostCompletionReadiness}
          readyForCompletionAt={event.readyForCompletionAt}
          finalMilestone={finalMilestone as MilestoneCardData | null}
          payoutMode={payoutMode}
        />
      )}

      {/* Host-Safe Execution Progress & Vendor Category Status (S8, D2 masked views) */}
      {hostProgress && <HostProgressSection data={hostProgress} />}

      {/* Direct Invitations (D4, D9) */}
      <InvitationList
        eventId={event.id}
        eventStatus={event.status}
        eventDivision={event.division}
        invitations={event.invitations}
        quota={quota}
      />

      {/* Brief & Logistics */}
      <Card className="border-border bg-card shadow-xs">
        <CardHeader>
          <CardTitle className="text-base font-bold sm:text-lg">
            {t('overviewTitle')}
          </CardTitle>
        </CardHeader>

        <CardContent className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="rounded-xl bg-muted/35 p-3.5">
              <p className="text-xs text-muted-foreground">
                {t('eventDateLabel')}
              </p>
              <p className="mt-1 flex items-center gap-1.5 text-sm font-bold text-foreground">
                <CalendarDaysIcon className="size-4 shrink-0 text-primary" />
                <span>
                  {formatDhakaDate(event.eventDate, locale)}
                  {event.eventEndDate
                    ? ` – ${formatDhakaDate(event.eventEndDate, locale)}`
                    : ''}
                  {startTimeFormatted ? ` · ${startTimeFormatted}` : ''}
                </span>
              </p>
            </div>

            <div className="rounded-xl bg-muted/35 p-3.5">
              <p className="text-xs text-muted-foreground">
                {t('locationLabel')}
              </p>
              <p className="mt-1 flex items-center gap-1.5 text-sm font-bold text-foreground">
                <MapPinIcon className="size-4 shrink-0 text-primary" />
                <span>
                  {getDivisionLabel(event.division, locale)},{' '}
                  {getDistrictLabel(event.district, locale)}
                </span>
              </p>
            </div>

            <div className="rounded-xl bg-muted/35 p-3.5">
              <p className="text-xs text-muted-foreground">
                {t('guestsLabel')}
              </p>
              <p className="mt-1 flex items-center gap-1.5 font-mono text-sm font-bold text-foreground">
                <UsersIcon className="size-4 shrink-0 text-primary" />
                <span>{fmtNum(event.guestCount)}</span>
              </p>
            </div>

            <div className="rounded-xl bg-muted/35 p-3.5">
              <p className="text-xs text-muted-foreground">
                {t('budgetLabel')}
              </p>
              <p className="mt-1 text-sm font-bold text-primary">
                <CurrencyDisplay
                  minAmount={event.budgetMin}
                  maxAmount={event.budgetMax}
                />
              </p>
            </div>

            <div className="rounded-xl bg-muted/35 p-3.5">
              <p className="text-xs text-muted-foreground">
                {t('deadlineLabel')}
              </p>
              <p className="mt-1 flex items-center gap-1.5 text-sm font-bold text-foreground">
                <ClockIcon className="size-4 shrink-0 text-primary" />
                <span>
                  {formatDhakaDateTime(event.biddingDeadline, locale)}
                </span>
              </p>
            </div>

            <div className="rounded-xl bg-muted/35 p-3.5">
              <p className="text-xs text-muted-foreground">
                {t('visibilityLabel')}
              </p>
              <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-foreground sm:text-sm">
                {event.isInviteOnly && (
                  <LockIcon className="size-4 shrink-0 text-primary" />
                )}
                <span>
                  {event.isInviteOnly
                    ? t('visibilityInviteOnly')
                    : t('visibilityPublic')}
                </span>
              </p>
            </div>
          </div>

          {(event.venueName || event.addressLine) && (
            <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
              {event.venueName && (
                <div>
                  <p className="text-xs text-muted-foreground">
                    {t('venueLabel')}
                  </p>
                  <p className="mt-0.5 text-sm font-semibold text-foreground">
                    {event.venueName}
                  </p>
                </div>
              )}
              {event.addressLine && (
                <div>
                  <p className="text-xs text-muted-foreground">
                    {t('addressLabel')}
                  </p>
                  <p className="mt-0.5 text-sm font-semibold text-foreground">
                    {event.addressLine}
                  </p>
                </div>
              )}
            </div>
          )}

          <div className="space-y-1.5 border-t border-border pt-4">
            <h2 className="text-sm font-bold text-foreground">
              {t('descriptionHeading')}
            </h2>
            <p className="whitespace-pre-line text-sm leading-relaxed text-foreground/90">
              {event.description}
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Attachments */}
      <Card className="border-border bg-card shadow-xs">
        <CardHeader>
          <CardTitle className="text-base font-bold sm:text-lg">
            {t('attachmentsTitle', { count: fmtNum(event.attachments.length) })}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <EventDetailAttachmentsSection
            eventId={event.id}
            canModify={
              canHostEditEventContent(event.status) &&
              !(event.status === 'published' && event.activeBidsCount > 0)
            }
            attachments={event.attachments}
          />
        </CardContent>
      </Card>
    </div>
  );
}
