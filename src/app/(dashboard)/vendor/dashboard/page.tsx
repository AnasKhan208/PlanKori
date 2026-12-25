import type { Metadata } from 'next';
import {
  CalendarDaysIcon,
  ClipboardListIcon,
  FileSpreadsheetIcon,
  LockIcon,
  PackageIcon,
  StarIcon,
  StoreIcon,
  WalletIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { requireRoleProfile } from '@/features/auth/queries';
import { BookingCard } from '@/features/bookings/components/BookingCard';
import { getVendorDashboardBookingsStats } from '@/features/bookings/queries';
import { getVendorPendingReleasesTotal } from '@/features/payments/queries';
import { RfqCard } from '@/features/rfq/components/RfqCard';
import { VendorQuotationQuotaSection } from '@/features/rfq/components/RfqQuotaSections';
import { getVendorS7DashboardStats } from '@/features/rfq/queries';
import { VendorDashboardQuotaSection } from '@/features/vendors/components/VendorDashboardQuotaSection';
import { getVendorDashboardData } from '@/features/vendors/queries';
import { Link } from '@/i18n/navigation';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDate } from '@/lib/utils/date';
import { VerificationStatusBanner } from '@/components/shared/VerificationStatusBanner';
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

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('vendors.dashboard');
  return { title: t('metaTitle') };
}

