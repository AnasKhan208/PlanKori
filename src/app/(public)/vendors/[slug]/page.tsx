import type { Metadata } from 'next';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import {
  ArrowLeftIcon,
  AwardIcon,
  CalendarDaysIcon,
  CheckCircle2Icon,
  MapPinIcon,
  PackageIcon,
  SparklesIcon,
  StarIcon,
  StoreIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { PublicVendorSendRfqButton } from '@/features/rfq/components/PublicVendorSendRfqButton';
import { getEligibleEventsForPublicVendorRfq } from '@/features/rfq/queries';
import { PublicVendorCalendar } from '@/features/vendors/components/PublicVendorCalendar';
import {
  getActiveVendorCategories,
  getPublicVendorBySlug,
} from '@/features/vendors/queries';
import { Link } from '@/i18n/navigation';
import {
  getDistrictLabel,
  getDivisionLabel,
} from '@/lib/constants/bd-locations';
import { toBengaliDigits } from '@/lib/utils/currency';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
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

interface PublicVendorProfilePageProps {
  params: Promise<{
    slug: string;
  }>;
}

export async function generateMetadata({
  params,
}: PublicVendorProfilePageProps): Promise<Metadata> {
  const { slug } = await params;
  const detail = await getPublicVendorBySlug(slug);
  if (!detail) {
    return { title: 'Vendor Not Found | PlanKori' };
  }

  return {
    title: `${detail.vendor.businessName} | PlanKori`,
    description:
      detail.vendor.tagline ??
      detail.vendor.description?.slice(0, 160) ??
      undefined,
  };
}

export default async function PublicVendorProfilePage({
  params,
}: PublicVendorProfilePageProps) {
  const { slug } = await params;
  const [locale, t, tUnits, detail, categories] = await Promise.all([
    getLocale(),
    getTranslations('vendorsDirectory.detail'),
    getTranslations('vendors.pricingUnits'),
    getPublicVendorBySlug(slug),
    getActiveVendorCategories(),
  ]);

  if (!detail) {
    notFound();
  }

  const { vendor, services, availability, previewWindowStart, previewWindowEnd } =
    detail;

  const rfqEligibility = await getEligibleEventsForPublicVendorRfq(
    vendor.id,
    services,
    availability,
    categories,
    vendor.acceptsRfqs
  );

  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const primaryCategoryName =
    locale === 'bn'
      ? vendor.primaryCategoryNameBn
      : vendor.primaryCategoryNameEn;

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 sm:py-10">
      <div>
        <Link
          href="/vendors"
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
          {vendor.coverUrl && (
            <Image
              src={vendor.coverUrl}
              alt={vendor.businessName}
              fill
              unoptimized
              className="object-cover"
            />
          )}
          {vendor.isFeatured && (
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
              {vendor.logoUrl ? (
                <Image
                  src={vendor.logoUrl}
                  alt={vendor.businessName}
                  width={80}
                  height={80}
                  unoptimized
                  className="size-full object-cover"
                />
              ) : (
                <StoreIcon className="size-8 text-primary" />
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-extrabold tracking-tight text-foreground sm:text-2xl lg:text-3xl">
                  {vendor.businessName}
                </h1>
                <VerificationBadge status="verified" />
                {primaryCategoryName && (
                  <Badge variant="outline">{primaryCategoryName}</Badge>
                )}
                {!vendor.acceptsRfqs && (
                  <Badge
                    variant="secondary"
                    data-testid="public-vendor-not-accepting-badge"
                  >
                    {t('notAcceptingRfqsBadge')}
                  </Badge>
                )}
              </div>

              {vendor.tagline && (
                <p className="text-sm font-medium text-muted-foreground sm:text-base">
                  {vendor.tagline}
                </p>
              )}

              {vendor.division && (
                <p className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground sm:text-sm">
                  <MapPinIcon className="size-4 text-primary" />
                  <span>
                    {getDivisionLabel(vendor.division, locale)}
                    {vendor.district
                      ? `, ${getDistrictLabel(vendor.district, locale)}`
                      : ''}
                  </span>
                </p>
              )}
            </div>

            {rfqEligibility && (
              <div className="shrink-0">
                <PublicVendorSendRfqButton
                  vendor={{
                    id: vendor.id,
                    businessName: vendor.businessName,
                    primaryCategoryId: vendor.primaryCategoryId,
                  }}
                  eligibility={rfqEligibility}
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-3 gap-3 border-t border-border pt-4">
            <div className="rounded-xl bg-muted/40 p-3">
              <p className="text-xs text-muted-foreground">{t('ratingLabel')}</p>
              <p className="mt-1 flex items-center gap-1 font-mono text-base font-extrabold text-foreground">
                <StarIcon className="size-4 fill-marigold text-marigold" />
                <span>{vendor.avgRating.toFixed(1)}</span>
                <span className="font-sans text-xs font-normal text-muted-foreground">
                  ({fmtNum(vendor.reviewCount)})
                </span>
              </p>
            </div>

            <div className="rounded-xl bg-muted/40 p-3">
              <p className="text-xs text-muted-foreground">
                {t('completedBookingsLabel')}
              </p>
              <p className="mt-1 flex items-center gap-1.5 font-mono text-base font-extrabold text-foreground">
                <AwardIcon className="size-4 text-primary" />
                <span>{fmtNum(vendor.completedBookingsCount)}</span>
              </p>
            </div>

            <div className="rounded-xl bg-muted/40 p-3">
              <p className="text-xs text-muted-foreground">
                {t('activePackagesLabel')}
              </p>
              <p className="mt-1 flex items-center gap-1.5 font-mono text-base font-extrabold text-foreground">
                <PackageIcon className="size-4 text-primary" />
                <span>{fmtNum(services.length)}</span>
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
            {vendor.description ? (
              <p className="whitespace-pre-line text-sm leading-relaxed text-foreground/90">
                {vendor.description}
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
            {vendor.serviceAreas.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {vendor.serviceAreas.map((area) => (
                  <Badge key={area} variant="default" className="px-3 py-1">
                    {getDivisionLabel(area, locale)}
                  </Badge>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {vendor.division
                  ? getDivisionLabel(vendor.division, locale)
                  : '—'}
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Active Service Packages */}
      <Card className="border-border bg-card shadow-xs">
        <CardHeader>
          <CardTitle className="text-base font-bold sm:text-lg">
            {t('packagesTitle')}
          </CardTitle>
          <CardDescription>{t('packagesDesc')}</CardDescription>
        </CardHeader>
        <CardContent>
          {services.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noPackagesYet')}</p>
          ) : (
            <div className="grid gap-5 md:grid-cols-2">
              {services.map((service) => (
                <div
                  key={service.id}
                  data-testid={`public-service-card-${service.id}`}
                  className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-background/50 p-4"
                >
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <Badge variant="outline">
                          {locale === 'bn'
                            ? service.categoryNameBn
                            : service.categoryNameEn}
                        </Badge>
                        <h3 className="text-base font-bold text-foreground sm:text-lg">
                          {service.title}
                        </h3>
                      </div>

                      <div className="text-right">
                        <CurrencyDisplay
                          amount={service.basePrice}
                          className="text-lg font-extrabold text-primary"
                        />
                        <p className="text-xs text-muted-foreground">
                          / {tUnits(service.pricingUnit)}
                        </p>
                      </div>
                    </div>

                    <p className="whitespace-pre-line text-xs leading-relaxed text-muted-foreground sm:text-sm">
                      {service.description}
                    </p>

                    <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                      <span className="rounded-md bg-muted px-2.5 py-1 font-medium">
                        {t('minOrderLabel', { qty: fmtNum(service.minOrderQty) })}
                      </span>
                      {service.maxCapacity !== null && (
                        <span className="rounded-md bg-muted px-2.5 py-1 font-medium">
                          {t('maxCapacityLabel', {
                            qty: fmtNum(service.maxCapacity),
                          })}
                        </span>
                      )}
                    </div>

                    {service.inclusions.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <p className="text-xs font-bold text-foreground">
                          {t('inclusionsHeading')}
                        </p>
                        <ul className="space-y-1">
                          {service.inclusions.map((inc, idx) => (
                            <li
                              key={`${idx}-${inc}`}
                              className="flex items-start gap-1.5 text-xs text-foreground/85"
                            >
                              <CheckCircle2Icon className="mt-0.5 size-3.5 shrink-0 text-primary" />
                              <span>{inc}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>

                  {service.portfolioImages.length > 0 && (
                    <div className="grid grid-cols-2 gap-2.5 pt-2 sm:grid-cols-3">
                      {service.portfolioImages.map((imgUrl, idx) => (
                        <div
                          key={imgUrl}
                          className="relative aspect-[4/3] overflow-hidden rounded-lg border border-border bg-muted/40"
                        >
                          <Image
                            src={imgUrl}
                            alt={`${service.title} ${idx + 1}`}
                            fill
                            unoptimized
                            className="object-cover"
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Read-Only 90-Day Calendar Preview */}
      <Card className="border-border bg-card shadow-xs">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base font-bold sm:text-lg">
            <CalendarDaysIcon className="size-5 text-primary" />
            <span>{t('availabilityTitle')}</span>
          </CardTitle>
          <CardDescription>{t('availabilityDesc')}</CardDescription>
        </CardHeader>
        <CardContent>
          <PublicVendorCalendar
            minDate={previewWindowStart}
            maxDate={previewWindowEnd}
            items={availability}
          />
        </CardContent>
      </Card>
    </div>
  );
}
