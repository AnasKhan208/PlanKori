'use client';

import { useState } from 'react';
import { FairUseMeter } from '@/features/subscriptions/components/FairUseMeter';
import { SubscriptionRequiredDialog } from '@/features/subscriptions/components/SubscriptionRequiredDialog';
import type { VendorPlanSummary } from '@/features/vendors/queries';

interface VendorDashboardQuotaSectionProps {
  activeCount: number;
  activePlan: VendorPlanSummary;
  isPaid?: boolean;
  canTransact?: boolean;
  currentPeriodEnd?: string | null;
}

export function VendorDashboardQuotaSection({
  activeCount,
  activePlan,
  isPaid,
  canTransact,
  currentPeriodEnd = null,
}: VendorDashboardQuotaSectionProps) {
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const resolvedPaid = isPaid ?? activePlan.maxActiveServices === null;
  const resolvedCanTransact = canTransact ?? resolvedPaid;

  return (
    <>
      <FairUseMeter
        kind="services"
        planNameEn={activePlan.nameEn}
        planNameBn={activePlan.nameBn}
        isPaid={resolvedPaid}
        canTransact={resolvedCanTransact}
        currentPeriodEnd={currentPeriodEnd}
        used={activeCount}
        limit={activePlan.maxActiveServices}
        onUpgradeClick={() => setUpgradeOpen(true)}
      />

      <SubscriptionRequiredDialog
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        role="vendor"
        reason="vendorServiceLimit"
      />
    </>
  );
}
