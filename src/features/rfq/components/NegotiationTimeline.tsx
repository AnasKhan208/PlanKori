'use client';

import {
  ArrowLeftRightIcon,
  Building2Icon,
  StoreIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { NegotiationHistoryEntry } from '@/features/rfq/schemas';
import { MAX_QUOTATION_REVISIONS } from '@/lib/constants/state-transitions';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDateTime } from '@/lib/utils/date';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

interface NegotiationTimelineProps {
  entries: readonly NegotiationHistoryEntry[];
  revisionNumber: number;
}

export function NegotiationTimeline({
  entries,
  revisionNumber,
}: NegotiationTimelineProps) {
  const locale = useLocale();
  const t = useTranslations('rfq.timeline');

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  return (
    <Card
      data-testid="negotiation-timeline"
      className="border-border bg-card shadow-xs"
    >
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
        <CardTitle className="flex items-center gap-2 text-base font-bold sm:text-lg">
          <ArrowLeftRightIcon className="size-4 text-primary" />
          <span>{t('title')}</span>
        </CardTitle>
        <Badge
          variant="outline"
          data-testid="quotation-round-indicator"
          className="font-mono text-xs"
        >
          {t('roundIndicator', {
            current: fmtNum(revisionNumber),
            max: fmtNum(MAX_QUOTATION_REVISIONS),
          })}
        </Badge>
      </CardHeader>

      <CardContent>
        {entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('empty')}</p>
        ) : (
          <ol className="space-y-3">
            {entries.map((entry) => {
              const isCompany = entry.actor === 'company';
              return (
                <li
                  key={`${entry.seq}-${entry.action}`}
                  data-testid={`timeline-entry-${entry.seq}`}
                  className="rounded-xl border border-border bg-background/70 p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                        {isCompany ? (
                          <Building2Icon className="size-3.5" />
                        ) : (
                          <StoreIcon className="size-3.5" />
                        )}
                      </span>
                      <span className="text-xs font-bold text-foreground sm:text-sm">
                        {t(`actor.${entry.actor}`)} · {t(`action.${entry.action}`)}
                      </span>
                    </div>

                    {entry.at && (
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {formatDhakaDateTime(entry.at, locale)}
                      </span>
                    )}
                  </div>

                  {entry.amount !== null && (
                    <div className="mt-2">
                      <CurrencyDisplay
                        amount={entry.amount}
                        showDecimals={true}
                        className="text-sm font-extrabold text-primary"
                      />
                    </div>
                  )}

                  {entry.note && (
                    <p className="mt-2 whitespace-pre-line rounded-lg bg-muted/40 px-3 py-2 text-xs leading-relaxed text-foreground/90 sm:text-sm">
                      {entry.note}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
