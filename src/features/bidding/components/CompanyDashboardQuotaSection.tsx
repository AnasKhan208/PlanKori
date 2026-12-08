'use client';

import { useState } from 'react';
import type { CompanyQuotaSummary } from '@/features/bidding/queries';
import { FairUseMeter } from '@/features/subscriptions/components/FairUseMeter';
import { SubscriptionRequiredDialog } from '@/features/subscriptions/components/SubscriptionRequiredDialog';

interface CompanyDashboardQuotaSectionProps {
  quota: CompanyQuotaSummary;
}

export function CompanyDashboardQuotaSection({
  quota,
}: CompanyDashboardQuotaSectionProps) {
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  return (
    <>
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

      <SubscriptionRequiredDialog
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        role="company"
        reason="companyQuota"
      />
    </>
  );
}
