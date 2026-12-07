'use client';

import { useState } from 'react';
import {
  ArrowRightIcon,
  AwardIcon,
  BanIcon,
  CalendarDaysIcon,
  ClockIcon,
  EditIcon,
  MapPinIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { BidStatusBadge } from '@/features/bidding/components/BidStatusBadge';
import { WithdrawBidDialog } from '@/features/bidding/components/WithdrawBidDialog';
import type { CompanyBidTrackerItem } from '@/features/bidding/queries';
import { Link } from '@/i18n/navigation';
import {
  getDistrictLabel,
  getDivisionLabel,
} from '@/lib/constants/bd-locations';
import {
  canCompanyEditBid,
  canCompanyWithdrawBid,
} from '@/lib/constants/state-transitions';
import { formatDhakaDate, formatDhakaDateTime } from '@/lib/utils/date';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { OpenChatButton } from '@/features/chat/components/OpenChatButton';
import { EscrowMilestoneStepper } from '@/components/shared/EscrowMilestoneStepper';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface CompanyBidTrackerCardProps {
  bid: CompanyBidTrackerItem;
  conversationId?: string;
}

export function CompanyBidTrackerCard({
  bid,
  conversationId,
}: CompanyBidTrackerCardProps) {
  const locale = useLocale();
  const t = useTranslations('bidding.bidsList');
  const [withdrawOpen, setWithdrawOpen] = useState(false);

  const eventTitle = bid.event?.title ?? t('untitledEvent');
  const canEdit = bid.event
    ? canCompanyEditBid(
        bid.status,
        bid.event.status,
        bid.event.biddingDeadline
      )
    : false;
  const canWithdraw = canCompanyWithdrawBid(bid.status);

  const categoryLabel = bid.event?.category
    ? locale === 'bn'
      ? bid.event.category.nameBn
      : bid.event.category.nameEn
    : '';

  return (
    <>
      <Card
        data-testid="company-bid-card"
        className="flex flex-col justify-between border-border bg-card shadow-xs"
      >
        <CardHeader className="space-y-2 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-primary">
              {categoryLabel}
            </span>
            {bid.status === 'accepted' ? (
              <Badge
                variant="success"
                data-testid="bid-awarded-badge"
                className="gap-1"
              >
                <AwardIcon className="size-3" />
                <span>{t('awardedBadgeLabel')}</span>
              </Badge>
            ) : bid.status === 'rejected' ? (
              <Badge
                variant="destructive"
                data-testid="bid-not-selected-badge"
              >
                {t('notSelectedBadgeLabel')}
              </Badge>
            ) : (
              <BidStatusBadge status={bid.status} validUntil={bid.validUntil} />
            )}
          </div>
          <CardTitle className="line-clamp-2 text-lg font-bold text-foreground">
            {eventTitle}
          </CardTitle>
        </CardHeader>

        <CardContent className="space-y-3 pt-0 text-xs sm:text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg bg-primary/5 px-3 py-2.5">
            <span className="text-xs text-muted-foreground">
              {bid.status === 'accepted'
                ? t('agreedAmountLabel')
                : t('proposedAmountLabel')}
            </span>
            <CurrencyDisplay
              amount={bid.proposedAmount}
              showDecimals={bid.status === 'accepted'}
              className="text-base font-extrabold text-primary"
            />
          </div>

          {bid.event && (
            <div className="grid gap-1.5 text-muted-foreground">
              <div className="flex items-center gap-2">
                <CalendarDaysIcon className="size-4 shrink-0 text-primary" />
                <span>{formatDhakaDate(bid.event.eventDate, locale)}</span>
              </div>
              <div className="flex items-center gap-2">
                <MapPinIcon className="size-4 shrink-0 text-primary" />
                <span className="truncate">
                  {getDivisionLabel(bid.event.division, locale)},{' '}
                  {getDistrictLabel(bid.event.district, locale)}
                </span>
              </div>
            </div>
          )}

          <div className="flex items-center gap-2 text-muted-foreground">
            <ClockIcon className="size-4 shrink-0 text-primary" />
            <span>
              {t('validUntilLabel', {
                datetime: formatDhakaDateTime(bid.validUntil, locale),
              })}
            </span>
          </div>

          <p className="line-clamp-2 text-xs text-muted-foreground">
            {bid.coverLetter}
          </p>

          {bid.status === 'accepted' && bid.milestones.length > 0 && (
            <div className="space-y-2 border-t border-border pt-3">
              <p className="text-xs font-bold text-foreground">
                {t('milestonesHeading')}
              </p>
              <EscrowMilestoneStepper
                milestones={bid.milestones}
                perspective="company"
                showDecimals={true}
                showPaymentsNote={false}
              />
            </div>
          )}
        </CardContent>

        <CardFooter className="flex flex-wrap gap-2 border-t border-border bg-muted/20 p-3">
          <Link
            href={`/company/jobs/${bid.eventId}`}
            className={cn(
              buttonVariants({ variant: 'default' }),
              'min-h-11 flex-1 justify-between px-3 text-xs font-semibold sm:text-sm'
            )}
          >
            <span>{t('viewDetailsButton')}</span>
            <ArrowRightIcon className="size-4" />
          </Link>

          {canEdit && (
            <Link
              href={`/company/jobs/${bid.eventId}?edit=1`}
              className={cn(
                buttonVariants({ variant: 'outline' }),
                'min-h-11 gap-1.5 px-3 text-xs font-semibold sm:text-sm'
              )}
            >
              <EditIcon className="size-4" />
              <span>{t('editButton')}</span>
            </Link>
          )}

          {canWithdraw && (
            <Button
              type="button"
              variant="destructive"
              onClick={() => setWithdrawOpen(true)}
              className="min-h-11 gap-1.5 px-3 text-xs font-semibold sm:text-sm"
            >
              <BanIcon className="size-4" />
              <span>{t('withdrawButton')}</span>
            </Button>
          )}

          {conversationId && (
            <OpenChatButton
              conversationId={conversationId}
              testId={`open-chat-btn-${bid.eventId}`}
            />
          )}
        </CardFooter>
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
