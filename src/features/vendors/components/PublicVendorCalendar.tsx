'use client';

import { useMemo, useState } from 'react';
import { ChevronLeftIcon, ChevronRightIcon, LockIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { PublicVendorAvailabilityItem } from '@/features/vendors/queries';
import type { AvailabilityStatus } from '@/lib/supabase/database.types';
import { toBengaliDigits } from '@/lib/utils/currency';
import {
  addMonthsToYearMonth,
  formatDhakaMonthYear,
  getMonthGridDays,
} from '@/lib/utils/date';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface PublicVendorCalendarProps {
  minDate: string;
  maxDate: string;
  items: readonly PublicVendorAvailabilityItem[];
}

export function PublicVendorCalendar({
  minDate,
  maxDate,
  items,
}: PublicVendorCalendarProps) {
  const locale = useLocale();
  const t = useTranslations('vendors.calendar');

  const minYear = Number(minDate.slice(0, 4));
  const minMonth0 = Number(minDate.slice(5, 7)) - 1;
  const maxYear = Number(maxDate.slice(0, 4));
  const maxMonth0 = Number(maxDate.slice(5, 7)) - 1;

  const [viewYear, setViewYear] = useState(minYear);
  const [viewMonth0, setViewMonth0] = useState(minMonth0);

  const statusMap = useMemo(() => {
    const map = new Map<string, AvailabilityStatus>();
    for (const item of items) {
      map.set(item.availableDate, item.status);
    }
    return map;
  }, [items]);

  const cells = useMemo(
    () => getMonthGridDays(viewYear, viewMonth0),
    [viewYear, viewMonth0]
  );

  const canGoPrev =
    viewYear > minYear || (viewYear === minYear && viewMonth0 > minMonth0);
  const canGoNext =
    viewYear < maxYear || (viewYear === maxYear && viewMonth0 < maxMonth0);

  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  function goMonth(delta: number) {
    const next = addMonthsToYearMonth(viewYear, viewMonth0, delta);
    setViewYear(next.year);
    setViewMonth0(next.monthIndex0);
  }

  const weekdayLabels = [
    t('weekdays.sun'),
    t('weekdays.mon'),
    t('weekdays.tue'),
    t('weekdays.wed'),
    t('weekdays.thu'),
    t('weekdays.fri'),
    t('weekdays.sat'),
  ];

  return (
    <div
      className="space-y-4"
      data-testid="public-vendor-calendar"
    >
      <div className="flex items-center justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={t('prevMonthAria')}
          disabled={!canGoPrev}
          onClick={() => goMonth(-1)}
          className="size-11 shrink-0"
        >
          <ChevronLeftIcon className="size-4" />
        </Button>

        <p className="text-sm font-bold text-foreground sm:text-base">
          {formatDhakaMonthYear(viewYear, viewMonth0, locale)}
        </p>

        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={t('nextMonthAria')}
          disabled={!canGoNext}
          onClick={() => goMonth(1)}
          className="size-11 shrink-0"
        >
          <ChevronRightIcon className="size-4" />
        </Button>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-muted-foreground sm:text-xs">
        {weekdayLabels.map((lbl, idx) => (
          <div key={idx} className="py-1.5">
            {lbl}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {cells.map((cell) => {
          const outOfWindow = cell.date < minDate || cell.date > maxDate;
          const status: AvailabilityStatus =
            statusMap.get(cell.date) ?? 'available';
          const isUnavailable = status === 'booked' || status === 'blocked';

          return (
            <div
              key={cell.date}
              data-testid={`public-cal-day-${cell.date}`}
              data-status={outOfWindow ? 'outside' : status}
              aria-label={`${cell.date} (${t(`statuses.${status}`)})`}
              className={cn(
                'flex min-h-10 flex-col items-center justify-center rounded-lg border text-xs font-semibold sm:min-h-11',
                !cell.inCurrentMonth && 'border-transparent bg-transparent text-muted-foreground/30',
                cell.inCurrentMonth &&
                  outOfWindow &&
                  'border-border/40 bg-muted/30 text-muted-foreground/45',
                cell.inCurrentMonth &&
                  !outOfWindow &&
                  status === 'available' &&
                  'border-emerald-600/25 bg-emerald-50/45 text-foreground',
                cell.inCurrentMonth &&
                  !outOfWindow &&
                  status === 'tentative' &&
                  'border-marigold/60 bg-marigold-tint text-accent-foreground',
                cell.inCurrentMonth &&
                  !outOfWindow &&
                  isUnavailable &&
                  'border-destructive/35 bg-destructive/10 text-destructive'
              )}
            >
              <span className="font-mono leading-none">
                {fmtNum(cell.dayOfMonth)}
              </span>
              {cell.inCurrentMonth && !outOfWindow && status === 'booked' && (
                <LockIcon className="mt-0.5 size-2.5" />
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3 text-xs">
        <Badge variant="outline" className="gap-1.5 border-emerald-600/35 bg-emerald-50/60">
          <span className="size-2 rounded-full bg-emerald-600" />
          <span>{t('statuses.available')}</span>
        </Badge>
        <Badge variant="warning" className="gap-1.5">
          <span className="size-2 rounded-full bg-marigold" />
          <span>{t('statuses.tentative')}</span>
        </Badge>
        <Badge variant="destructive" className="gap-1.5">
          <span className="size-2 rounded-full bg-destructive" />
          <span>{t('publicUnavailableLegend')}</span>
        </Badge>
      </div>
    </div>
  );
}
