import type { Metadata } from 'next';
import {
  FileSpreadsheetIcon,
  FolderKanbanIcon,
  SearchIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { VerificationRequiredCard } from '@/features/bidding/components/VerificationRequiredCard';
import { RfqCard } from '@/features/rfq/components/RfqCard';
import { CompanyRfqQuotaSection } from '@/features/rfq/components/RfqQuotaSections';
import { getCompanyRfqsList } from '@/features/rfq/queries';
import { COMPANY_RFQ_TABS } from '@/features/rfq/schemas';
import { Link } from '@/i18n/navigation';
import { toBengaliDigits } from '@/lib/utils/currency';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('rfq.companyList');
  return { title: t('metaTitle') };
}

interface CompanyRfqsPageProps {
  searchParams: Promise<{ status?: string; q?: string; page?: string }>;
}

export default async function CompanyRfqsPage({
  searchParams,
}: CompanyRfqsPageProps) {
  const sp = await searchParams;
  const session = await requireRoleProfile('company');
  const [locale, t, data] = await Promise.all([
    getLocale(),
    getTranslations('rfq.companyList'),
    getCompanyRfqsList(session.userId, sp),
  ]);

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const isVerified = data.context?.verificationStatus === 'verified';

  function buildTabHref(tab: string, page = 1) {
    const usp = new URLSearchParams();
    if (tab !== 'all') usp.set('status', tab);
    if (data.q) usp.set('q', data.q);
    if (page > 1) usp.set('page', String(page));
    const qs = usp.toString();
    return qs ? `/company/rfqs?${qs}` : '/company/rfqs';
  }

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
            buttonVariants({ variant: 'default' }),
            'min-h-11 w-full gap-2 px-4 text-sm font-semibold sm:w-auto'
          )}
        >
          <FolderKanbanIcon className="size-4" />
          <span>{t('awardedEventsCta')}</span>
        </Link>
      </div>

      {!isVerified && data.context ? (
        <VerificationRequiredCard
          status={data.context.verificationStatus}
          rejectionReason={data.context.rejectionReason}
        />
      ) : (
        <>
          <CompanyRfqQuotaSection quota={data.quota} />

          {/* Status Tabs */}
          <div className="flex flex-wrap gap-2">
            {COMPANY_RFQ_TABS.map((tab) => {
              const isActive = data.tab === tab;
              return (
                <Link
                  key={tab}
                  href={buildTabHref(tab)}
                  data-testid={`company-rfq-tab-${tab}`}
                  className={cn(
                    'inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors sm:text-sm',
                    isActive
                      ? 'bg-primary text-primary-foreground'
                      : 'border border-border bg-card text-foreground hover:bg-muted'
                  )}
                >
                  <span>{t(`tabs.${tab}`)}</span>
                  <span
                    className={cn(
                      'rounded-full px-1.5 py-0.5 font-mono text-[11px]',
                      isActive
                        ? 'bg-primary-foreground/20 text-primary-foreground'
                        : 'bg-muted text-muted-foreground'
                    )}
                  >
                    {fmtNum(data.counts[tab])}
                  </span>
                </Link>
              );
            })}
          </div>

          {/* Search by vendor name */}
          <form
            method="GET"
            action="/company/rfqs"
            className="flex flex-col gap-2 sm:flex-row"
          >
            {data.tab !== 'all' && (
              <input type="hidden" name="status" value={data.tab} />
            )}
            <div className="relative flex-1">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                name="q"
                defaultValue={data.q}
                placeholder={t('searchPlaceholder')}
                className="min-h-11 pl-9"
              />
            </div>
            <Button
              type="submit"
              variant="outline"
              className="min-h-11 px-5 font-semibold"
            >
              {t('searchButton')}
            </Button>
          </form>

          {data.items.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-muted/20 p-10 text-center">
              <div className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                <FileSpreadsheetIcon className="size-6" />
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
                <FolderKanbanIcon className="size-4" />
                <span>{t('awardedEventsCta')}</span>
              </Link>
            </div>
          ) : (
            <div className="space-y-4">
              {data.items.map((rfq) => (
                <RfqCard
                  key={rfq.id}
                  rfq={rfq}
                  perspective="company"
                  href={`/company/rfqs/${rfq.id}`}
                />
              ))}
            </div>
          )}

          {data.totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-border pt-4">
              <Link
                href={buildTabHref(data.tab, Math.max(1, data.page - 1))}
                aria-disabled={data.page <= 1}
                className={cn(
                  buttonVariants({ variant: 'outline', size: 'sm' }),
                  'min-h-11 px-4',
                  data.page <= 1 && 'pointer-events-none opacity-50'
                )}
              >
                {t('prevPage')}
              </Link>
              <span className="font-mono text-xs text-muted-foreground">
                {fmtNum(data.page)} / {fmtNum(data.totalPages)}
              </span>
              <Link
                href={buildTabHref(
                  data.tab,
                  Math.min(data.totalPages, data.page + 1)
                )}
                aria-disabled={data.page >= data.totalPages}
                className={cn(
                  buttonVariants({ variant: 'outline', size: 'sm' }),
                  'min-h-11 px-4',
                  data.page >= data.totalPages && 'pointer-events-none opacity-50'
                )}
              >
                {t('nextPage')}
              </Link>
            </div>
          )}
        </>
      )}
    </div>
  );
}
