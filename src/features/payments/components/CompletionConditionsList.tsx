'use client';

import { CheckCircle2Icon, CircleDashedIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { EventCompletionReadiness } from '@/lib/constants/state-transitions';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDateTime } from '@/lib/utils/date';

interface CompletionConditionsListProps {
  readiness: EventCompletionReadiness;
  readyForCompletionAt: string | null;
}

export function CompletionConditionsList({
  readiness,
  readyForCompletionAt,
}: CompletionConditionsListProps) {
  const locale = useLocale();
  const t = useTranslations('bookings.completion');
  const fmt = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const conditions = [
    {
      key: 'datePassed',
      met: readiness.hasEventDatePassed,
      label: t('conditionDatePassed'),
    },
    {
      key: 'bookingsClosed',
      met: readiness.allBookingsClosed,
      label: readiness.allBookingsClosed
        ? t('conditionBookingsClosedMet')
        : t('conditionBookingsClosedUnmet', {
            count: fmt(readiness.openBookingsCount),
          }),
    },
    {
      key: 'readyMarked',
      met: readiness.isReadyMarked,
      label: readyForCompletionAt
        ? t('conditionReadyMarkedMet', {
            datetime: formatDhakaDateTime(readyForCompletionAt, locale),
          })
        : t('conditionReadyMarkedUnmet'),
    },
    {
      key: 'finalFunded',
      met: readiness.isFinalFunded,
      label: readiness.isFinalFunded
        ? t('conditionFinalFundedMet')
        : t('conditionFinalFundedUnmet'),
    },
    {
      key: 'finalRequested',
      met: readiness.isFinalRequested,
      label: readiness.isFinalRequested
        ? t('conditionFinalRequestedMet')
        : t('conditionFinalRequestedUnmet'),
    },
    {
      key: 'finalApproved',
      met: readiness.isFinalApproved,
      label: readiness.isFinalApproved
        ? t('conditionFinalApprovedMet')
        : t('conditionFinalApprovedUnmet'),
    },
  ];

  return (
    <ul className="space-y-2" data-testid="completion-conditions-list">
      {conditions.map((cond) => (
        <li
          key={cond.key}
          data-testid={`completion-condition-${cond.key}`}
          data-met={cond.met ? 'true' : 'false'}
          className="flex items-center gap-2.5 rounded-xl border border-border bg-muted/25 px-3.5 py-2.5 text-xs sm:text-sm"
        >
          {cond.met ? (
            <CheckCircle2Icon className="size-4 shrink-0 text-emerald-600" />
          ) : (
            <CircleDashedIcon className="size-4 shrink-0 text-muted-foreground" />
          )}
          <span
            className={
              cond.met
                ? 'font-semibold text-foreground'
                : 'text-muted-foreground'
            }
          >
            {cond.label}
          </span>
        </li>
      ))}
    </ul>
  );
}
