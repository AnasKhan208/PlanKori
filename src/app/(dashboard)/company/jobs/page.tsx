import type { Metadata } from 'next';
import {
  BriefcaseIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { JobCard } from '@/features/bidding/components/JobCard';
import { JobFilters } from '@/features/bidding/components/JobFilters';
import { VerificationRequiredCard } from '@/features/bidding/components/VerificationRequiredCard';
import {
  getCompanyBiddingContext,
  getCompanyMonthlyQuotaSummary,
  getCompanyPendingInvitationsCount,
  searchCompanyOpenJobs,
} from '@/features/bidding/queries';
import { SubscriptionRequiredCard } from '@/features/subscriptions/components/SubscriptionRequiredCard';
import type { ParsedJobBoardFilters } from '@/features/bidding/schemas';
import { Link } from '@/i18n/navigation';
import { toBengaliDigits } from '@/lib/utils/currency';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('bidding.jobs');
  return { title: t('metaTitle') };
}

interface CompanyJobsPageProps {
  searchParams: Promise<{
    tab?: string;
    q?: string;
    category?: string;
    division?: string;
    district?: string;
    budgetMin?: string;
    budgetMax?: string;
    guestsMin?: string;
    guestsMax?: string;
    dateFrom?: string;
    dateTo?: string;
    sort?: string;
    page?: string;
  }>;
}

function buildJobsPageHref(filters: ParsedJobBoardFilters, page: number): string {
  const sp = new URLSearchParams();
  if (filters.tab === 'invited') sp.set('tab', 'invited');
  if (filters.q) sp.set('q', filters.q);
  if (filters.category) sp.set('category', filters.category);
  if (filters.division) sp.set('division', filters.division);
  if (filters.district) sp.set('district', filters.district);
  if (filters.budgetMin !== null) sp.set('budgetMin', String(filters.budgetMin));
  if (filters.budgetMax !== null) sp.set('budgetMax', String(filters.budgetMax));
  if (filters.guestsMin !== null) sp.set('guestsMin', String(filters.guestsMin));
  if (filters.guestsMax !== null) sp.set('guestsMax', String(filters.guestsMax));
  if (filters.dateFrom) sp.set('dateFrom', filters.dateFrom);
  if (filters.dateTo) sp.set('dateTo', filters.dateTo);
  if (filters.sort !== 'newest') sp.set('sort', filters.sort);
  if (page > 1) sp.set('page', String(page));
  const qs = sp.toString();
  return qs ? `/company/jobs?${qs}` : '/company/jobs';
}

export default async function CompanyJobsPage({
  searchParams,
}: CompanyJobsPageProps) {
  const session = await requireRoleProfile('company');
  const rawParams = await searchParams;

  const [locale, t, context, quota] = await Promise.all([
    getLocale(),
    getTranslations('bidding.jobs'),
    getCompanyBiddingContext(session.userId),
    getCompanyMonthlyQuotaSummary(session.userId),
  ]);

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  if (!context || context.verificationStatus !== 'verified') {
    return (
      <div className="space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
            {t('title')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>

        <VerificationRequiredCard
          status={context?.verificationStatus ?? 'unsubmitted'}
          rejectionReason={context?.rejectionReason}
        />
      </div>
    );
  }

  if (!quota.canTransact) {
    const pendingInvitationsCount = await getCompanyPendingInvitationsCount(
      context.companyId
    );
    return (
      <div className="space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
            {t('title')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>

        <SubscriptionRequiredCard
          role="company"
          reason="companyJobBoard"
          pendingInvitationsCount={pendingInvitationsCount}
        />
      </div>
    );
  }

  const results = await searchCompanyOpenJobs(context.companyId, rawParams);

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          {t('title')}
        </h1>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      {/* All vs Invited Tabs */}
      <div
        role="tablist"
        aria-label={t('title')}
        className="flex gap-2 overflow-x-auto pb-1"
      >
        <Link
          role="tab"
          aria-selected={results.filters.tab === 'all'}
          href="/company/jobs"
          data-testid="jobs-tab-all"
          className={cn(
            'inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border px-4 text-xs font-semibold transition-colors sm:text-sm',
            results.filters.tab === 'all'
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-border bg-card text-foreground hover:bg-muted'
          )}
        >
          <span>{t('tabs.all')}</span>
        </Link>

        <Link
          role="tab"
          aria-selected={results.filters.tab === 'invited'}
          href="/company/jobs?tab=invited"
          data-testid="jobs-tab-invited"
          className={cn(
            'inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border px-4 text-xs font-semibold transition-colors sm:text-sm',
            results.filters.tab === 'invited'
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-border bg-card text-foreground hover:bg-muted'
          )}
        >
          <span>{t('tabs.invited', { count: fmtNum(results.invitedCount) })}</span>
        </Link>
      </div>

      <JobFilters
        initialFilters={results.filters}
        categories={results.categories}
      />

      <div className="flex items-center justify-between text-xs font-medium text-muted-foreground sm:text-sm">
        <span>{t('resultsCount', { count: fmtNum(results.totalCount) })}</span>
      </div>

      {results.items.length === 0 ? (
        <Card className="border-border bg-card shadow-xs">
          <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
              <BriefcaseIcon className="size-6" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-bold text-foreground sm:text-lg">
                {results.filters.tab === 'invited'
                  ? t('emptyInvitedTitle')
                  : t('emptyTitle')}
              </h2>
              <p className="max-w-md text-xs text-muted-foreground sm:text-sm">
                {results.filters.tab === 'invited'
                  ? t('emptyInvitedBody')
                  : t('emptyBody')}
              </p>
            </div>
            <Link
              href="/company/jobs"
              className={cn(
                buttonVariants({ variant: 'outline' }),
                'mt-2 min-h-11 px-4 text-sm font-semibold'
              )}
            >
              {t('clearFiltersCta')}
            </Link>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {results.items.map((job) => (
            <JobCard key={job.id} job={job} />
          ))}
        </div>
      )}

      {results.totalPages > 1 && (
        <nav
          aria-label={t('paginationLabel')}
          className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-6"
        >
          {results.page > 1 ? (
            <Link
              href={buildJobsPageHref(results.filters, results.page - 1)}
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
              page: fmtNum(results.page),
              totalPages: fmtNum(results.totalPages),
            })}
          </span>

          {results.page < results.totalPages ? (
            <Link
              href={buildJobsPageHref(results.filters, results.page + 1)}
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
