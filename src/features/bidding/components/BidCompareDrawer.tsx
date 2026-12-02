'use client';

import {
  AwardIcon,
  CheckIcon,
  ShieldCheckIcon,
  StarIcon,
  XCircleIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { BidStatusBadge } from '@/features/bidding/components/BidStatusBadge';
import type { HostBidComparisonItem } from '@/features/bidding/queries';
import { computeBudgetDelta } from '@/features/bidding/schemas';
import { formatBdt, toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDateTime } from '@/lib/utils/date';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';

interface BidCompareDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bids: readonly HostBidComparisonItem[];
  budgetMin: number;
  budgetMax: number;
  canMutate: boolean;
  isBusy: boolean;
  onShortlist: (bidId: string) => void;
  onReject: (bidId: string) => void;
  onAward: (bid: HostBidComparisonItem) => void;
}

export function BidCompareDrawer({
  open,
  onOpenChange,
  bids,
  budgetMin,
  budgetMax,
  canMutate,
  isBusy,
  onShortlist,
  onReject,
  onAward,
}: BidCompareDrawerProps) {
  const locale = useLocale();
  const t = useTranslations('bidding.comparison');

  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        data-testid="bid-compare-drawer"
        className="flex w-full flex-col gap-4 overflow-y-auto p-4 sm:max-w-4xl sm:p-6"
      >
        <SheetHeader className="p-0 pr-8 text-left">
          <SheetTitle className="text-lg font-extrabold">
            {t('drawerTitle')}
          </SheetTitle>
          <SheetDescription>{t('drawerSubtitle')}</SheetDescription>
        </SheetHeader>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {bids.map((bid) => {
            const delta = computeBudgetDelta(
              bid.proposedAmount,
              budgetMin,
              budgetMax
            );
            return (
              <div
                key={bid.id}
                data-testid={`compare-drawer-col-${bid.id}`}
                className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-card p-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-base font-bold text-foreground">
                        {bid.company.companyName}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        {bid.company.isVerified && (
                          <Badge variant="success" className="gap-1 text-[10px]">
                            <ShieldCheckIcon className="size-3" />
                            <span>{t('verifiedBadge')}</span>
                          </Badge>
                        )}
                        <BidStatusBadge
                          status={bid.status}
                          validUntil={bid.validUntil}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <StarIcon className="size-3.5 fill-marigold text-marigold" />
                    <span>
                      {t('ratingEventsLabel', {
                        rating: fmtNum(bid.company.avgRating.toFixed(1)),
                        reviews: fmtNum(bid.company.reviewCount),
                        completed: fmtNum(bid.company.completedEventsCount),
                      })}
                    </span>
                  </div>

                  <div className="rounded-lg bg-primary/5 p-3">
                    <CurrencyDisplay
                      amount={bid.proposedAmount}
                      showDecimals={true}
                      className="text-lg font-extrabold text-primary"
                    />
                    <p className="mt-0.5 text-xs font-medium text-muted-foreground">
                      {delta.status === 'within'
                        ? t('budgetWithin')
                        : delta.status === 'below'
                          ? t('budgetBelow', {
                              amount: formatBdt(Math.abs(delta.deltaAmount), {
                                locale,
                              }),
                            })
                          : t('budgetAbove', {
                              amount: formatBdt(delta.deltaAmount, { locale }),
                            })}
                    </p>
                  </div>

                  <p className="text-xs text-muted-foreground">
                    {t('validUntilLabel', {
                      datetime: formatDhakaDateTime(bid.validUntil, locale),
                    })}
                  </p>

                  <div className="space-y-1.5 border-t border-border pt-2.5">
                    <p className="text-xs font-bold text-foreground">
                      {t('lineItemsHeading')} (
                      {fmtNum(bid.packageDetails.length)})
                    </p>
                    <ul className="space-y-1 text-xs text-muted-foreground">
                      {bid.packageDetails.map((item, idx) => (
                        <li
                          key={`${bid.id}-pkg-${idx}`}
                          className="flex items-start justify-between gap-2"
                        >
                          <span className="min-w-0 truncate">
                            {item.title} ×{fmtNum(item.quantity)}
                          </span>
                          <CurrencyDisplay
                            amount={item.quantity * item.unit_price}
                            className="shrink-0 font-semibold text-foreground"
                          />
                        </li>
                      ))}
                    </ul>
                  </div>

                  {bid.proposedTimeline.length > 0 && (
                    <div className="space-y-1 border-t border-border pt-2.5">
                      <p className="text-xs font-bold text-foreground">
                        {t('timelineHeading')}
                      </p>
                      <ul className="space-y-1 text-xs text-muted-foreground">
                        {bid.proposedTimeline.map((tl, idx) => (
                          <li key={`${bid.id}-tl-${idx}`} className="truncate">
                            • {tl.title}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="space-y-1 border-t border-border pt-2.5">
                    <p className="text-xs font-bold text-foreground">
                      {t('coverLetterHeading')}
                    </p>
                    <p className="line-clamp-4 whitespace-pre-line text-xs text-muted-foreground">
                      {bid.coverLetter}
                    </p>
                  </div>

                  {bid.hostNotes && (
                    <div className="space-y-1 rounded-lg bg-muted/40 p-2.5">
                      <p className="text-[11px] font-bold text-foreground">
                        {t('hostNotesLabel')}
                      </p>
                      <p className="whitespace-pre-line text-xs text-muted-foreground">
                        {bid.hostNotes}
                      </p>
                    </div>
                  )}
                </div>

                {canMutate && (
                  <div className="flex flex-col gap-2 border-t border-border pt-3">
                    {bid.status === 'submitted' && (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => onShortlist(bid.id)}
                        className="min-h-11 w-full gap-1.5 text-xs font-semibold"
                      >
                        <CheckIcon className="size-3.5" />
                        <span>{t('shortlistButton')}</span>
                      </Button>
                    )}

                    <Button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        onOpenChange(false);
                        onAward(bid);
                      }}
                      className="min-h-11 w-full gap-1.5 text-xs font-semibold"
                    >
                      <AwardIcon className="size-3.5" />
                      <span>{t('awardButton')}</span>
                    </Button>

                    <Button
                      type="button"
                      variant="destructive"
                      disabled={isBusy}
                      onClick={() => onReject(bid.id)}
                      className="min-h-11 w-full gap-1.5 text-xs font-semibold"
                    >
                      <XCircleIcon className="size-3.5" />
                      <span>{t('rejectButton')}</span>
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </SheetContent>
    </Sheet>
  );
}
