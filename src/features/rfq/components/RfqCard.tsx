'use client';

import {
  AlertTriangleIcon,
  CalendarDaysIcon,
  ClockIcon,
  MapPinIcon,
  UsersIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { RfqStatusBadge } from '@/features/rfq/components/RfqStatusBadge';
import type { RfqListItem } from '@/features/rfq/queries';
import { Link } from '@/i18n/navigation';
import { MAX_QUOTATION_REVISIONS } from '@/lib/constants/state-transitions';
import { toBengaliDigits } from '@/lib/utils/currency';
import {
  formatDhakaDate,
  formatDhakaDateTime,
  getDeadlineCountdown,
} from '@/lib/utils/date';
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

interface RfqCardProps {
  rfq: RfqListItem;
  perspective: 'company' | 'vendor';
  href: string;
}

export function RfqCard({ rfq, perspective, href }: RfqCardProps) {
  const locale = useLocale();
  const t = useTranslations('rfq.card');

  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const categoryName =
    locale === 'bn' ? rfq.categoryNameBn : rfq.categoryNameEn;

  const countdown = getDeadlineCountdown(rfq.responseDeadline);
  const isUrgent =
    rfq.status === 'sent' && !countdown.isExpired && countdown.days === 0;

  return (
    <Card
      data-testid={`rfq-card-${rfq.id}`}
      className={cn(
        'border-border bg-card shadow-xs transition-colors hover:border-primary/40',
        isUrgent && 'border-marigold/60 bg-marigold-tint/20'
      )}
    >
      <CardHeader className="space-y-2 pb-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline" className="text-[11px]">
                {categoryName}
              </Badge>
              {rfq.quotation && (
                <Badge variant="secondary" className="font-mono text-[11px]">
                  {t('roundShort', {
                    current: fmtNum(rfq.quotation.revisionNumber),
                    max: fmtNum(MAX_QUOTATION_REVISIONS),
                  })}
                </Badge>
              )}
              {isUrgent && (
                <Badge variant="warning" className="gap-1 text-[11px]">
                  <AlertTriangleIcon className="size-3" />
                  <span>
                    {t('urgentHours', { hours: fmtNum(Math.max(1, countdown.hours)) })}
                  </span>
                </Badge>
              )}
            </div>

            <CardTitle className="line-clamp-1 text-base font-bold text-foreground sm:text-lg">
              {rfq.title}
            </CardTitle>

            <CardDescription className="flex flex-wrap items-center gap-2 text-xs">
              {perspective === 'company' && rfq.vendor ? (
                <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                  <span>{rfq.vendor.businessName}</span>
                  <VerificationBadge status="verified" />
                </span>
              ) : null}
              {perspective === 'vendor' && rfq.company ? (
                <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                  <span>{rfq.company.companyName}</span>
                  <VerificationBadge status="verified" />
                </span>
              ) : null}
            </CardDescription>
          </div>

          <RfqStatusBadge
            status={rfq.status}
            responseDeadline={rfq.responseDeadline}
            quotationStatus={rfq.quotation?.status}
            quotationValidUntil={rfq.quotation?.validUntil}
          />
        </div>
      </CardHeader>

      <CardContent className="space-y-3 pt-0">
        <div className="grid grid-cols-2 gap-2.5 text-xs text-muted-foreground sm:grid-cols-4">
          <div className="flex items-center gap-1.5">
            <CalendarDaysIcon className="size-3.5 shrink-0 text-primary" />
            <span className="truncate font-mono">
              {formatDhakaDate(rfq.serviceDate, locale)}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <UsersIcon className="size-3.5 shrink-0 text-primary" />
            <span className="font-mono">
              {t('countUnits', { count: fmtNum(rfq.guestOrUnitCount) })}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <MapPinIcon className="size-3.5 shrink-0 text-primary" />
            <span className="truncate">{rfq.deliveryLocation}</span>
          </div>

          <div className="flex items-center gap-1.5">
            <ClockIcon className="size-3.5 shrink-0 text-primary" />
            <span className="truncate font-mono">
              {formatDhakaDateTime(rfq.responseDeadline, locale)}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-3">
          <div className="text-xs">
            {rfq.quotation ? (
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground">
                  {t('latestQuoteLabel')}:
                </span>
                <CurrencyDisplay
                  amount={rfq.quotation.quotedAmount}
                  className="text-sm font-extrabold text-primary"
                />
              </div>
            ) : rfq.targetBudget !== null ? (
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground">
                  {t('targetBudgetLabel')}:
                </span>
                <CurrencyDisplay
                  amount={rfq.targetBudget}
                  className="text-sm font-bold text-foreground"
                />
              </div>
            ) : (
              <span className="text-muted-foreground">{t('awaitingQuote')}</span>
            )}
          </div>

          <Link
            href={href}
            data-testid={`open-rfq-${rfq.id}`}
            className={cn(
              buttonVariants({ variant: 'outline', size: 'sm' }),
              'min-h-11 px-4 text-xs font-semibold sm:text-sm'
            )}
          >
            {perspective === 'vendor' && rfq.status === 'sent' && !countdown.isExpired
              ? t('respondCta')
              : t('viewDetailsCta')}
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}
