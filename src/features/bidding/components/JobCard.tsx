'use client';

import {
  ArrowRightIcon,
  CalendarDaysIcon,
  CheckCircle2Icon,
  ClockIcon,
  LockIcon,
  MailIcon,
  MapPinIcon,
  UsersIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { CompanyJobListItem } from '@/features/bidding/queries';
import { Link } from '@/i18n/navigation';
import {
  getDistrictLabel,
  getDivisionLabel,
} from '@/lib/constants/bd-locations';
import { toBengaliDigits } from '@/lib/utils/currency';
import {
  formatDhakaDate,
  getDeadlineCountdown,
} from '@/lib/utils/date';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface JobCardProps {
  job: CompanyJobListItem;
}

export function JobCard({ job }: JobCardProps) {
  const locale = useLocale();
  const t = useTranslations('bidding.jobCard');

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const countdown = getDeadlineCountdown(job.biddingDeadline);
  const categoryLabel = job.category
    ? locale === 'bn'
      ? job.category.nameBn
      : job.category.nameEn
    : '';

  return (
    <Card
      data-testid="company-job-card"
      className="flex flex-col justify-between border-border bg-card shadow-xs"
    >
      <CardHeader className="space-y-2.5 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-primary">
            {categoryLabel}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {job.isInvited && (
              <Badge
                variant="warning"
                className="gap-1"
                data-testid="job-invited-badge"
              >
                <MailIcon className="size-3" />
                <span>{t('invitedBadge')}</span>
              </Badge>
            )}
            {job.isInviteOnly && (
              <Badge variant="outline" className="gap-1">
                <LockIcon className="size-3" />
                <span>{t('inviteOnlyBadge')}</span>
              </Badge>
            )}
            {job.existingBid && (
              <Badge
                variant="success"
                className="gap-1"
                data-testid="bid-placed-badge"
              >
                <CheckCircle2Icon className="size-3" />
                <span>{t('bidPlacedBadge')}</span>
              </Badge>
            )}
          </div>
        </div>
        <CardTitle className="line-clamp-2 text-lg font-bold text-foreground">
          {job.title}
        </CardTitle>
      </CardHeader>

      <CardContent className="space-y-3 pt-0 text-xs sm:text-sm">
        <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
          {job.description}
        </p>

        {job.isInvited && job.invitationMessage && (
          <div className="rounded-lg border border-primary/25 bg-primary/5 px-3 py-2 text-xs">
            <p className="font-semibold text-primary">
              {t('invitationMessageLabel')}
            </p>
            <p className="mt-0.5 line-clamp-2 text-foreground/90">
              “{job.invitationMessage}”
            </p>
          </div>
        )}

        <div className="grid gap-2 text-muted-foreground">
          <div className="flex items-center gap-2">
            <CalendarDaysIcon className="size-4 shrink-0 text-primary" />
            <span>{formatDhakaDate(job.eventDate, locale)}</span>
          </div>
          <div className="flex items-center gap-2">
            <MapPinIcon className="size-4 shrink-0 text-primary" />
            <span className="truncate">
              {getDivisionLabel(job.division, locale)},{' '}
              {getDistrictLabel(job.district, locale)}
              {job.venueName ? ` · ${job.venueName}` : ''}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <UsersIcon className="size-4 shrink-0 text-primary" />
            <span>{t('guestsCount', { count: fmtNum(job.guestCount) })}</span>
          </div>
          <div className="flex items-center gap-2">
            <ClockIcon className="size-4 shrink-0 text-marigold" />
            <span>
              {countdown.isExpired
                ? t('deadlineEnded')
                : countdown.days > 0
                  ? t('deadlineDaysLeft', {
                      days: fmtNum(countdown.days),
                      hours: fmtNum(countdown.hours),
                    })
                  : t('deadlineHoursLeft', {
                      hours: fmtNum(countdown.hours),
                      minutes: fmtNum(countdown.minutes),
                    })}
            </span>
          </div>
        </div>

        <div className="rounded-lg bg-muted/40 px-3 py-2">
          <p className="text-[11px] font-medium text-muted-foreground">
            {t('budgetRangeLabel')}
          </p>
          <CurrencyDisplay
            minAmount={job.budgetMin}
            maxAmount={job.budgetMax}
            className="text-sm font-bold text-foreground"
          />
        </div>
      </CardContent>

      <CardFooter className="border-t border-border bg-muted/20 p-3">
        <Link
          href={`/company/jobs/${job.id}`}
          className={cn(
            buttonVariants({ variant: job.existingBid ? 'outline' : 'default' }),
            'min-h-11 w-full justify-between px-4 text-xs font-semibold sm:text-sm'
          )}
        >
          <span>
            {job.existingBid ? t('viewBidCta') : t('viewBriefAndBidCta')}
          </span>
          <ArrowRightIcon className="size-4" />
        </Link>
      </CardFooter>
    </Card>
  );
}
