'use client';

import { ClockIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { formatRemainingAutoApproval } from '@/lib/payments/helpers';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDateTime } from '@/lib/utils/date';

interface ReleaseCountdownProps {
  autoApproveAfter: string;
  sequenceOrder: number;
}

export function ReleaseCountdown({
  autoApproveAfter,
  sequenceOrder,
}: ReleaseCountdownProps) {
  const locale = useLocale();
  const t = useTranslations('payments.release');
  const remaining = formatRemainingAutoApproval(autoApproveAfter);
  const fmt = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  return (
    <div
      data-testid={`release-countdown-${sequenceOrder}`}
      className="rounded-lg border border-sky-500/30 bg-sky-50/70 px-3 py-2 text-[11px] text-sky-950"
    >
      <div className="flex items-start gap-1.5">
        <ClockIcon className="mt-0.5 size-3.5 shrink-0 text-sky-700" />
        <div className="space-y-0.5">
          <p className="font-semibold">
            {remaining.expired
              ? t('autoApproveWindowElapsed')
              : t('autoApproveCountdown', {
                  hours: fmt(remaining.hours),
                  minutes: fmt(remaining.minutes),
                })}
          </p>
          <p className="text-[11px] text-sky-900/80">
            {t('autoApproveAtNote', {
              datetime: formatDhakaDateTime(autoApproveAfter, locale),
            })}
          </p>
        </div>
      </div>
    </div>
  );
}
