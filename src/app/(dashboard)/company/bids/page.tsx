import type { Metadata } from 'next';
import {
  BriefcaseIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  GavelIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { CompanyBidTrackerCard } from '@/features/bidding/components/CompanyBidTrackerCard';
import {
  getCompanyBiddingContext,
  getCompanyBidsList,
  type CompanyBidStatusFilter,
} from '@/features/bidding/queries';
import { getCompanyEventConversationMap } from '@/features/chat/queries';
import { Link } from '@/i18n/navigation';
import { toBengaliDigits } from '@/lib/utils/currency';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('bidding.bidsList');
  return { title: t('metaTitle') };
}

interface CompanyBidsPageProps {
  searchParams: Promise<{
    status?: string;
    page?: string;
  }>;
}

const BID_STATUS_TABS: readonly CompanyBidStatusFilter[] = [
  'all',
  'submitted',
  'shortlisted',
  'accepted',
  'rejected',
  'withdrawn',
  'expired',
];

function buildBidsHref(status: CompanyBidStatusFilter, page = 1): string {
  const sp = new URLSearchParams();
  if (status !== 'all') sp.set('status', status);
  if (page > 1) sp.set('page', String(page));
  const qs = sp.toString();
  return qs ? `/company/bids?${qs}` : '/company/bids';
}

export default async function CompanyBidsPage({
  searchParams,
}: CompanyBidsPageProps) {
  const session = await requireRoleProfile('company');
  const rawParams = await searchParams;

  const [locale, t, context] = await Promise.all([
    getLocale(),
    getTranslations('bidding.bidsList'),
    getCompanyBiddingContext(session.userId),
  ]);

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const result = context
    ? await getCompanyBidsList(context.companyId, {
        status: rawParams.status,
        page: rawParams.page,
      })
    : {
        items: [],
        totalCount: 0,
        page: 1,
        pageSize: 20,
        totalPages: 1,
        statusFilter: 'all' as CompanyBidStatusFilter,
        counts: {
          all: 0,
          submitted: 0,
          shortlisted: 0,
          accepted: 0,
          rejected: 0,
          withdrawn: 0,
          expired: 0,
        },
      };

  const conversationIdByEventId = await getCompanyEventConversationMap(
    result.items.map((bid) => bid.eventId)
  );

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
          href="/company/jobs"
          className={cn(
            buttonVariants({ variant: 'default' }),
            'min-h-11 w-full gap-2 px-4 text-sm font-semibold sm:w-auto'
          )}
        >
          <BriefcaseIcon className="size-4" />
          <span>{t('browseJobsCta')}</span>
        </Link>
      </div>

      {/* Status Filter Tabs */}
      <div
        role="tablist"
        aria-label={t('title')}
        className="flex gap-2 overflow-x-auto pb-1"
      >
        {BID_STATUS_TABS.map((tab) => {
          const isActive = result.statusFilter === tab;

          return (
            <Link
              key={tab}
              role="tab"
              aria-selected={isActive}
              href={buildBidsHref(tab, 1)}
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
              <GavelIcon className="size-6" />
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
              href="/company/jobs"
              className={cn(
                buttonVariants({ variant: 'default' }),
                'mt-2 min-h-11 gap-2 px-5 text-sm font-semibold'
              )}
            >
              <BriefcaseIcon className="size-4" />
              <span>{t('browseJobsCta')}</span>
            </Link>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {result.items.map((bid) => (
            <CompanyBidTrackerCard
              key={bid.id}
              bid={bid}
              conversationId={conversationIdByEventId[bid.eventId]}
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
              href={buildBidsHref(result.statusFilter, result.page - 1)}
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
              href={buildBidsHref(result.statusFilter, result.page + 1)}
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
