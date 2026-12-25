import type { Metadata } from 'next';
import {
  BriefcaseIcon,
  FolderKanbanIcon,
  GaugeIcon,
  GavelIcon,
  MailIcon,
  ShieldCheckIcon,
  WalletIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { requireRoleProfile } from '@/features/auth/queries';
import { CompanyDashboardQuotaSection } from '@/features/bidding/components/CompanyDashboardQuotaSection';
import { JobCard } from '@/features/bidding/components/JobCard';
import { VerificationRequiredCard } from '@/features/bidding/components/VerificationRequiredCard';
import { getCompanyDashboardData } from '@/features/bidding/queries';
import { ProgressBar } from '@/features/bookings/components/ProgressBar';
import { getCompanyDashboardActiveEventsProgress } from '@/features/bookings/queries';
import { EventStatusBadge } from '@/features/events/components/EventStatusBadge';
import { getCompanyNetPayoutsTotal } from '@/features/payments/queries';
import { getCompanyVerificationSummary } from '@/features/profiles/queries';
import { CompanyRfqQuotaSection } from '@/features/rfq/components/RfqQuotaSections';
import { getCompanyS7DashboardStats } from '@/features/rfq/queries';
import { Link } from '@/i18n/navigation';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDate } from '@/lib/utils/date';
import { VerificationStatusBanner } from '@/components/shared/VerificationStatusBanner';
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
  const t = await getTranslations('bidding.dashboard');
  return { title: t('metaTitle') };
}

