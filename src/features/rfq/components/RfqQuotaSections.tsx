'use client';

import { useState } from 'react';
import type {
  CompanyRfqQuotaSummary,
  VendorQuotationQuotaSummary,
} from '@/features/rfq/queries';
import { FairUseMeter } from '@/features/subscriptions/components/FairUseMeter';
import { SubscriptionRequiredDialog } from '@/features/subscriptions/components/SubscriptionRequiredDialog';

export function CompanyRfqQuotaSection({
  quota,
}: {
  quota: CompanyRfqQuotaSummary;
}) {
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  return (
    <>
      <FairUseMeter
        kind="rfqs"
        planNameEn={quota.activePlan.nameEn}
        planNameBn={quota.activePlan.nameBn}
        isPaid={quota.isPaid}
        canTransact={quota.canTransact}
        currentPeriodEnd={quota.currentPeriodEnd}
        used={quota.rfqsSentCount}
        limit={quota.activePlan.maxRfqsPerMonth}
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

export function VendorQuotationQuotaSection({
  quota,
}: {
  quota: VendorQuotationQuotaSummary;
}) {
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  return (
    <>
      <FairUseMeter
        kind="quotations"
        planNameEn={quota.activePlan.nameEn}
        planNameBn={quota.activePlan.nameBn}
        isPaid={quota.isPaid}
        canTransact={quota.canTransact}
        currentPeriodEnd={quota.currentPeriodEnd}
        used={quota.quotationsSubmittedCount}
        limit={quota.activePlan.maxQuotationsPerMonth}
        onUpgradeClick={() => setUpgradeOpen(true)}
      />

      <SubscriptionRequiredDialog
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        role="vendor"
        reason="vendorQuota"
      />
    </>
  );
}
