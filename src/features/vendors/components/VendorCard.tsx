import Image from 'next/image';
import {
  AwardIcon,
  ClockIcon,
  MapPinIcon,
  PackageIcon,
  SparklesIcon,
  StarIcon,
  StoreIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { PublicVendorSearchItem } from '@/features/vendors/queries';
import { Link } from '@/i18n/navigation';
import {
  getDistrictLabel,
  getDivisionLabel,
} from '@/lib/constants/bd-locations';
import { toBengaliDigits } from '@/lib/utils/currency';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { VerificationBadge } from '@/components/shared/VerificationBadge';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

interface VendorCardProps {
  vendor: PublicVendorSearchItem;
  footerSlot?: React.ReactNode;
}

export function VendorCard({ vendor, footerSlot }: VendorCardProps) {
  const locale = useLocale();
  const t = useTranslations('vendorsDirectory.card');

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const categoryName =
    locale === 'bn'
      ? vendor.primaryCategoryNameBn
      : vendor.primaryCategoryNameEn;

  const cardInner = (
    <Card className="flex h-full flex-col overflow-hidden border-border bg-card shadow-xs transition-colors group-hover:border-primary/45">
      <div className="relative h-36 w-full bg-gradient-to-r from-primary/15 via-primary/5 to-marigold-tint/60">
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
            data-testid="vendor-featured-badge"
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
            {vendor.logoUrl ? (
              <Image
                src={vendor.logoUrl}
                alt={vendor.businessName}
                width={48}
                height={48}
                unoptimized
                className="size-full object-cover"
              />
            ) : (
              <StoreIcon className="size-5 text-primary" />
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <CardTitle className="line-clamp-1 text-base font-bold text-foreground group-hover:text-primary">
              {footerSlot ? (
                <Link
                  href={`/vendors/${vendor.slug}`}
                  target="_blank"
                  className="hover:underline"
                >
                  {vendor.businessName}
                </Link>
              ) : (
                vendor.businessName
              )}
            </CardTitle>
            <div className="flex flex-wrap items-center gap-1.5">
              <VerificationBadge status="verified" />
              {categoryName && (
                <Badge variant="outline" className="text-[11px]">
                  {categoryName}
                </Badge>
              )}
            </div>
          </div>
        </div>

        {vendor.tagline && (
          <CardDescription className="line-clamp-2 text-xs leading-relaxed sm:text-sm">
            {vendor.tagline}
          </CardDescription>
        )}
      </CardHeader>

      <CardContent className="mt-auto space-y-3 pt-0">
        {!vendor.acceptsRfqs && (
          <Badge
            variant="secondary"
            data-testid="vendor-not-accepting-rfqs-badge"
            className="text-[11px]"
          >
            {t('notAcceptingRfqsBadge')}
          </Badge>
        )}

        {vendor.tentativeOnDate && (
          <Badge
            variant="warning"
            data-testid="tentative-date-hint"
            className="gap-1.5"
          >
            <ClockIcon className="size-3" />
            <span>{t('tentativeOnDateHint')}</span>
          </Badge>
        )}

        {vendor.division && (
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <MapPinIcon className="size-3.5 shrink-0 text-primary" />
            <span className="truncate">
              {getDivisionLabel(vendor.division, locale)}
              {vendor.district
                ? `, ${getDistrictLabel(vendor.district, locale)}`
                : ''}
            </span>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2 text-xs">
          <span className="text-muted-foreground">{t('startingFrom')}</span>
          {vendor.minBasePrice !== null ? (
            <CurrencyDisplay
              amount={vendor.minBasePrice}
              className="text-sm font-extrabold text-primary"
            />
          ) : (
            <span className="font-medium text-muted-foreground">—</span>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border/70 pt-3 text-xs">
          <span className="inline-flex items-center gap-1 font-semibold text-foreground">
            <StarIcon className="size-3.5 fill-marigold text-marigold" />
            <span className="font-mono">{vendor.avgRating.toFixed(1)}</span>
            <span className="font-normal text-muted-foreground">
              ({fmtNum(vendor.reviewCount)})
            </span>
          </span>

          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <PackageIcon className="size-3.5 text-primary" />
            <span className="font-mono font-semibold text-foreground">
              {fmtNum(vendor.activeServicesCount)}
            </span>
            <span>{t('packagesShort')}</span>
          </span>

          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <AwardIcon className="size-3.5 text-primary" />
            <span className="font-mono font-semibold text-foreground">
              {fmtNum(vendor.completedBookingsCount)}
            </span>
          </span>
        </div>

        {footerSlot && <div className="pt-1">{footerSlot}</div>}
      </CardContent>
    </Card>
  );

  if (footerSlot) {
    return (
      <div
        data-testid={`vendor-card-${vendor.slug}`}
        className="group block rounded-2xl"
      >
        {cardInner}
      </div>
    );
  }

  return (
    <Link
      href={`/vendors/${vendor.slug}`}
      data-testid={`vendor-card-${vendor.slug}`}
      className="group block rounded-2xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      {cardInner}
    </Link>
  );
}
