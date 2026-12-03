'use client';

import { useMemo, useState } from 'react';
import {
  CalendarRangeIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  LockIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { VendorAvailabilityItem } from '@/features/vendors/queries';
import type { AvailabilityStatus } from '@/lib/supabase/database.types';
import { toBengaliDigits } from '@/lib/utils/currency';
import {
  addMonthsToYearMonth,
  expandDateRange,
  formatDhakaMonthYear,
  getDatesForWeekdayInMonth,
  getMonthGridDays,
} from '@/lib/utils/date';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface VendorCalendarGridProps {
  minDate: string;
  maxDate: string;
  availabilityMap: ReadonlyMap<string, VendorAvailabilityItem>;
  selectedDates: readonly string[];
  onSelectedDatesChange: (nextDates: string[]) => void;
  disabled?: boolean;
}

const WEEKDAY_INDICES = [0, 1, 2, 3, 4, 5, 6] as const;

export function VendorCalendarGrid({
  minDate,
  maxDate,
  availabilityMap,
  selectedDates,
  onSelectedDatesChange,
  disabled = false,
}: VendorCalendarGridProps) {
  const locale = useLocale();
  const t = useTranslations('vendors.calendar');

  const minYear = Number(minDate.slice(0, 4));
  const minMonth0 = Number(minDate.slice(5, 7)) - 1;
  const maxYear = Number(maxDate.slice(0, 4));
  const maxMonth0 = Number(maxDate.slice(5, 7)) - 1;

  const [viewYear, setViewYear] = useState(minYear);
  const [viewMonth0, setViewMonth0] = useState(minMonth0);
  const [rangeMode, setRangeMode] = useState(false);
  const [rangeAnchor, setRangeAnchor] = useState<string | null>(null);

  const selectedSet = useMemo(() => new Set(selectedDates), [selectedDates]);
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

  function handleDayClick(dateStr: string, status: AvailabilityStatus) {
    if (disabled || status === 'booked') {
      return;
    }
    if (dateStr < minDate || dateStr > maxDate) {
      return;
    }

    if (rangeMode) {
      if (!rangeAnchor) {
        setRangeAnchor(dateStr);
        onSelectedDatesChange([dateStr]);
        return;
      }

      const expanded = expandDateRange(rangeAnchor, dateStr).filter((d) => {
        if (d < minDate || d > maxDate) return false;
        const item = availabilityMap.get(d);
        return item?.status !== 'booked';
      });
      setRangeAnchor(null);
      onSelectedDatesChange(expanded);
      return;
    }

    if (selectedSet.has(dateStr)) {
      onSelectedDatesChange(selectedDates.filter((d) => d !== dateStr));
    } else {
      onSelectedDatesChange([...selectedDates, dateStr].sort());
    }
  }

  function handleWeekdayQuickSelect(weekday: number) {
    if (disabled) return;
    const candidates = getDatesForWeekdayInMonth(
      viewYear,
      viewMonth0,
      weekday,
      minDate,
      maxDate
    ).filter((d) => availabilityMap.get(d)?.status !== 'booked');

    if (candidates.length === 0) return;

    const allAlreadySelected = candidates.every((d) => selectedSet.has(d));
    if (allAlreadySelected) {
      const removeSet = new Set(candidates);
      onSelectedDatesChange(selectedDates.filter((d) => !removeSet.has(d)));
    } else {
      const merged = new Set([...selectedDates, ...candidates]);
      onSelectedDatesChange(Array.from(merged).sort());
    }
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
      className="space-y-4 rounded-2xl border border-border bg-card p-3.5 shadow-xs sm:p-5"
      data-testid="vendor-calendar-grid"
    >
      {/* Top Bar: Month Nav + Range Mode Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={t('prevMonthAria')}
            disabled={!canGoPrev || disabled}
            onClick={() => goMonth(-1)}
            className="size-11 shrink-0"
          >
            <ChevronLeftIcon className="size-4" />
          </Button>
          <h2 className="min-w-36 text-center text-sm font-bold text-foreground sm:min-w-44 sm:text-base">
            {formatDhakaMonthYear(viewYear, viewMonth0, locale)}
          </h2>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={t('nextMonthAria')}
            disabled={!canGoNext || disabled}
            onClick={() => goMonth(1)}
            className="size-11 shrink-0"
          >
            <ChevronRightIcon className="size-4" />
          </Button>
        </div>

        <Button
          type="button"
          variant={rangeMode ? 'default' : 'outline'}
          aria-pressed={rangeMode}
          disabled={disabled}
          onClick={() => {
            setRangeMode((prev) => !prev);
            setRangeAnchor(null);
          }}
          className="min-h-11 gap-1.5 px-3.5 text-xs font-semibold sm:text-sm"
        >
          <CalendarRangeIcon className="size-4" />
          <span>{t('selectRangeMode')}</span>
        </Button>
      </div>

      {rangeMode && (
        <p className="rounded-lg border border-primary/25 bg-primary/5 px-3 py-2 text-xs font-medium text-primary">
          {rangeAnchor
            ? t('rangePickEndHint', { date: rangeAnchor })
            : t('rangePickStartHint')}
        </p>
      )}

      {/* Weekday Quick-Select Row */}
      <div className="grid grid-cols-7 gap-1">
        {WEEKDAY_INDICES.map((wd) => (
          <button
            key={wd}
            type="button"
            disabled={disabled}
            onClick={() => handleWeekdayQuickSelect(wd)}
            title={t('weekdayQuickSelectHint', { day: weekdayLabels[wd] ?? '' })}
            className="flex min-h-11 items-center justify-center rounded-lg border border-transparent bg-muted/40 px-1 text-[11px] font-bold text-muted-foreground transition-colors hover:border-border hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none sm:text-xs"
          >
            {weekdayLabels[wd]}
          </button>
        ))}
      </div>

      {/* Calendar Days Grid */}
      <div className="grid grid-cols-7 gap-1">
        {cells.map((cell) => {
          const outOfWindow = cell.date < minDate || cell.date > maxDate;
          const existing = availabilityMap.get(cell.date);
          const status: AvailabilityStatus = existing?.status ?? 'available';
          const isBooked = status === 'booked';
          const isSelected = selectedSet.has(cell.date);
          const isAnchor = rangeAnchor === cell.date;
          const isDisabled =
            disabled || outOfWindow || !cell.inCurrentMonth || isBooked;

          return (
            <button
              key={cell.date}
              type="button"
              data-testid={`cal-day-${cell.date}`}
              data-in-month={cell.inCurrentMonth ? 'true' : 'false'}
              data-status={status}
              disabled={isDisabled}
              aria-pressed={isSelected}
              aria-label={`${cell.date} (${t(`statuses.${status}`)})`}
              title={
                isBooked
                  ? t('bookedLockedTooltip')
                  : existing?.note
                    ? existing.note
                    : t(`statuses.${status}`)
              }
              onClick={() => handleDayClick(cell.date, status)}
              className={cn(
                'relative flex min-h-11 flex-col items-center justify-center rounded-lg border p-1 text-xs font-semibold transition-all focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none sm:min-h-13 sm:text-sm',
                !cell.inCurrentMonth && 'border-transparent bg-transparent text-muted-foreground/30 opacity-40',
                cell.inCurrentMonth && outOfWindow && 'border-border/40 bg-muted/30 text-muted-foreground/45 cursor-not-allowed',
                cell.inCurrentMonth &&
                  !outOfWindow &&
                  status === 'available' &&
                  'border-emerald-600/25 bg-emerald-50/45 text-foreground hover:border-emerald-600/50',
                cell.inCurrentMonth &&
                  !outOfWindow &&
                  status === 'tentative' &&
                  'border-marigold/60 bg-marigold-tint text-accent-foreground hover:border-marigold',
                cell.inCurrentMonth &&
                  !outOfWindow &&
                  status === 'blocked' &&
                  'border-destructive/40 bg-destructive/10 text-destructive hover:border-destructive',
                cell.inCurrentMonth &&
                  !outOfWindow &&
                  status === 'booked' &&
                  'border-sky-600/45 bg-sky-50 text-sky-900 cursor-not-allowed',
                isSelected &&
                  'ring-2 ring-primary ring-offset-1 shadow-xs',
                isAnchor && 'bg-primary/20'
              )}
            >
              <span className="font-mono leading-none">
                {fmtNum(cell.dayOfMonth)}
              </span>

              {cell.inCurrentMonth && !outOfWindow && isBooked && (
                <LockIcon className="mt-0.5 size-3 text-sky-700" />
              )}
              {cell.inCurrentMonth &&
                !outOfWindow &&
                !isBooked &&
                status !== 'available' && (
                  <span
                    className={cn(
                      'mt-1 size-1.5 rounded-full',
                      status === 'tentative' && 'bg-marigold',
                      status === 'blocked' && 'bg-destructive'
                    )}
                  />
                )}
            </button>
          );
        })}
      </div>

      {/* Legend + Booked Lock Explanation */}
      <div className="space-y-2 border-t border-border pt-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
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
            <span>{t('statuses.blocked')}</span>
          </Badge>
          <Badge variant="outline" className="gap-1.5 border-sky-600/40 bg-sky-50 text-sky-900">
            <LockIcon className="size-3 text-sky-700" />
            <span>{t('statuses.booked')}</span>
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground">{t('bookedLockExplanation')}</p>
      </div>
    </div>
  );
}
