import type { Metadata } from 'next';
import {
  BriefcaseIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClipboardListIcon,
  FolderKanbanIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { BookingCard } from '@/features/bookings/components/BookingCard';
import { CompanyBookingsFilterBar } from '@/features/bookings/components/CompanyBookingsFilterBar';
import { getCompanyBookingsList } from '@/features/bookings/queries';
import { getAvailableGateways } from '@/features/payments/actions';
import {
  BOOKING_FILTER_TABS,
  type BookingFilterTab,
} from '@/features/bookings/schemas';
import { Link } from '@/i18n/navigation';
import { toBengaliDigits } from '@/lib/utils/currency';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('bookings.companyList');
  return { title: t('metaTitle') };
}

interface CompanyBookingsPageProps {
  searchParams: Promise<{
    status?: string;
    eventId?: string;
    vendorId?: string;
    date?: string;
    q?: string;
    page?: string;
  }>;
}

function buildHref(
  params: {
    status: BookingFilterTab;
    eventId?: string;
    vendorId?: string;
    date?: string;
    q?: string;
  },
  page = 1
): string {
  const sp = new URLSearchParams();
  if (params.status !== 'all') sp.set('status', params.status);
  if (params.eventId) sp.set('eventId', params.eventId);
  if (params.vendorId) sp.set('vendorId', params.vendorId);
  if (params.date) sp.set('date', params.date);
  if (params.q) sp.set('q', params.q);
  if (page > 1) sp.set('page', String(page));
  const qs = sp.toString();
  return qs ? `/company/bookings?${qs}` : '/company/bookings';
}

export default async function CompanyBookingsPage({
  searchParams,
}: CompanyBookingsPageProps) {
  const session = await requireRoleProfile('company');
  const raw = await searchParams;

  const [locale, t, result, availableGateways] = await Promise.all([
    getLocale(),
    getTranslations('bookings.companyList'),
    getCompanyBookingsList(session.userId, raw),
    getAvailableGateways(),
  ]);

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
            {t('title')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>

        <Link
          href="/company/events"
          className={cn(
            buttonVariants({ variant: 'outline' }),
            'min-h-11 w-full gap-2 px-4 text-sm font-semibold sm:w-auto'
          )}
        >
          <FolderKanbanIcon className="size-4" />
          <span>{t('awardedEventsCta')}</span>
        </Link>
      </div>

      {/* Status Tabs */}
      <div
        role="tablist"
        aria-label={t('title')}
        className="flex gap-2 overflow-x-auto pb-1"
      >
        {BOOKING_FILTER_TABS.map((tab) => {
          const isActive = result.filters.status === tab;
          return (
            <Link
              key={tab}
              role="tab"
              aria-selected={isActive}
              data-testid={`company-bookings-tab-${tab}`}
              href={buildHref(
                {
                  status: tab,
                  eventId: result.filters.eventId,
                  vendorId: result.filters.vendorId,
                  date: result.filters.date,
                  q: result.filters.q,
                },
                1
              )}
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

      <CompanyBookingsFilterBar
        filters={result.filters}
        eventOptions={result.eventOptions}
        vendorOptions={result.vendorOptions}
      />

      {result.items.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-muted/20 p-10 text-center">
          <div className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <ClipboardListIcon className="size-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-foreground">
              {t('emptyTitle')}
            </h2>
            <p className="max-w-md text-xs text-muted-foreground sm:text-sm">
              {t('emptyBody')}
            </p>
          </div>
          <Link
            href="/company/events"
            className={cn(
              buttonVariants({ variant: 'default' }),
              'min-h-11 gap-2 px-5 text-sm font-semibold'
            )}
          >
            <BriefcaseIcon className="size-4" />
            <span>{t('emptyCta')}</span>
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {result.items.map((booking) => (
            <BookingCard
              key={booking.id}
              booking={booking}
              perspective="company"
              showMilestones={false}
              showActions={false}
              availableGateways={availableGateways}
            />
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
              href={buildHref(result.filters, result.page - 1)}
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
              href={buildHref(result.filters, result.page + 1)}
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