export default async function CompanyDashboardPage() {
  const session = await requireRoleProfile('company');
  const [
    locale,
    t,
    summary,
    data,
    s7Stats,
    activeEventsProgress,
    netPayoutsBdt,
  ] = await Promise.all([
    getLocale(),
    getTranslations('bidding.dashboard'),
    getCompanyVerificationSummary(session.userId),
    getCompanyDashboardData(session.userId),
    getCompanyS7DashboardStats(session.userId),
    getCompanyDashboardActiveEventsProgress(session.userId),
    getCompanyNetPayoutsTotal(session.userId),
  ]);

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const isVerified = data.context?.verificationStatus === 'verified';
  const bidsLimit = data.quota.activePlan.maxBidsPerMonth;
  const bidsUsedText = !data.quota.canTransact
    ? t('kpiSubscriptionRequiredShort')
    : bidsLimit === null
      ? `${fmtNum(data.quota.bidsSubmittedCount)} / ${t('unlimitedShort')}`
      : `${fmtNum(data.quota.bidsSubmittedCount)} / ${fmtNum(bidsLimit)}`;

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
            href="/company/jobs"
            className={cn(
              buttonVariants({ variant: 'default' }),
              'min-h-11 w-full gap-2 px-4 text-sm font-semibold sm:w-auto'
            )}
          >
            <BriefcaseIcon className="size-4" />
            <span>{t('browseJobsCta')}</span>
          </Link>
          <Link
            href="/company/bids"
            className={cn(
              buttonVariants({ variant: 'outline' }),
              'min-h-11 w-full gap-2 px-4 text-sm font-semibold sm:w-auto'
            )}
          >
            <GavelIcon className="size-4" />
            <span>{t('myBidsCta')}</span>
          </Link>
        </div>
      </div>

      {summary && (
        <VerificationStatusBanner
          role="company"
          status={summary.verificationStatus}
          rejectionReason={summary.rejectionReason}
        />
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs font-semibold">
              <span>{t('kpiBidsUsedLabel')}</span>
              <GaugeIcon className="size-4 text-primary" />
            </CardDescription>
            <CardTitle className="font-mono text-2xl font-extrabold text-foreground">
              {bidsUsedText}
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0 text-xs text-muted-foreground">
            {t('kpiBidsUsedHint')}
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs font-semibold">
              <span>{t('kpiActiveBidsLabel')}</span>
              <GavelIcon className="size-4 text-primary" />
            </CardDescription>
            <CardTitle className="font-mono text-2xl font-extrabold text-foreground">
              {fmtNum(data.activeBidsCount)}
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0 text-xs text-muted-foreground">
            {t('kpiActiveBidsHint')}
          </CardContent>
        </Card>

        <Link
          href="/company/jobs?tab=invited"
          data-testid="company-invitations-kpi-card"
          className="block rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <Card className="h-full border-border bg-card shadow-xs transition-colors hover:border-primary/40">
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center justify-between text-xs font-semibold">
                <span>{t('kpiInvitationsLabel')}</span>
                <MailIcon className="size-4 text-marigold" />
              </CardDescription>
              <CardTitle className="font-mono text-2xl font-extrabold text-foreground">
                {fmtNum(data.openInvitationsCount)}
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-0 text-xs text-muted-foreground">
              {t('kpiInvitationsHint')}
            </CardContent>
          </Card>
        </Link>

        <Link
          href="/company/events"
          data-testid="company-awarded-events-kpi-card"
          className="block rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <Card className="h-full border-border bg-card shadow-xs transition-colors hover:border-primary/40">
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center justify-between text-xs font-semibold">
                <span>{t('kpiAwardedLabel')}</span>
                <FolderKanbanIcon className="size-4 text-marigold" />
              </CardDescription>
              <CardTitle className="font-mono text-2xl font-extrabold text-foreground">
                {fmtNum(s7Stats.activeAwardedEventsCount)}
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-0 text-xs text-muted-foreground">
              {t('kpiAwardedHint')}
            </CardContent>
          </Card>
        </Link>

        <Link
          href="/company/rfqs?status=quoted"
          data-testid="company-pending-quotes-kpi-card"
          className="block rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <Card className="h-full border-border bg-card shadow-xs transition-colors hover:border-primary/40">
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center justify-between text-xs font-semibold">
                <span>{t('kpiPendingQuotesLabel')}</span>
                <ShieldCheckIcon className="size-4 text-emerald-600" />
              </CardDescription>
              <CardTitle className="font-mono text-2xl font-extrabold text-foreground">
                {fmtNum(s7Stats.pendingVendorQuotesCount)}
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-0 text-xs text-muted-foreground">
              {t('kpiPendingQuotesHint')}
            </CardContent>
          </Card>
        </Link>

        <Link
          href="/company/payments"
          data-testid="company-net-payouts-kpi"
          className="block rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <Card className="h-full border-border bg-card shadow-xs transition-colors hover:border-primary/40">
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center justify-between text-xs font-semibold">
                <span>{t('kpiPayoutsLabel')}</span>
                <WalletIcon className="size-4 text-emerald-600" />
              </CardDescription>
              <CardTitle
                data-testid="company-net-payouts-value"
                className="text-2xl font-extrabold text-foreground"
              >
                <CurrencyDisplay amount={netPayoutsBdt} />
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-0 text-xs text-muted-foreground">
              {t('kpiPayoutsHint')}
            </CardContent>
          </Card>
        </Link>
      </div>

      {/* Monthly Bid & RFQ Quota Meters */}
      <div className="grid gap-4 lg:grid-cols-2">
        <CompanyDashboardQuotaSection quota={data.quota} />
        <CompanyRfqQuotaSection quota={s7Stats.rfqQuota} />
      </div>

      {/* Active Awarded Events — Checklist Progress (S8) */}
      <Card
        data-testid="company-active-events-progress-section"
        className="border-border bg-card shadow-xs"
      >
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base font-bold sm:text-lg">
              {t('activeEventsProgressTitle')}
            </CardTitle>
            <CardDescription>{t('activeEventsProgressDesc')}</CardDescription>
          </div>
          <Link
            href="/company/bookings"
            className={cn(
              buttonVariants({ variant: 'ghost', size: 'sm' }),
              'min-h-11 px-3 text-xs font-semibold text-primary sm:text-sm'
            )}
          >
            {t('viewBookingsCta')}
          </Link>
        </CardHeader>
        <CardContent>
          {activeEventsProgress.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-muted/20 p-6 text-center text-xs text-muted-foreground sm:text-sm">
              {t('activeEventsProgressEmpty')}
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {activeEventsProgress.map((evt) => (
                <Link
                  key={evt.id}
                  href={`/company/events/${evt.id}?tab=checklist`}
                  className="block space-y-3 rounded-xl border border-border bg-background/60 p-4 transition-colors hover:border-primary/40"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-foreground">
                        {evt.title}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatDhakaDate(evt.eventDate, locale)}
                      </p>
                    </div>
                    <EventStatusBadge status={evt.status} />
                  </div>
                  <ProgressBar
                    doneCount={evt.progress.doneCount}
                    totalCount={evt.progress.totalCount}
                    percentage={evt.progress.percentage}
                    label={t('activeEventProgressBarLabel')}
                    testId={`company-dashboard-event-progress-${evt.id}`}
                  />
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Newest Matching Open Jobs */}
      {!isVerified && data.context ? (
        <VerificationRequiredCard
          status={data.context.verificationStatus}
          rejectionReason={data.context.rejectionReason}
        />
      ) : (
        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-base font-bold sm:text-lg">
              {t('recentJobsTitle')}
            </CardTitle>
            <Link
              href="/company/jobs"
              className={cn(
                buttonVariants({ variant: 'ghost', size: 'sm' }),
                'min-h-11 px-3 text-xs font-semibold text-primary sm:text-sm'
              )}
            >
              {t('viewAllJobsCta')}
            </Link>
          </CardHeader>
          <CardContent>
            {data.newestMatchingJobs.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-muted/20 p-8 text-center">
                <div className="flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <BriefcaseIcon className="size-5" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-base font-bold text-foreground">
                    {t('recentJobsEmptyTitle')}
                  </h2>
                  <p className="max-w-md text-xs text-muted-foreground sm:text-sm">
                    {t('recentJobsEmptyBody')}
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {data.newestMatchingJobs.map((job) => (
                  <JobCard key={job.id} job={job} />
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
