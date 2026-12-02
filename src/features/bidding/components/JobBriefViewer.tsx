'use client';

import Image from 'next/image';
import {
  CalendarDaysIcon,
  ClockIcon,
  ExternalLinkIcon,
  FileImageIcon,
  FileTextIcon,
  MapPinIcon,
  ShieldCheckIcon,
  UsersIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { CompanyJobDetail } from '@/features/bidding/queries';
import {
  getDistrictLabel,
  getDivisionLabel,
} from '@/lib/constants/bd-locations';
import { toBengaliDigits } from '@/lib/utils/currency';
import {
  formatDhakaDate,
  formatDhakaDateTime,
  getDeadlineCountdown,
  normalizeTimeToHHMM,
} from '@/lib/utils/date';
import { formatBytes } from '@/lib/utils/image-webp';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

interface JobBriefViewerProps {
  job: CompanyJobDetail['job'];
  attachments: CompanyJobDetail['attachments'];
}

export function JobBriefViewer({ job, attachments }: JobBriefViewerProps) {
  const locale = useLocale();
  const t = useTranslations('bidding.brief');

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const categoryLabel = job.category
    ? locale === 'bn'
      ? job.category.nameBn
      : job.category.nameEn
    : '—';

  const startTimeFormatted = normalizeTimeToHHMM(job.startTime);
  const countdown = getDeadlineCountdown(job.biddingDeadline);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-5 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold tracking-wide text-primary uppercase">
            {categoryLabel}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-marigold-tint px-3 py-1 text-xs font-semibold text-accent-foreground">
            <ClockIcon className="size-3.5 text-marigold" />
            <span>
              {countdown.isExpired
                ? t('deadlinePassedLabel')
                : countdown.days > 0
                  ? t('countdownDays', {
                      days: fmtNum(countdown.days),
                      hours: fmtNum(countdown.hours),
                    })
                  : t('countdownHours', {
                      hours: fmtNum(countdown.hours),
                      minutes: fmtNum(countdown.minutes),
                    })}
            </span>
          </span>
        </div>

        <h1 className="text-xl font-extrabold tracking-tight text-foreground sm:text-2xl lg:text-3xl">
          {job.title}
        </h1>
      </div>

      <Alert>
        <ShieldCheckIcon className="size-4 text-primary" />
        <AlertTitle>{t('privacyNoticeTitle')}</AlertTitle>
        <AlertDescription>{t('privacyNoticeBody')}</AlertDescription>
      </Alert>

      <Card className="border-border bg-card shadow-xs">
        <CardHeader>
          <CardTitle className="text-base font-bold sm:text-lg">
            {t('overviewTitle')}
          </CardTitle>
        </CardHeader>

        <CardContent className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="rounded-xl bg-muted/35 p-3.5">
              <p className="text-xs text-muted-foreground">
                {t('eventDateLabel')}
              </p>
              <p className="mt-1 flex items-center gap-1.5 text-sm font-bold text-foreground">
                <CalendarDaysIcon className="size-4 shrink-0 text-primary" />
                <span>
                  {formatDhakaDate(job.eventDate, locale)}
                  {job.eventEndDate
                    ? ` – ${formatDhakaDate(job.eventEndDate, locale)}`
                    : ''}
                  {startTimeFormatted ? ` · ${startTimeFormatted}` : ''}
                </span>
              </p>
            </div>

            <div className="rounded-xl bg-muted/35 p-3.5">
              <p className="text-xs text-muted-foreground">
                {t('locationLabel')}
              </p>
              <p className="mt-1 flex items-center gap-1.5 text-sm font-bold text-foreground">
                <MapPinIcon className="size-4 shrink-0 text-primary" />
                <span>
                  {getDivisionLabel(job.division, locale)},{' '}
                  {getDistrictLabel(job.district, locale)}
                </span>
              </p>
            </div>

            <div className="rounded-xl bg-muted/35 p-3.5">
              <p className="text-xs text-muted-foreground">
                {t('guestsLabel')}
              </p>
              <p className="mt-1 flex items-center gap-1.5 font-mono text-sm font-bold text-foreground">
                <UsersIcon className="size-4 shrink-0 text-primary" />
                <span>{fmtNum(job.guestCount)}</span>
              </p>
            </div>

            <div className="rounded-xl bg-muted/35 p-3.5">
              <p className="text-xs text-muted-foreground">
                {t('budgetLabel')}
              </p>
              <p className="mt-1 text-sm font-bold text-primary">
                <CurrencyDisplay
                  minAmount={job.budgetMin}
                  maxAmount={job.budgetMax}
                />
              </p>
            </div>

            <div className="rounded-xl bg-muted/35 p-3.5">
              <p className="text-xs text-muted-foreground">
                {t('deadlineLabel')}
              </p>
              <p className="mt-1 flex items-center gap-1.5 text-sm font-bold text-foreground">
                <ClockIcon className="size-4 shrink-0 text-primary" />
                <span>{formatDhakaDateTime(job.biddingDeadline, locale)}</span>
              </p>
            </div>

            {job.venueName && (
              <div className="rounded-xl bg-muted/35 p-3.5">
                <p className="text-xs text-muted-foreground">
                  {t('venueLabel')}
                </p>
                <p className="mt-1 text-sm font-bold text-foreground">
                  {job.venueName}
                </p>
              </div>
            )}
          </div>

          <div className="space-y-1.5 border-t border-border pt-4">
            <h2 className="text-sm font-bold text-foreground">
              {t('descriptionHeading')}
            </h2>
            <p className="whitespace-pre-line text-sm leading-relaxed text-foreground/90">
              {job.description}
            </p>
          </div>
        </CardContent>
      </Card>

      {attachments.length > 0 && (
        <Card className="border-border bg-card shadow-xs">
          <CardHeader>
            <CardTitle className="text-base font-bold sm:text-lg">
              {t('attachmentsTitle', { count: fmtNum(attachments.length) })}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid gap-4 sm:grid-cols-2">
              {attachments.map((att) => {
                const isImage = att.mimeType.startsWith('image/');
                return (
                  <div
                    key={att.id}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-background/60 p-3.5"
                  >
                    {isImage && att.signedUrl ? (
                      <div className="relative aspect-[16/10] w-full overflow-hidden rounded-lg border border-border bg-muted">
                        <Image
                          src={att.signedUrl}
                          alt={att.fileName}
                          fill
                          unoptimized
                          className="object-cover"
                        />
                      </div>
                    ) : (
                      <div className="flex h-28 items-center justify-center rounded-lg border border-border bg-muted/40 text-primary">
                        {isImage ? (
                          <FileImageIcon className="size-8" />
                        ) : (
                          <FileTextIcon className="size-8" />
                        )}
                      </div>
                    )}

                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {att.fileName}
                      </p>
                      <p className="font-mono text-xs text-muted-foreground">
                        {formatBytes(att.fileSizeBytes)} · {att.mimeType}
                      </p>
                    </div>

                    {att.signedUrl && (
                      <a
                        href={att.signedUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold text-primary transition-colors hover:bg-muted"
                      >
                        <ExternalLinkIcon className="size-4" />
                        <span>{t('previewAttachmentButton')}</span>
                      </a>
                    )}
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
