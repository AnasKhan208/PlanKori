'use client';

import { useState } from 'react';
import { useLocale } from 'next-intl';
import { HostUpgradeDialog } from '@/features/events/components/HostUpgradeDialog';
import type { HostQuotaSummary } from '@/features/events/queries';
import { QuotaUsageMeter } from '@/components/shared/QuotaUsageMeter';

interface HostDashboardQuotaSectionProps {
  quota: HostQuotaSummary;
}

export function HostDashboardQuotaSection({
  quota,
}: HostDashboardQuotaSectionProps) {
  const locale = useLocale();
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  const planName =
    locale === 'bn' ? quota.activePlan.nameBn : quota.activePlan.nameEn;

  return (
    <>
      <QuotaUsageMeter
        planName={planName}
        used={quota.eventsPostedCount}
        limit={quota.activePlan.maxEventsPerMonth}
        onUpgradeClick={() => setUpgradeOpen(true)}
      />

      <HostUpgradeDialog
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        reason="quota"
        plans={quota.allHostPlans}
        currentPlanCode={quota.activePlan.code}
      />
    </>
  );
}
