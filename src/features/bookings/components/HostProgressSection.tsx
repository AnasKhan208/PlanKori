'use client';

import {
  CalendarClockIcon,
  CalendarDaysIcon,
  CheckCircle2Icon,
  ListChecksIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import {
  BookingStatusBadge,
  TaskStatusBadge,
} from '@/features/bookings/components/BookingStatusBadge';
import { ProgressBar } from '@/features/bookings/components/ProgressBar';
import type { HostEventProgressData } from '@/features/bookings/queries';
import { formatDhakaDate, formatDhakaDateTime } from '@/lib/utils/date';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

interface HostProgressSectionProps {
  data: HostEventProgressData;
}

export function HostProgressSection({ data }: HostProgressSectionProps) {
  const locale = useLocale();
  const t = useTranslations('bookings.hostProgress');

  return (
    <Card
      data-testid="host-progress-section"
      className="border-border bg-card shadow-xs"
    >
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base font-bold sm:text-lg">
          <ListChecksIcon className="size-5 text-primary" />
          <span>{t('title')}</span>
        </CardTitle>
        <CardDescription>{t('subtitle')}</CardDescription>
      </CardHeader>

      <CardContent className="space-y-6">
        <div className="rounded-xl border border-border bg-muted/30 p-4">
          <ProgressBar
            doneCount={data.progress.doneCount}
            totalCount={data.progress.totalCount}
            percentage={data.progress.percentage}
            label={t('progressLabel')}
            testId="host-checklist-progress-bar"
          />
        </div>

        {/* High-level booking status badges per vendor category (no vendor names, amounts, or margins) */}
        <div className="space-y-2.5">
          <h3 className="text-sm font-bold text-foreground">
            {t('categoryStatusTitle')}
          </h3>
          {data.categoryBookings.length === 0 ? (
            <p className="text-xs text-muted-foreground sm:text-sm">
              {t('categoryStatusEmpty')}
            </p>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2">
              {data.categoryBookings.map((cb, index) => (
                <div
                  key={`${cb.vendorCategoryId}-${cb.serviceDate}-${index}`}
                  data-testid="host-category-booking-badge"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background/70 px-3.5 py-2.5"
                >
                  <div className="space-y-0.5">
                    <p className="text-xs font-bold text-foreground sm:text-sm">
                      {locale === 'bn' ? cb.categoryNameBn : cb.categoryNameEn}
                    </p>
                    <p className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
                      <CalendarDaysIcon className="size-3 text-primary" />
                      <span>{formatDhakaDate(cb.serviceDate, locale)}</span>
                    </p>
                  </div>
                  <BookingStatusBadge status={cb.status} />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Host-Visible Task Timeline */}
        <div className="space-y-2.5 border-t border-border pt-4">
          <h3 className="text-sm font-bold text-foreground">
            {t('timelineTitle')}
          </h3>
          {data.tasks.length === 0 ? (
            <p className="text-xs text-muted-foreground sm:text-sm">
              {t('timelineEmpty')}
            </p>
          ) : (
            <ol className="space-y-2.5">
              {data.tasks.map((task) => (
                <li
                  key={task.id}
                  data-testid={`host-task-item-${task.id}`}
                  className="flex flex-col gap-2 rounded-xl border border-border bg-background/70 p-3.5 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-bold text-foreground">
                      {task.title}
                    </p>
                    {task.description && (
                      <p className="whitespace-pre-line text-xs text-muted-foreground">
                        {task.description}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                      {task.dueAt && (
                        <span className="inline-flex items-center gap-1 font-mono">
                          <CalendarClockIcon className="size-3 text-primary" />
                          <span>
                            {t('dueLabel', {
                              datetime: formatDhakaDateTime(task.dueAt, locale),
                            })}
                          </span>
                        </span>
                      )}
                      {task.completedAt && (
                        <span className="inline-flex items-center gap-1 font-mono text-emerald-700">
                          <CheckCircle2Icon className="size-3" />
                          <span>
                            {t('completedOnLabel', {
                              datetime: formatDhakaDateTime(
                                task.completedAt,
                                locale
                              ),
                            })}
                          </span>
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="shrink-0">
                    <TaskStatusBadge status={task.status} />
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
