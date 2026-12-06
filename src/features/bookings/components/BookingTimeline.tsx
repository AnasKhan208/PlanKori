'use client';

import { CheckCircle2Icon, CircleDotIcon, XCircleIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { BookingStatus } from '@/lib/supabase/database.types';
import { formatDhakaDateTime } from '@/lib/utils/date';
import { cn } from '@/lib/utils';

const MAIN_STEPS = [
  'pending_advance',
  'confirmed',
  'in_delivery',
  'delivered',
  'completed',
] as const satisfies readonly BookingStatus[];

interface BookingTimelineProps {
  status: BookingStatus;
  createdAt: string;
  confirmedAt?: string | null;
  deliveredAt?: string | null;
  completedAt?: string | null;
  cancelledAt?: string | null;
}

export function BookingTimeline({
  status,
  createdAt,
  confirmedAt,
  deliveredAt,
  completedAt,
  cancelledAt,
}: BookingTimelineProps) {
  const locale = useLocale();
  const t = useTranslations('bookings.timeline');

  const isCancelled = status === 'cancelled';
  const currentIdx = isCancelled
    ? -1
    : MAIN_STEPS.indexOf(status as (typeof MAIN_STEPS)[number]);

  const timestampForStep = (step: (typeof MAIN_STEPS)[number]): string | null => {
    switch (step) {
      case 'pending_advance':
        return createdAt;
      case 'confirmed':
        return confirmedAt ?? null;
      case 'delivered':
        return deliveredAt ?? null;
      case 'completed':
        return completedAt ?? null;
      default:
        return null;
    }
  };

  return (
    <div data-testid="booking-timeline" className="space-y-3">
      <ol className="grid gap-2.5 sm:grid-cols-5">
        {MAIN_STEPS.map((step, idx) => {
          const isCompleted =
            !isCancelled && (idx < currentIdx || (idx === currentIdx && step === 'completed'));
          const isCurrent = !isCancelled && idx === currentIdx && step !== 'completed';
          const ts = timestampForStep(step);

          return (
            <li
              key={step}
              data-step={step}
              data-state={
                isCompleted ? 'completed' : isCurrent ? 'current' : 'upcoming'
              }
              className={cn(
                'flex flex-col gap-1 rounded-xl border p-3 text-xs',
                isCompleted && 'border-emerald-600/35 bg-emerald-50/50',
                isCurrent && 'border-primary bg-primary/10',
                !isCompleted && !isCurrent && 'border-border bg-muted/25 text-muted-foreground'
              )}
            >
              <div className="flex items-center gap-1.5 font-bold text-foreground">
                {isCompleted ? (
                  <CheckCircle2Icon className="size-4 shrink-0 text-emerald-600" />
                ) : isCurrent ? (
                  <CircleDotIcon className="size-4 shrink-0 text-primary" />
                ) : (
                  <span className="size-2.5 shrink-0 rounded-full bg-muted-foreground/40" />
                )}
                <span>{t(`steps.${step}`)}</span>
              </div>
              {ts && (
                <span className="font-mono text-[11px] text-muted-foreground">
                  {formatDhakaDateTime(ts, locale)}
                </span>
              )}
            </li>
          );
        })}
      </ol>

      {isCancelled && (
        <div
          data-testid="booking-timeline-cancelled"
          className="flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs font-semibold text-destructive"
        >
          <XCircleIcon className="size-4 shrink-0" />
          <span>{t('steps.cancelled')}</span>
          {cancelledAt && (
            <span className="font-mono font-normal">
              · {formatDhakaDateTime(cancelledAt, locale)}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
