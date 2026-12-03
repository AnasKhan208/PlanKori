import type { Metadata } from 'next';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  StoreIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { VendorCard } from '@/features/vendors/components/VendorCard';
import { VendorDirectoryFilters } from '@/features/vendors/components/VendorDirectoryFilters';
import { searchPublicVendors } from '@/features/vendors/queries';
import type {
  ParsedVendorDirectorySearchParams,
  RawVendorDirectorySearchParams,
} from '@/features/vendors/schemas';
import { Link } from '@/i18n/navigation';
import { toBengaliDigits } from '@/lib/utils/currency';
import {
  AVAILABILITY_MAX_WINDOW_DAYS,
  getDhakaDateWindow,
} from '@/lib/utils/date';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('vendorsDirectory');
  return {
    title: `${t('metaTitle')} | PlanKori`,
    description: t('metaDescription'),
  };
}

interface VendorsDirectoryPageProps {
  searchParams: Promise<RawVendorDirectorySearchParams>;
}

function buildPageHref(
  filters: ParsedVendorDirectorySearchParams,
  page: number
): string {
  const sp = new URLSearchParams();
  if (filters.q) sp.set('q', filters.q);
  if (filters.category) sp.set('category', filters.category);
  if (filters.division) sp.set('division', filters.division);
  if (filters.district) sp.set('district', filters.district);
  if (filters.priceMin !== null) sp.set('priceMin', String(filters.priceMin));
  if (filters.priceMax !== null) sp.set('priceMax', String(filters.priceMax));
  if (filters.pricingUnit) sp.set('pricingUnit', filters.pricingUnit);
  if (filters.minRating !== null)
    sp.set('minRating', String(filters.minRating));
  if (filters.date) sp.set('date', filters.date);
  if (filters.sort !== 'relevance') sp.set('sort', filters.sort);
  if (page > 1) sp.set('page', String(page));
  const qs = sp.toString();
  return qs ? `/vendors?${qs}` : '/vendors';
}

export default async function VendorsDirectoryPage({
  searchParams,
}: VendorsDirectoryPageProps) {
  const rawParams = await searchParams;
  const dateWindow = getDhakaDateWindow(AVAILABILITY_MAX_WINDOW_DAYS);

  const [locale, t, results] = await Promise.all([
    getLocale(),
    getTranslations('vendorsDirectory'),
    searchPublicVendors(rawParams),
  ]);

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const hasFilters = Boolean(
    results.filters.q ||
      results.filters.category ||
      results.filters.division ||
      results.filters.district ||
      results.filters.priceMin !== null ||
      results.filters.priceMax !== null ||
      results.filters.pricingUnit ||
      results.filters.minRating !== null ||
      results.filters.date ||
      results.filters.sort !== 'relevance'
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6 sm:py-12">
      <div className="space-y-2">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl lg:text-4xl">
          {t('title')}
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t('subtitle')}
        </p>
      </div>

      <VendorDirectoryFilters
        initialFilters={results.filters}
        categories={results.categories}
        minDate={dateWindow.start}
        maxDate={dateWindow.end}
      />

      <div className="flex items-center justify-between text-xs font-medium text-muted-foreground sm:text-sm">
        <span>{t('resultsCount', { count: fmtNum(results.totalCount) })}</span>
      </div>

      {results.items.length === 0 ? (
        <Card className="border-border bg-card shadow-xs">
          <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
              <StoreIcon className="size-6" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-bold text-foreground sm:text-lg">
                {t('emptyTitle')}
              </h2>
              <p className="max-w-md text-xs leading-relaxed text-muted-foreground sm:text-sm">
                {t('emptyBody')}
              </p>
            </div>
            {hasFilters && (
              <Link
                href="/vendors"
                className={cn(
                  buttonVariants({ variant: 'outline' }),
                  'mt-2 min-h-11 px-4 text-sm font-semibold'
                )}
              >
                {t('clearFiltersCta')}
              </Link>
            )}
          </CardContent>
        </Card>
      ) : (
        <div
          className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3"
          data-testid="vendor-directory-grid"
        >
          {results.items.map((vendor) => (
            <VendorCard key={vendor.id} vendor={vendor} />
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
              href={buildPageHref(results.filters, results.page - 1)}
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
              href={buildPageHref(results.filters, results.page + 1)}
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
