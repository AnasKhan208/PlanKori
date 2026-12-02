import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  ArrowLeftIcon,
  CalendarDaysIcon,
  ClockIcon,
  GavelIcon,
  LockIcon,
  MapPinIcon,
  UsersIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { EventDetailActions } from '@/features/events/components/EventDetailActions';
import { EventDetailAttachmentsSection } from '@/features/events/components/EventDetailAttachmentsSection';
import { EventStatusBadge } from '@/features/events/components/EventStatusBadge';
import {
  getHostEventDetail,
  getHostMonthlyQuotaSummary,
} from '@/features/events/queries';
import { Link } from '@/i18n/navigation';
import {
  getDistrictLabel,
  getDivisionLabel,
} from '@/lib/constants/bd-locations';
import { canHostEditEventContent } from '@/lib/constants/state-transitions';
import { toBengaliDigits } from '@/lib/utils/currency';
import {
  formatDhakaDate,
  formatDhakaDateTime,
  normalizeTimeToHHMM,
} from '@/lib/utils/date';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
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

  const [locale, t, event, quota] = await Promise.all([
    getLocale(),
    getTranslations('events.detail'),
    getHostEventDetail(session.userId, id),
    getHostMonthlyQuotaSummary(session.userId),
  ]);

  if (!event) {
    notFound();
  }

  const fmtNum = (n: number) =>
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

        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-extrabold tracking-tight text-foreground sm:text-2xl lg:text-3xl">
            {event.title}
          </h1>
          {event.status !== 'draft' && (
            <span
              data-testid="host-event-detail-bids-count"
              className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-3 py-1 font-mono text-xs font-semibold text-primary"
            >
              <GavelIcon className="size-3.5" />
              <span>
                {t('bidsReceivedCount', { count: fmtNum(event.bidsCount) })}
              </span>
            </span>
          )}
        </div>

        <EventDetailActions
          eventId={event.id}
          status={event.status}
          quota={quota}
          activeBidsCount={event.activeBidsCount}
        />
      </div>

      {event.status === 'cancelled' && event.cancellationReason && (
        <Alert variant="destructive">
          <AlertTitle>{t('cancelledReasonTitle')}</AlertTitle>
          <AlertDescription>{event.cancellationReason}</AlertDescription>
        </Alert>
      )}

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
