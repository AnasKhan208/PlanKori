import type { Metadata } from 'next';
import Image from 'next/image';
import {
  AwardIcon,
  Building2Icon,
  ChevronLeftIcon,
  ChevronRightIcon,
  MapPinIcon,
  SparklesIcon,
  StarIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { CompanyDirectoryFilters } from '@/features/profiles/components/CompanyDirectoryFilters';
import { searchPublicCompanies } from '@/features/profiles/queries';
import { Link } from '@/i18n/navigation';
import {
  getDistrictLabel,
  getDivisionLabel,
} from '@/lib/constants/bd-locations';
import { VerificationBadge } from '@/components/shared/VerificationBadge';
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
  const t = await getTranslations('companiesDirectory');
  return {
    title: `${t('metaTitle')} | PlanKori`,
    description: t('metaDescription'),
  };
}

interface CompaniesDirectoryPageProps {
  searchParams: Promise<{
    q?: string;
    division?: string;
    sort?: string;
    page?: string;
  }>;
}

function buildPageHref(params: {
  q: string;
  division: string;
  sort: string;
  page: number;
}): string {
  const sp = new URLSearchParams();
  if (params.q) sp.set('q', params.q);
  if (params.division) sp.set('division', params.division);
  if (params.sort && params.sort !== 'featured') sp.set('sort', params.sort);
  if (params.page > 1) sp.set('page', String(params.page));
  const qs = sp.toString();
  return qs ? `/companies?${qs}` : '/companies';
}

export default async function CompaniesDirectoryPage({
  searchParams,
}: CompaniesDirectoryPageProps) {
  const rawParams = await searchParams;
  const [locale, t, results] = await Promise.all([
    getLocale(),
    getTranslations('companiesDirectory'),
    searchPublicCompanies({
      q: rawParams.q,
      division: rawParams.division,
      sort: rawParams.sort,
      page: rawParams.page,
    }),
  ]);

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

      <CompanyDirectoryFilters
        initialQuery={results.query}
        initialDivision={results.division}
        initialSort={results.sort}
      />

      <div className="flex items-center justify-between text-xs font-medium text-muted-foreground sm:text-sm">
        <span>{t('resultsCount', { count: results.totalCount })}</span>
      </div>

      {results.items.length === 0 ? (
        <Card className="border-border bg-card shadow-xs">
          <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Building2Icon className="size-6" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-bold text-foreground sm:text-lg">
                {t('emptyTitle')}
              </h2>
              <p className="max-w-md text-xs leading-relaxed text-muted-foreground sm:text-sm">
                {t('emptyBody')}
              </p>
            </div>
            {(results.query ||
              results.division ||
              results.sort !== 'featured') && (
              <Link
                href="/companies"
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
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {results.items.map((comp) => (
            <Link
              key={comp.id}
              href={`/companies/${comp.slug}`}
              className="group block rounded-2xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <Card className="flex h-full flex-col overflow-hidden border-border bg-card shadow-xs transition-colors group-hover:border-primary/45">
                <div className="relative h-36 w-full bg-gradient-to-r from-primary/15 via-primary/5 to-marigold-tint/60">
                  {comp.cover_url && (
                    <Image
                      src={comp.cover_url}
                      alt={comp.company_name}
                      fill
                      unoptimized
                      className="object-cover"
                    />
                  )}
                  {comp.is_featured && (
                    <Badge
                      variant="warning"
                      className="absolute top-3 right-3 gap-1 shadow-xs"
                    >
                      <SparklesIcon className="size-3" />
                      <span>{t('featuredBadge')}</span>
                    </Badge>
                  )}
                </div>

                <CardHeader className="space-y-2.5 pb-3">
                  <div className="flex items-start gap-3">
                    <div className="relative flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted/50">
                      {comp.logo_url ? (
                        <Image
                          src={comp.logo_url}
                          alt={comp.company_name}
                          width={48}
                          height={48}
                          unoptimized
                          className="size-full object-cover"
                        />
                      ) : (
                        <Building2Icon className="size-5 text-primary" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <CardTitle className="line-clamp-1 text-base font-bold text-foreground group-hover:text-primary">
                        {comp.company_name}
                      </CardTitle>
                      <VerificationBadge status="verified" />
                    </div>
                  </div>

                  {comp.tagline && (
                    <CardDescription className="line-clamp-2 text-xs leading-relaxed sm:text-sm">
                      {comp.tagline}
                    </CardDescription>
                  )}
                </CardHeader>

                <CardContent className="mt-auto space-y-3 pt-0">
                  {comp.division && (
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <MapPinIcon className="size-3.5 shrink-0 text-primary" />
                      <span className="truncate">
                        {getDivisionLabel(comp.division, locale)}
                        {comp.district
                          ? `, ${getDistrictLabel(comp.district, locale)}`
                          : ''}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center justify-between border-t border-border/70 pt-3 text-xs">
                    <span className="inline-flex items-center gap-1 font-semibold text-foreground">
                      <StarIcon className="size-3.5 fill-marigold text-marigold" />
                      <span className="font-mono">
                        {Number(comp.avg_rating).toFixed(1)}
                      </span>
                      <span className="font-normal text-muted-foreground">
                        ({comp.review_count})
                      </span>
                    </span>

                    <span className="inline-flex items-center gap-1 text-muted-foreground">
                      <AwardIcon className="size-3.5 text-primary" />
                      <span className="font-mono font-semibold text-foreground">
                        {comp.completed_events_count}
                      </span>
                      <span>{t('completedEventsShort')}</span>
                    </span>
                  </div>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}

      {/* URL-Synced Pagination */}
      {results.totalPages > 1 && (
        <nav
          aria-label={t('paginationLabel')}
          className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-6"
        >
          {results.page > 1 ? (
            <Link
              href={buildPageHref({
                q: results.query,
                division: results.division,
                sort: results.sort,
                page: results.page - 1,
              })}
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
              page: results.page,
              totalPages: results.totalPages,
            })}
          </span>

          {results.page < results.totalPages ? (
            <Link
              href={buildPageHref({
                q: results.query,
                division: results.division,
                sort: results.sort,
                page: results.page + 1,
              })}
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
