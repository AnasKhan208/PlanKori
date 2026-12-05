import type { Metadata } from 'next';
import { FileSpreadsheetIcon, PackageIcon } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { VerificationRequiredCard } from '@/features/bidding/components/VerificationRequiredCard';
import { RfqCard } from '@/features/rfq/components/RfqCard';
import { VendorQuotationQuotaSection } from '@/features/rfq/components/RfqQuotaSections';
import { getVendorRfqsList } from '@/features/rfq/queries';
import { VENDOR_RFQ_TABS } from '@/features/rfq/schemas';
import { Link } from '@/i18n/navigation';
import { toBengaliDigits } from '@/lib/utils/currency';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('rfq.vendorInbox');
  return { title: t('metaTitle') };
}

interface VendorRfqsPageProps {
  searchParams: Promise<{ tab?: string; page?: string }>;
}

export default async function VendorRfqsPage({
  searchParams,
}: VendorRfqsPageProps) {
  const sp = await searchParams;
  const session = await requireRoleProfile('vendor');
  const [locale, t, data] = await Promise.all([
    getLocale(),
    getTranslations('rfq.vendorInbox'),
    getVendorRfqsList(session.userId, sp),
  ]);

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const isVerified = data.context?.verificationStatus === 'verified';

  function buildTabHref(tab: string, page = 1) {
    const usp = new URLSearchParams();
    if (tab !== 'new') usp.set('tab', tab);
    if (page > 1) usp.set('page', String(page));
    const qs = usp.toString();
    return qs ? `/vendor/rfqs?${qs}` : '/vendor/rfqs';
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
          href="/vendor/services"
          className={cn(
            buttonVariants({ variant: 'outline' }),
            'min-h-11 w-full gap-2 px-4 text-sm font-semibold sm:w-auto'
          )}
        >
          <PackageIcon className="size-4" />
          <span>{t('manageServicesCta')}</span>
        </Link>
      </div>

      {!isVerified && data.context ? (
        <VerificationRequiredCard
          status={data.context.verificationStatus}
        />
      ) : (
        <>
          <VendorQuotationQuotaSection quota={data.quota} />

          {/* Inbox Tabs */}
          <div className="flex flex-wrap gap-2">
            {VENDOR_RFQ_TABS.map((tab) => {
              const isActive = data.tab === tab;
              return (
                <Link
                  key={tab}
                  href={buildTabHref(tab)}
                  data-testid={`vendor-rfq-tab-${tab}`}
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
                href="/vendor/services"
                className={cn(
                  buttonVariants({ variant: 'default' }),
                  'min-h-11 gap-2 px-5 text-sm font-semibold'
                )}
              >
                <PackageIcon className="size-4" />
                <span>{t('manageServicesCta')}</span>
              </Link>
            </div>
          ) : (
            <div className="space-y-4">
              {data.items.map((rfq) => (
                <RfqCard
                  key={rfq.id}
                  rfq={rfq}
                  perspective="vendor"
                  href={`/vendor/rfqs/${rfq.id}`}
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
