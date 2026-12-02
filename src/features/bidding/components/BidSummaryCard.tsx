'use client';

import { useState } from 'react';
import {
  BanIcon,
  CalendarDaysIcon,
  ClockIcon,
  EditIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { BidStatusBadge } from '@/features/bidding/components/BidStatusBadge';
import { WithdrawBidDialog } from '@/features/bidding/components/WithdrawBidDialog';
import type { CompanyBidItem } from '@/features/bidding/queries';
import { computePackageSubtotal } from '@/features/bidding/schemas';
import {
  canCompanyEditBid,
  canCompanyWithdrawBid,
} from '@/lib/constants/state-transitions';
import type { EventStatus } from '@/lib/supabase/database.types';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDate, formatDhakaDateTime } from '@/lib/utils/date';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

interface BidSummaryCardProps {
  bid: CompanyBidItem;
  eventTitle: string;
  eventStatus: EventStatus;
  biddingDeadline: string;
  onEditClick?: () => void;
}

export function BidSummaryCard({
  bid,
  eventTitle,
  eventStatus,
  biddingDeadline,
  onEditClick,
}: BidSummaryCardProps) {
  const locale = useLocale();
  const t = useTranslations('bidding.summary');
  const [withdrawOpen, setWithdrawOpen] = useState(false);

  const canEdit = canCompanyEditBid(bid.status, eventStatus, biddingDeadline);
  const canWithdraw = canCompanyWithdrawBid(bid.status);
  const subtotal = computePackageSubtotal(bid.packageDetails);

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  return (
    <>
      <Card
        data-testid="bid-summary-card"
        className="border-border bg-card shadow-xs"
      >
        <CardHeader className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base font-extrabold text-foreground sm:text-lg">
              {t('yourBidTitle')}
            </CardTitle>
            <BidStatusBadge status={bid.status} validUntil={bid.validUntil} />
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl bg-primary/5 px-4 py-3">
            <div>
              <p className="text-xs text-muted-foreground">
                {t('proposedAmountLabel')}
              </p>
              <CurrencyDisplay
                amount={bid.proposedAmount}
                className="text-xl font-extrabold text-primary"
              />
            </div>
            <div className="text-left sm:text-right">
              <p className="text-xs text-muted-foreground">
                {t('validUntilLabel')}
              </p>
              <p className="flex items-center gap-1 text-xs font-semibold text-foreground sm:text-sm">
                <ClockIcon className="size-3.5 text-primary" />
                <span>{formatDhakaDateTime(bid.validUntil, locale)}</span>
              </p>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-5">
          <div className="space-y-1.5">
            <h3 className="text-xs font-bold tracking-wide text-muted-foreground uppercase">
              {t('coverLetterLabel')}
            </h3>
            <p
              data-testid="bid-cover-letter"
              className="whitespace-pre-line rounded-xl border border-border bg-background/60 p-3.5 text-sm leading-relaxed text-foreground"
            >
              {bid.coverLetter}
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold tracking-wide text-muted-foreground uppercase">
                {t('packageItemsLabel', {
                  count: fmtNum(bid.packageDetails.length),
                })}
              </h3>
              <span className="text-xs text-muted-foreground">
                {t('subtotalLabel')}: <CurrencyDisplay amount={subtotal} />
              </span>
            </div>
            <div className="space-y-2">
              {bid.packageDetails.map((item, idx) => (
                <div
                  key={`${item.title}-${idx}`}
                  className="flex flex-col justify-between gap-2 rounded-xl border border-border bg-background/60 p-3 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm font-semibold text-foreground">
                      {item.title}
                    </p>
                    {item.description && (
                      <p className="text-xs text-muted-foreground">
                        {item.description}
                      </p>
                    )}
                    <p className="font-mono text-xs text-muted-foreground">
                      {fmtNum(item.quantity)} ×{' '}
                      <CurrencyDisplay amount={item.unit_price} />
                    </p>
                  </div>
                  <CurrencyDisplay
                    amount={item.quantity * item.unit_price}
                    className="shrink-0 text-sm font-bold text-foreground"
                  />
                </div>
              ))}
            </div>
          </div>

          {bid.proposedTimeline.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold tracking-wide text-muted-foreground uppercase">
                {t('timelineLabel')}
              </h3>
              <div className="space-y-2">
                {bid.proposedTimeline.map((tl, idx) => (
                  <div
                    key={`${tl.title}-${idx}`}
                    className="rounded-xl border border-border bg-background/60 p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-foreground">
                        {tl.title}
                      </p>
                      {tl.due_date && (
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <CalendarDaysIcon className="size-3.5 text-primary" />
                          <span>{formatDhakaDate(tl.due_date, locale)}</span>
                        </span>
                      )}
                    </div>
                    {tl.notes && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {tl.notes}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {bid.status === 'withdrawn' && (
            <p className="rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground">
              {t('withdrawnFinalNotice')}
            </p>
          )}
        </CardContent>

        {(canEdit || canWithdraw) && (
          <CardFooter className="flex flex-wrap items-center gap-2.5 border-t border-border bg-muted/20 p-4">
            {canEdit && onEditClick && (
              <Button
                type="button"
                variant="outline"
                onClick={onEditClick}
                className="min-h-11 gap-1.5 px-4 text-sm font-semibold"
              >
                <EditIcon className="size-4" />
                <span>{t('editBidButton')}</span>
              </Button>
            )}
            {canWithdraw && (
              <Button
                type="button"
                variant="destructive"
                onClick={() => setWithdrawOpen(true)}
                className="min-h-11 gap-1.5 px-4 text-sm font-semibold"
              >
                <BanIcon className="size-4" />
                <span>{t('withdrawBidButton')}</span>
              </Button>
            )}
          </CardFooter>
        )}
      </Card>

      <WithdrawBidDialog
        bidId={bid.id}
        eventTitle={eventTitle}
        open={withdrawOpen}
        onOpenChange={setWithdrawOpen}
      />
    </>
  );
}
