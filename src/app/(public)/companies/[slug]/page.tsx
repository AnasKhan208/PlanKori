import type { Metadata } from 'next';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import {
  ArrowLeftIcon,
  AwardIcon,
  Building2Icon,
  CalendarIcon,
  MapPinIcon,
  SparklesIcon,
  StarIcon,
  UsersIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { getPublicCompanyBySlug } from '@/features/profiles/queries';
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
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface PublicCompanyProfilePageProps {
  params: Promise<{
    slug: string;
  }>;
}

export async function generateMetadata({
  params,
}: PublicCompanyProfilePageProps): Promise<Metadata> {
  const { slug } = await params;
  const company = await getPublicCompanyBySlug(slug);
  if (!company) {
    return { title: 'Company Not Found | PlanKori' };
  }

  return {
    title: `${company.company_name} | PlanKori`,
    description: company.tagline ?? company.description?.slice(0, 160) ?? undefined,
  };
}

export default async function PublicCompanyProfilePage({
  params,
}: PublicCompanyProfilePageProps) {
  const { slug } = await params;
  const [locale, t, company] = await Promise.all([
    getLocale(),
    getTranslations('companiesDirectory.detail'),
    getPublicCompanyBySlug(slug),
  ]);

  if (!company) {
    notFound();
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 sm:py-10">
      <div>
        <Link
          href="/companies"
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'sm' }),
            'min-h-11 gap-1.5 px-3 text-xs font-semibold sm:text-sm'
          )}
        >
          <ArrowLeftIcon className="size-4" />
          <span>{t('backToDirectory')}</span>
        </Link>
      </div>

      {/* Hero Cover + Identity Card */}
      <Card className="overflow-hidden border-border bg-card shadow-xs">
        <div className="relative h-44 w-full bg-gradient-to-r from-primary/20 via-primary/5 to-marigold-tint sm:h-60">
          {company.cover_url && (
            <Image
              src={company.cover_url}
              alt={company.company_name}
              fill
              unoptimized
              className="object-cover"
            />
          )}
          {company.is_featured && (
            <Badge
              variant="warning"
              className="absolute top-4 right-4 gap-1 shadow-xs"
            >
              <SparklesIcon className="size-3.5" />
              <span>{t('featuredBadge')}</span>
            </Badge>
          )}
        </div>

        <CardContent className="space-y-4 p-5 sm:p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            <div className="relative flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl border-2 border-card bg-muted shadow-xs">
              {company.logo_url ? (
                <Image
                  src={company.logo_url}
                  alt={company.company_name}
                  width={80}
                  height={80}
                  unoptimized
                  className="size-full object-cover"
                />
              ) : (
                <Building2Icon className="size-8 text-primary" />
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-xl font-extrabold tracking-tight text-foreground sm:text-2xl lg:text-3xl">
                  {company.company_name}
                </h1>
                <VerificationBadge status="verified" />
              </div>

              {company.tagline && (
                <p className="text-sm font-medium text-muted-foreground sm:text-base">
                  {company.tagline}
                </p>
              )}

              {company.division && (
                <p className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground sm:text-sm">
                  <MapPinIcon className="size-4 text-primary" />
                  <span>
                    {getDivisionLabel(company.division, locale)}
                    {company.district
                      ? `, ${getDistrictLabel(company.district, locale)}`
                      : ''}
                  </span>
                </p>
              )}
            </div>
          </div>

          {/* Stats Row */}
          <div className="grid grid-cols-2 gap-3 border-t border-border pt-4 sm:grid-cols-4">
            <div className="rounded-xl bg-muted/40 p-3">
              <p className="text-xs text-muted-foreground">{t('ratingLabel')}</p>
              <p className="mt-1 flex items-center gap-1 font-mono text-base font-extrabold text-foreground">
                <StarIcon className="size-4 fill-marigold text-marigold" />
                <span>{Number(company.avg_rating).toFixed(1)}</span>
                <span className="font-sans text-xs font-normal text-muted-foreground">
                  ({company.review_count})
                </span>
              </p>
            </div>

            <div className="rounded-xl bg-muted/40 p-3">
              <p className="text-xs text-muted-foreground">
                {t('completedEventsLabel')}
              </p>
              <p className="mt-1 flex items-center gap-1.5 font-mono text-base font-extrabold text-foreground">
                <AwardIcon className="size-4 text-primary" />
                <span>{company.completed_events_count}</span>
              </p>
            </div>

            <div className="rounded-xl bg-muted/40 p-3">
              <p className="text-xs text-muted-foreground">
                {t('establishedLabel')}
              </p>
              <p className="mt-1 flex items-center gap-1.5 font-mono text-base font-extrabold text-foreground">
                <CalendarIcon className="size-4 text-primary" />
                <span>{company.established_year ?? '—'}</span>
              </p>
            </div>

            <div className="rounded-xl bg-muted/40 p-3">
              <p className="text-xs text-muted-foreground">
                {t('teamSizeLabel')}
              </p>
              <p className="mt-1 flex items-center gap-1.5 font-mono text-base font-extrabold text-foreground">
                <UsersIcon className="size-4 text-primary" />
                <span>{company.team_size ?? '—'}</span>
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* About & Service Areas */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="border-border bg-card shadow-xs lg:col-span-8">
          <CardHeader>
            <CardTitle className="text-base font-bold sm:text-lg">
              {t('aboutTitle')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {company.description ? (
              <p className="whitespace-pre-line text-sm leading-relaxed text-foreground/90">
                {company.description}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                {t('noDescriptionYet')}
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-xs lg:col-span-4">
          <CardHeader>
            <CardTitle className="text-base font-bold sm:text-lg">
              {t('serviceAreasTitle')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {company.service_areas.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {company.service_areas.map((area) => (
                  <Badge key={area} variant="default" className="px-3 py-1">
                    {getDivisionLabel(area, locale)}
                  </Badge>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {company.division
                  ? getDivisionLabel(company.division, locale)
                  : '—'}
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Portfolio Gallery */}
      <Card className="border-border bg-card shadow-xs">
        <CardHeader>
          <CardTitle className="text-base font-bold sm:text-lg">
            {t('portfolioTitle')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {company.portfolio_images.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t('noPortfolioYet')}
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {company.portfolio_images.map((imgUrl, index) => (
                <div
                  key={imgUrl}
                  className="relative aspect-[4/3] overflow-hidden rounded-xl border border-border bg-muted/40"
                >
                  <Image
                    src={imgUrl}
                    alt={t('portfolioImageAlt', {
                      name: company.company_name,
                      index: index + 1,
                    })}
                    fill
                    unoptimized
                    className="object-cover"
                  />
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
