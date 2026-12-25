import type { Metadata } from 'next';
import {
  CalendarClockIcon,
  CalendarDaysIcon,
  CalendarPlusIcon,
  GavelIcon,
  MapPinIcon,
  ShieldCheckIcon,
  UsersIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { EventStatusBadge } from '@/features/events/components/EventStatusBadge';
import { HostDashboardQuotaSection } from '@/features/events/components/HostDashboardQuotaSection';
import { getHostDashboardData } from '@/features/events/queries';
import { Link } from '@/i18n/navigation';
import {
  getDistrictLabel,
  getDivisionLabel,
} from '@/lib/constants/bd-locations';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDate, formatDhakaDateTime } from '@/lib/utils/date';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('events.dashboard');
  return { title: t('metaTitle') };
}

export default async function HostDashboardPage() {
  const session = await requireRoleProfile('host');
  const [locale, t, data] = await Promise.all([
    getLocale(),
    getTranslations('events.dashboard'),
    getHostDashboardData(session.userId),
  ]);

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
            {t('welcomeTitle', { name: session.fullName })}
          </h1>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/host/events/new"
            className={cn(
              buttonVariants({ variant: 'default' }),
              'min-h-11 w-full gap-2 px-4 text-sm font-semibold sm:w-auto'
            )}
          >
            <CalendarPlusIcon className="size-4" />
            <span>{t('postNewCta')}</span>
          </Link>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs font-semibold">
              <span>{t('kpiActiveLabel')}</span>
              <CalendarDaysIcon className="size-4 text-primary" />
            </CardDescription>
            <CardTitle className="font-mono text-2xl font-extrabold text-foreground">
              {fmtNum(data.activeEventsCount)}
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0 text-xs text-muted-foreground">
            {t('kpiActiveHint')}
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs font-semibold">
              <span>{t('kpiBidsLabel')}</span>
              <GavelIcon className="size-4 text-primary" />
            </CardDescription>
            <CardTitle className="font-mono text-2xl font-extrabold text-foreground">
              {fmtNum(data.bidsAwaitingReviewCount)}
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0 text-xs text-muted-foreground">
            {t('kpiBidsHint')}
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs font-semibold">
              <span>{t('kpiCountdownLabel')}</span>
              <CalendarClockIcon className="size-4 text-marigold" />
            </CardDescription>
            <CardTitle className="text-xl font-extrabold text-foreground">
              {data.upcomingEvent
                ? data.upcomingEvent.daysUntil === 0
                  ? t('kpiCountdownToday')
                  : t('kpiCountdownDays', {
                      days: fmtNum(data.upcomingEvent.daysUntil),
                    })
                : t('kpiCountdownNone')}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 pt-0 text-xs text-muted-foreground">
            <p className="truncate">
              {data.upcomingEvent
                ? `${data.upcomingEvent.title} · ${formatDhakaDate(data.upcomingEvent.eventDate, locale)}`
                : t('kpiCountdownNoneHint')}
            </p>
            {data.upcomingEvent?.checklistProgress && (
              <p
                data-testid="host-dashboard-upcoming-progress"
                className="font-mono font-semibold text-primary"
              >
                {t('upcomingProgressLine', {
                  pct: fmtNum(data.upcomingEvent.checklistProgress.percentage),
                  done: fmtNum(data.upcomingEvent.checklistProgress.doneCount),
                  total: fmtNum(data.upcomingEvent.checklistProgress.totalCount),
                })}
              </p>
            )}
          </CardContent>
        </Card>

        <Link
          href="/host/payments"
          data-testid="host-escrow-protected-kpi"
          className="block rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <Card className="h-full border-border bg-card shadow-xs transition-colors hover:border-primary/40">
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center justify-between text-xs font-semibold">
                <span>{t('kpiEscrowLabel')}</span>
                <ShieldCheckIcon className="size-4 text-emerald-600" />
              </CardDescription>
              <CardTitle
                data-testid="host-escrow-protected-value"
                className="text-2xl font-extrabold text-foreground"
              >
                <CurrencyDisplay amount={data.escrowProtectedBdt} />
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-0 text-xs text-muted-foreground">
              {t('kpiEscrowHint')}
            </CardContent>
          </Card>
        </Link>
      </div>

      {/* Monthly Quota Meter */}
      <HostDashboardQuotaSection quota={data.quota} />

      {/* Events Waiting for Host Decision */}
      <Card
        data-testid="host-decision-queue"
        className="border-border bg-card shadow-xs"
      >
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base font-bold sm:text-lg">
            <GavelIcon className="size-4 text-primary" />
            <span>{t('decisionQueueTitle')}</span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {data.eventsWaitingDecision.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border bg-muted/20 p-5 text-center text-xs text-muted-foreground sm:text-sm">
              {t('decisionQueueEmpty')}
            </p>
          ) : (
            <div className="space-y-3">
              {data.eventsWaitingDecision.map((evt) => (
                <div
                  key={evt.id}
                  className="flex flex-col gap-3 rounded-xl border border-border bg-background/60 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="truncate text-sm font-bold text-foreground sm:text-base">
                      {evt.title}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t('decisionAwardBy', {
                        datetime: formatDhakaDateTime(evt.awardByIso, locale),
                      })}{' '}
                      · {getDivisionLabel(evt.division, locale)}
                    </p>
                  </div>

                  <Link
                    href={`/host/events/${evt.id}/bids`}
                    className={cn(
                      buttonVariants({ variant: 'default', size: 'sm' }),
                      'min-h-11 w-full shrink-0 gap-1.5 px-4 text-xs font-semibold sm:w-auto sm:text-sm'
                    )}
                  >
                    <GavelIcon className="size-4" />
                    <span>
                      {t('decisionCompareCta', {
                        count: fmtNum(evt.activeBidsCount),
                      })}
                    </span>
                  </Link>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Recent Events */}
      <Card className="border-border bg-card shadow-xs">
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base font-bold sm:text-lg">
            {t('recentTitle')}
          </CardTitle>
          <Link
            href="/host/events"
            className={cn(
              buttonVariants({ variant: 'ghost', size: 'sm' }),
              'min-h-11 px-3 text-xs font-semibold text-primary sm:text-sm'
            )}
          >
            {t('viewAllEventsCta')}
          </Link>
        </CardHeader>

        <CardContent>
          {data.recentEvents.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-muted/20 p-8 text-center">
              <div className="flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary">
                <CalendarDaysIcon className="size-5" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-bold text-foreground">
                  {t('recentEmptyTitle')}
                </h2>
                <p className="max-w-md text-xs text-muted-foreground sm:text-sm">
                  {t('recentEmptyBody')}
                </p>
              </div>
              <Link
                href="/host/events/new"
                className={cn(
                  buttonVariants({ variant: 'outline' }),
                  'mt-1 min-h-11 px-4 text-sm font-semibold'
                )}
              >
                {t('postNewCta')}
              </Link>
            </div>
          ) : (
            <div className="space-y-3">
              {data.recentEvents.map((evt) => (
                <Link
                  key={evt.id}
                  href={`/host/events/${evt.id}`}
                  className="block rounded-xl border border-border bg-background/60 p-4 transition-colors hover:border-primary/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-primary">
                          {evt.category
                            ? locale === 'bn'
                              ? evt.category.nameBn
                              : evt.category.nameEn
                            : ''}
                        </span>
                        <EventStatusBadge
                          status={evt.status}
                          biddingDeadline={evt.biddingDeadline}
                          isInviteOnly={evt.isInviteOnly}
                        />
                      </div>

                      <p className="truncate text-base font-bold text-foreground">
                        {evt.title}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <CalendarDaysIcon className="size-3.5 text-primary" />
                          {formatDhakaDate(evt.eventDate, locale)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <MapPinIcon className="size-3.5 text-primary" />
                          {getDivisionLabel(evt.division, locale)},{' '}
                          {getDistrictLabel(evt.district, locale)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <UsersIcon className="size-3.5 text-primary" />
                          {fmtNum(evt.guestCount)}
                        </span>
                      </div>
                    </div>

                    <div className="shrink-0 space-y-1 text-left sm:text-right">
                      <CurrencyDisplay
                        minAmount={evt.budgetMin}
                        maxAmount={evt.budgetMax}
                        className="text-sm font-bold text-foreground"
                      />
                      {evt.checklistProgress && (
                        <p className="font-mono text-xs font-semibold text-primary">
                          {t('recentEventProgressBadge', {
                            pct: fmtNum(evt.checklistProgress.percentage),
                          })}
                        </p>
                      )}
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
