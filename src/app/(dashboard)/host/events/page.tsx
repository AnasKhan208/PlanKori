import type { Metadata } from 'next';
import {
  CalendarDaysIcon,
  CalendarPlusIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  GavelIcon,
  MapPinIcon,
  UsersIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { ProgressBar } from '@/features/bookings/components/ProgressBar';
import { EventStatusBadge } from '@/features/events/components/EventStatusBadge';
import {
  getHostEventsList,
  type HostEventStatusFilter,
} from '@/features/events/queries';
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
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('events.list');
  return { title: t('metaTitle') };
}

interface HostEventsPageProps {
  searchParams: Promise<{
    status?: string;
    page?: string;
  }>;
}

const STATUS_TABS: readonly HostEventStatusFilter[] = [
  'all',
  'draft',
  'published',
  'bidding_closed',
  'awarded_group',
  'cancelled',
];

function buildEventsHref(status: HostEventStatusFilter, page = 1): string {
  const sp = new URLSearchParams();
  if (status !== 'all') sp.set('status', status);
  if (page > 1) sp.set('page', String(page));
  const qs = sp.toString();
  return qs ? `/host/events?${qs}` : '/host/events';
}

export default async function HostEventsPage({
  searchParams,
}: HostEventsPageProps) {
  const session = await requireRoleProfile('host');
  const rawParams = await searchParams;

  const [locale, t, result] = await Promise.all([
    getLocale(),
    getTranslations('events.list'),
    getHostEventsList(session.userId, {
      status: rawParams.status,
      page: rawParams.page,
    }),
  ]);

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
            {t('title')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>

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

      {/* Status Filter Tabs */}
      <div
        role="tablist"
        aria-label={t('title')}
        className="flex gap-2 overflow-x-auto pb-1"
      >
        {STATUS_TABS.map((tab) => {
          const isActive = result.statusFilter === tab;
          return (
            <Link
              key={tab}
              role="tab"
              aria-selected={isActive}
              href={buildEventsHref(tab, 1)}
              className={cn(
                'inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border px-3.5 text-xs font-semibold transition-colors sm:text-sm',
                isActive
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-card text-foreground hover:bg-muted'
              )}
            >
              <span>{t(`tabs.${tab}`)}</span>
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 font-mono text-[11px]',
                  isActive
                    ? 'bg-primary-foreground/20 text-primary-foreground'
                    : 'bg-muted text-muted-foreground'
                )}
              >
                {fmtNum(result.counts[tab])}
              </span>
            </Link>
          );
        })}
      </div>

      {result.items.length === 0 ? (
        <Card className="border-border bg-card shadow-xs">
          <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
              <CalendarDaysIcon className="size-6" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-bold text-foreground sm:text-lg">
                {t('emptyTitle')}
              </h2>
              <p className="max-w-md text-xs text-muted-foreground sm:text-sm">
                {t('emptyBody')}
              </p>
            </div>
            <Link
              href="/host/events/new"
              className={cn(
                buttonVariants({ variant: 'default' }),
                'mt-2 min-h-11 gap-2 px-5 text-sm font-semibold'
              )}
            >
              <CalendarPlusIcon className="size-4" />
              <span>{t('emptyCta')}</span>
            </Link>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {result.items.map((evt) => (
            <Card
              key={evt.id}
              className="flex flex-col justify-between border-border bg-card shadow-xs"
            >
              <CardHeader className="space-y-2.5 pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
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
                <CardTitle className="line-clamp-2 text-lg font-bold text-foreground">
                  {evt.title}
                </CardTitle>
              </CardHeader>

              <CardContent className="space-y-3 pt-0 text-xs sm:text-sm">
                <div className="grid gap-2 text-muted-foreground">
                  <div className="flex items-center gap-2">
                    <CalendarDaysIcon className="size-4 shrink-0 text-primary" />
                    <span>{formatDhakaDate(evt.eventDate, locale)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <MapPinIcon className="size-4 shrink-0 text-primary" />
                    <span className="truncate">
                      {getDivisionLabel(evt.division, locale)},{' '}
                      {getDistrictLabel(evt.district, locale)}
                      {evt.venueName ? ` · ${evt.venueName}` : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <UsersIcon className="size-4 shrink-0 text-primary" />
                    <span>
                      {t('guestsCount', { count: fmtNum(evt.guestCount) })}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <ClockIcon className="size-4 shrink-0 text-primary" />
                    <span>
                      {t('biddingClosesLabel', {
                        datetime: formatDhakaDateTime(
                          evt.biddingDeadline,
                          locale
                        ),
                      })}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2">
                  <CurrencyDisplay
                    minAmount={evt.budgetMin}
                    maxAmount={evt.budgetMax}
                    className="text-sm font-bold text-foreground"
                  />
                  {evt.status !== 'draft' && (
                    <span
                      data-testid="host-event-bids-count"
                      className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-primary"
                    >
                      <GavelIcon className="size-3.5" />
                      <span>
                        {t('bidsReceivedBadge', { count: fmtNum(evt.bidsCount) })}
                      </span>
                    </span>
                  )}
                </div>
                {evt.checklistProgress && (
                  <ProgressBar
                    doneCount={evt.checklistProgress.doneCount}
                    totalCount={evt.checklistProgress.totalCount}
                    percentage={evt.checklistProgress.percentage}
                    label={t('checklistProgressLabel')}
                    testId={`host-event-progress-${evt.id}`}
                    className="pt-1"
                  />
                )}
              </CardContent>

              <CardFooter className="flex flex-wrap gap-2 border-t border-border bg-muted/20 p-3">
                <Link
                  href={`/host/events/${evt.id}`}
                  className={cn(
                    buttonVariants({ variant: 'default' }),
                    'min-h-11 flex-1 text-xs font-semibold sm:text-sm'
                  )}
                >
                  {t('viewEventButton')}
                </Link>
                {evt.status === 'draft' && (
                  <Link
                    href={`/host/events/new?eventId=${evt.id}`}
                    className={cn(
                      buttonVariants({ variant: 'outline' }),
                      'min-h-11 flex-1 text-xs font-semibold sm:text-sm'
                    )}
                  >
                    {t('editDraftButton')}
                  </Link>
                )}
              </CardFooter>
            </Card>
          ))}
        </div>
      )}

      {result.totalPages > 1 && (
        <nav
          aria-label={t('paginationLabel')}
          className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-6"
        >
          {result.page > 1 ? (
            <Link
              href={buildEventsHref(result.statusFilter, result.page - 1)}
              className={cn(
                buttonVariants({ variant: 'outline' }),
                'min-h-11 gap-1.5 px-4 text-sm font-semibold'
              )}
            >
              <ChevronLeftIcon className="size-4" />
              <span>{t('previousPage')}</span>
            </Link>
          ) : (
            <span />
          )}

          <span className="font-mono text-xs font-medium text-muted-foreground sm:text-sm">
            {t('pageIndicator', {
              page: fmtNum(result.page),
              totalPages: fmtNum(result.totalPages),
            })}
          </span>

          {result.page < result.totalPages ? (
            <Link
              href={buildEventsHref(result.statusFilter, result.page + 1)}
              className={cn(
                buttonVariants({ variant: 'outline' }),
                'min-h-11 gap-1.5 px-4 text-sm font-semibold'
              )}
            >
              <span>{t('nextPage')}</span>
              <ChevronRightIcon className="size-4" />
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}
