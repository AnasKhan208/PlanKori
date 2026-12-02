'use client';

import { useState } from 'react';
import { useLocale } from 'next-intl';
import { CompanyUpgradeDialog } from '@/features/bidding/components/CompanyUpgradeDialog';
import type { CompanyQuotaSummary } from '@/features/bidding/queries';
import { QuotaUsageMeter } from '@/components/shared/QuotaUsageMeter';

interface CompanyDashboardQuotaSectionProps {
  quota: CompanyQuotaSummary;
}

export function CompanyDashboardQuotaSection({
  quota,
}: CompanyDashboardQuotaSectionProps) {
  const locale = useLocale();
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  const planName =
    locale === 'bn' ? quota.activePlan.nameBn : quota.activePlan.nameEn;

  return (
    <>
      <QuotaUsageMeter
        planName={planName}
        used={quota.bidsSubmittedCount}
        limit={quota.activePlan.maxBidsPerMonth}
        namespace="bidding.quotaMeter"
        onUpgradeClick={() => setUpgradeOpen(true)}
      />

      <CompanyUpgradeDialog
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        plans={quota.allCompanyPlans}
        currentPlanCode={quota.activePlan.code}
      />
    </>
  );
}