export default async function VendorDashboardPage() {
  const session = await requireRoleProfile('vendor');
  const [locale, t, tCal, data, s7Stats, bookingsStats, pendingReleasesBdt] =
    await Promise.all([
      getLocale(),
      getTranslations('vendors.dashboard'),
      getTranslations('vendors.calendar'),
      getVendorDashboardData(session.userId),
      getVendorS7DashboardStats(session.userId),
      getVendorDashboardBookingsStats(session.userId),
      getVendorPendingReleasesTotal(session.userId),
    ]);

  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const servicesLimit = data.context?.activePlan.maxActiveServices ?? 3;
  const servicesUsedText =
    servicesLimit === null
      ? `${fmtNum(data.activeServicesCount)} / ${t('unlimitedShort')}`
      : `${fmtNum(data.activeServicesCount)} / ${fmtNum(servicesLimit)}`;

  const totalUnavailableThisMonth =
    data.monthSnapshot.tentativeCount +
    data.monthSnapshot.blockedCount +
    data.monthSnapshot.bookedCount;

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
            href="/vendor/services"
            className={cn(
              buttonVariants({ variant: 'default' }),
              'min-h-11 w-full gap-2 px-4 text-sm font-semibold sm:w-auto'
            )}
          >
            <PackageIcon className="size-4" />
            <span>{t('manageServicesCta')}</span>
          </Link>
          <Link
            href="/vendor/availability"
            className={cn(
              buttonVariants({ variant: 'outline' }),
              'min-h-11 w-full gap-2 px-4 text-sm font-semibold sm:w-auto'
            )}
          >
            <CalendarDaysIcon className="size-4" />
            <span>{t('manageAvailabilityCta')}</span>
          </Link>
          <Link
            href="/vendor/profile"
            className={cn(
              buttonVariants({ variant: 'ghost' }),
              'min-h-11 w-full gap-2 px-4 text-sm font-semibold sm:w-auto'
            )}
          >
            <StoreIcon className="size-4" />
            <span>{t('vendorProfileCta')}</span>
          </Link>
        </div>
      </div>

      {data.verification && (
        <VerificationStatusBanner
          role="vendor"
          status={data.verification.verificationStatus}
          rejectionReason={data.verification.rejectionReason}
        />
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs font-semibold">
              <span>{t('kpiServicesLabel')}</span>
              <PackageIcon className="size-4 text-primary" />
            </CardDescription>
            <CardTitle className="font-mono text-2xl font-extrabold text-foreground">
              {servicesUsedText}
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0 text-xs text-muted-foreground">
            {t('kpiServicesHint', { total: fmtNum(data.totalServicesCount) })}
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs font-semibold">
              <span>{t('kpiRatingLabel')}</span>
              <StarIcon className="size-4 fill-marigold text-marigold" />
            </CardDescription>
            <CardTitle className="font-mono text-2xl font-extrabold text-foreground">
              {fmtNum((data.context?.avgRating ?? 0).toFixed(1))}
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0 text-xs text-muted-foreground">
            {t('kpiRatingHint', {
              reviews: fmtNum(data.context?.reviewCount ?? 0),
            })}
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs font-semibold">
              <span>{t('kpiCalendarLabel')}</span>
              <CalendarDaysIcon className="size-4 text-primary" />
            </CardDescription>
            <CardTitle className="font-mono text-2xl font-extrabold text-foreground">
              {fmtNum(totalUnavailableThisMonth)}
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0 text-xs text-muted-foreground">
            {t('kpiCalendarHint')}
          </CardContent>
        </Card>

        <Link
          href="/vendor/rfqs?tab=new"
          data-testid="vendor-open-rfqs-kpi-card"
          className="block rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <Card className="h-full border-border bg-card shadow-xs transition-colors hover:border-primary/40">
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center justify-between text-xs font-semibold">
                <span>{t('kpiRfqsLabel')}</span>
                <FileSpreadsheetIcon className="size-4 text-primary" />
              </CardDescription>
              <CardTitle className="font-mono text-2xl font-extrabold text-foreground">
                {fmtNum(s7Stats.openRfqsCount)}
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-0 text-xs text-muted-foreground">
              {t('kpiRfqsHint')}
            </CardContent>
          </Card>
        </Link>

        <Link
          href="/vendor/bookings?status=confirmed"
          className="block rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <Card className="h-full border-border bg-card shadow-xs transition-colors hover:border-primary/40">
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center justify-between text-xs font-semibold">
                <span>{t('kpiBookingsLabel')}</span>
                <ClipboardListIcon className="size-4 text-primary" />
              </CardDescription>
              <CardTitle
                data-testid="vendor-upcoming-bookings-kpi"
                className="font-mono text-2xl font-extrabold text-foreground"
              >
                {fmtNum(bookingsStats.upcomingConfirmedCount)}
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-0 text-xs text-muted-foreground">
              {t('kpiBookingsLiveHint')}
            </CardContent>
          </Card>
        </Link>

        <Link
          href="/vendor/payments"
          data-testid="vendor-pending-releases-kpi"
          className="block rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <Card className="h-full border-border bg-card shadow-xs transition-colors hover:border-primary/40">
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center justify-between text-xs font-semibold">
                <span>{t('kpiPendingReleasesLabel')}</span>
                <WalletIcon className="size-4 text-emerald-600" />
              </CardDescription>
              <CardTitle
                data-testid="vendor-pending-releases-value"
                className="text-2xl font-extrabold text-foreground"
              >
                <CurrencyDisplay amount={pendingReleasesBdt} />
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-0 text-xs text-muted-foreground">
              {t('kpiPendingReleasesHint')}
            </CardContent>
          </Card>
        </Link>
      </div>

      {data.context && (
        <div className="grid gap-4 lg:grid-cols-2">
          <VendorDashboardQuotaSection
            activeCount={data.activeServicesCount}
            activePlan={data.context.activePlan}
            isPaid={data.context.isPaid}
            canTransact={data.context.canTransact}
            currentPeriodEnd={data.context.currentPeriodEnd}
          />
          <VendorQuotationQuotaSection quota={s7Stats.quotationQuota} />
        </div>
      )}

      {/* Upcoming Confirmed Bookings & Ready to Deliver (S8) */}
      <Card
        data-testid="vendor-bookings-overview-section"
        className="border-border bg-card shadow-xs"
      >
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base font-bold sm:text-lg">
              {t('upcomingBookingsTitle')}
            </CardTitle>
            <CardDescription>{t('upcomingBookingsDesc')}</CardDescription>
          </div>
          <Link
            href="/vendor/bookings"
            className={cn(
              buttonVariants({ variant: 'ghost', size: 'sm' }),
              'min-h-11 px-3 text-xs font-semibold text-primary sm:text-sm'
            )}
          >
            {t('viewAllBookingsCta')}
          </Link>
        </CardHeader>
        <CardContent className="space-y-4">
          {bookingsStats.readyToDeliverBookings.length > 0 && (
            <div className="space-y-2.5">
              <p className="text-xs font-bold tracking-wide text-primary uppercase">
                {t('readyToDeliverSubheading')}
              </p>
              <div className="grid gap-4 md:grid-cols-2">
                {bookingsStats.readyToDeliverBookings.map((booking) => (
                  <BookingCard
                    key={`deliver-${booking.id}`}
                    booking={booking}
                    perspective="vendor"
                  />
                ))}
              </div>
            </div>
          )}

          {bookingsStats.upcomingBookings.length === 0 &&
          bookingsStats.readyToDeliverBookings.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-muted/20 p-6 text-center text-xs text-muted-foreground sm:text-sm">
              {t('upcomingBookingsEmpty')}
            </div>
          ) : (
            bookingsStats.upcomingBookings.length > 0 && (
              <div className="grid gap-4 md:grid-cols-2">
                {bookingsStats.upcomingBookings.map((booking) => (
                  <BookingCard
                    key={booking.id}
                    booking={booking}
                    perspective="vendor"
                  />
                ))}
              </div>
            )
          )}
        </CardContent>
      </Card>

      {/* Open RFQs Awaiting Quotation (Urgent First) */}
      <Card
        data-testid="vendor-open-rfqs-section"
        className="border-border bg-card shadow-xs"
      >
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base font-bold sm:text-lg">
              {t('openRfqsTitle')}
            </CardTitle>
            <CardDescription>{t('openRfqsDesc')}</CardDescription>
          </div>
          <Link
            href="/vendor/rfqs"
            className={cn(
              buttonVariants({ variant: 'ghost', size: 'sm' }),
              'min-h-11 px-3 text-xs font-semibold text-primary sm:text-sm'
            )}
          >
            {t('viewAllRfqsCta')}
          </Link>
        </CardHeader>
        <CardContent>
          {s7Stats.urgentOpenRfqs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-muted/20 p-6 text-center text-xs text-muted-foreground sm:text-sm">
              {t('openRfqsEmpty')}
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {s7Stats.urgentOpenRfqs.map((rfq) => (
                <RfqCard
                  key={rfq.id}
                  rfq={rfq}
                  perspective="vendor"
                  href={`/vendor/rfqs/${rfq.id}`}
                />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Calendar Snapshot + Next 5 Blocked/Booked Dates */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="border-border bg-card shadow-xs lg:col-span-5">
          <CardHeader>
            <CardTitle className="text-base font-bold sm:text-lg">
              {t('snapshotTitle')}
            </CardTitle>
            <CardDescription>{t('snapshotDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between rounded-xl border border-marigold/40 bg-marigold-tint/45 px-3.5 py-2.5">
              <span className="text-sm font-medium text-foreground">
                {tCal('statuses.tentative')}
              </span>
              <span className="font-mono text-base font-extrabold text-accent-foreground">
                {fmtNum(data.monthSnapshot.tentativeCount)}
              </span>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-2.5">
              <span className="text-sm font-medium text-foreground">
                {tCal('statuses.blocked')}
              </span>
              <span className="font-mono text-base font-extrabold text-destructive">
                {fmtNum(data.monthSnapshot.blockedCount)}
              </span>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-sky-600/35 bg-sky-50/70 px-3.5 py-2.5">
              <span className="inline-flex items-center gap-1.5 text-sm font-medium text-sky-950">
                <LockIcon className="size-3.5 text-sky-700" />
                <span>{tCal('statuses.booked')}</span>
              </span>
              <span className="font-mono text-base font-extrabold text-sky-900">
                {fmtNum(data.monthSnapshot.bookedCount)}
              </span>
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-xs lg:col-span-7">
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-bold sm:text-lg">
                {t('upcomingDatesTitle')}
              </CardTitle>
              <CardDescription>{t('upcomingDatesDesc')}</CardDescription>
            </div>
            <Link
              href="/vendor/availability"
              className={cn(
                buttonVariants({ variant: 'ghost', size: 'sm' }),
                'min-h-11 px-3 text-xs font-semibold text-primary sm:text-sm'
              )}
            >
              {t('openCalendarCta')}
            </Link>
          </CardHeader>
          <CardContent>
            {data.nextUnavailableDates.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-muted/20 p-6 text-center text-xs text-muted-foreground sm:text-sm">
                {t('upcomingDatesEmpty')}
              </div>
            ) : (
              <ul className="divide-y divide-border/70">
                {data.nextUnavailableDates.map((item) => (
                  <li
                    key={item.availableDate}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs sm:text-sm"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono font-semibold text-foreground">
                        {formatDhakaDate(item.availableDate, locale)}
                      </span>
                      <Badge
                        variant={
                          item.status === 'booked' ? 'secondary' : 'destructive'
                        }
                        className="gap-1"
                      >
                        {item.status === 'booked' && (
                          <LockIcon className="size-3" />
                        )}
                        <span>{tCal(`statuses.${item.status}`)}</span>
                      </Badge>
                    </div>
                    {item.note && (
                      <span className="text-xs text-muted-foreground">
                        {item.note}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
