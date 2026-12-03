'use client';

import { useState } from 'react';
import { useLocale } from 'next-intl';
import type { VendorPlanSummary } from '@/features/vendors/queries';
import { QuotaUsageMeter } from '@/components/shared/QuotaUsageMeter';
import { ServiceLimitDialog } from '@/features/vendors/components/ServiceLimitDialog';

interface VendorDashboardQuotaSectionProps {
  activeCount: number;
  activePlan: VendorPlanSummary;
  allVendorPlans: VendorPlanSummary[];
}

export function VendorDashboardQuotaSection({
  activeCount,
  activePlan,
  allVendorPlans,
}: VendorDashboardQuotaSectionProps) {
  const locale = useLocale();
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  const planName = locale === 'bn' ? activePlan.nameBn : activePlan.nameEn;

  return (
    <>
      <QuotaUsageMeter
        namespace="vendors.quotaMeter"
        planName={planName}
        used={activeCount}
        limit={activePlan.maxActiveServices}
        onUpgradeClick={() => setUpgradeOpen(true)}
      />

      <ServiceLimitDialog
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        plans={allVendorPlans}
        currentPlanCode={activePlan.code}
      />
    </>
  );
}
