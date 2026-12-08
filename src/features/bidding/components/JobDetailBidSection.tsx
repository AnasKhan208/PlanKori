'use client';

import { useState } from 'react';
import { ClockIcon, GaugeIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { BidForm } from '@/features/bidding/components/BidForm';
import { BidSummaryCard } from '@/features/bidding/components/BidSummaryCard';
import { InvitationBanner } from '@/features/bidding/components/InvitationBanner';
import type {
  CompanyBidItem,
  CompanyJobDetail,
  CompanyQuotaSummary,
} from '@/features/bidding/queries';
import { FairUseMeter } from '@/features/subscriptions/components/FairUseMeter';
import { SubscriptionRequiredCard } from '@/features/subscriptions/components/SubscriptionRequiredCard';
import { SubscriptionRequiredDialog } from '@/features/subscriptions/components/SubscriptionRequiredDialog';
import { canCompanyEditBid } from '@/lib/constants/state-transitions';
import { computeQuotaMeterState } from '@/components/shared/QuotaUsageMeter';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

interface JobDetailBidSectionProps {
  detail: CompanyJobDetail;
  quota: CompanyQuotaSummary;
  initialEditing?: boolean;
}

export function JobDetailBidSection({
  detail,
  quota,
  initialEditing = false,
}: JobDetailBidSectionProps) {
  const t = useTranslations('bidding.detail');
  const [isEditing, setIsEditing] = useState(initialEditing);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [hasDeclinedInvite, setHasDeclinedInvite] = useState(
    detail.job.invitationStatus === 'declined'
  );

  const quotaState = computeQuotaMeterState(
    quota.bidsSubmittedCount,
    quota.activePlan.maxBidsPerMonth
  );

  const bid: CompanyBidItem | null = detail.myBid;

  const invitationBanner =
    detail.job.isInvited && detail.job.invitationStatus ? (
      <InvitationBanner
        eventId={detail.job.id}
        initialStatus={detail.job.invitationStatus}
        message={detail.job.invitationMessage}
        hasBid={Boolean(bid)}
        onDeclined={() => setHasDeclinedInvite(true)}
      />
    ) : null;

  if (bid) {
    const canEdit = canCompanyEditBid(
      bid.status,
      detail.job.status,
      detail.job.biddingDeadline
    );

    if (isEditing && canEdit) {
      return (
        <div className="space-y-4">
          {invitationBanner}
          <BidForm
            mode="edit"
            eventId={detail.job.id}
            eventDate={detail.job.eventDate}
            biddingDeadline={detail.job.biddingDeadline}
            budgetMin={detail.job.budgetMin}
            budgetMax={detail.job.budgetMax}
            quota={quota}
            initialBid={bid}
            onCancelEdit={() => setIsEditing(false)}
            onSaved={() => setIsEditing(false)}
          />
        </div>
      );
    }

    return (
      <div className="space-y-4">
        {invitationBanner}
        <BidSummaryCard
          bid={bid}
          eventTitle={detail.job.title}
          eventStatus={detail.job.status}
          biddingDeadline={detail.job.biddingDeadline}
          onEditClick={canEdit ? () => setIsEditing(true) : undefined}
        />
      </div>
    );
  }

  if (hasDeclinedInvite && detail.job.isInviteOnly) {
    return <div className="space-y-4">{invitationBanner}</div>;
  }

  if (!detail.isOpenForBidding) {
    return (
      <div className="space-y-4">
        {invitationBanner}
        <Alert>
          <ClockIcon className="size-4 text-marigold" />
          <AlertTitle>{t('biddingClosedTitle')}</AlertTitle>
          <AlertDescription>{t('biddingClosedBody')}</AlertDescription>
        </Alert>
      </div>
    );
  }

  if (!quota.canTransact) {
    return (
      <div className="space-y-4">
        {invitationBanner}
        <SubscriptionRequiredCard role="company" reason="companyBid" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {invitationBanner}

      <FairUseMeter
        kind="bids"
        planNameEn={quota.activePlan.nameEn}
        planNameBn={quota.activePlan.nameBn}
        isPaid={quota.isPaid}
        canTransact={quota.canTransact}
        currentPeriodEnd={quota.currentPeriodEnd}
        used={quota.bidsSubmittedCount}
        limit={quota.activePlan.maxBidsPerMonth}
        onUpgradeClick={() => setUpgradeOpen(true)}
      />

      {quotaState.isExhausted ? (
        <Alert variant="destructive" data-testid="bid-quota-exhausted-alert">
          <GaugeIcon className="size-4" />
          <AlertTitle>{t('quotaExhaustedTitle')}</AlertTitle>
          <AlertDescription className="space-y-3">
            <p>{t('quotaExhaustedBody')}</p>
            <Button
              type="button"
              variant="default"
              onClick={() => setUpgradeOpen(true)}
              className="min-h-11 px-4 text-sm font-semibold"
            >
              {t('comparePlansCta')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <BidForm
          mode="create"
          eventId={detail.job.id}
          eventDate={detail.job.eventDate}
          biddingDeadline={detail.job.biddingDeadline}
          budgetMin={detail.job.budgetMin}
          budgetMax={detail.job.budgetMax}
          quota={quota}
        />
      )}

      <SubscriptionRequiredDialog
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        role="company"
        reason="companyBid"
      />
    </div>
  );
}
