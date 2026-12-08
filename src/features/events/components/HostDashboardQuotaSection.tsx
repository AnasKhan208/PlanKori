'use client';

import { useState } from 'react';
import type { HostQuotaSummary } from '@/features/events/queries';
import { FreeEventsMeter } from '@/features/subscriptions/components/FreeEventsMeter';
import { SubscriptionRequiredDialog } from '@/features/subscriptions/components/SubscriptionRequiredDialog';

interface HostDashboardQuotaSectionProps {
  quota: HostQuotaSummary;
}

export function HostDashboardQuotaSection({
  quota,
}: HostDashboardQuotaSectionProps) {
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  return (
    <>
      <FreeEventsMeter
        publishedCount={quota.lifetimeEventsPublished}
        maxEventsLifetime={quota.maxEventsLifetime}
        planNameEn={quota.activePlan.nameEn}
        planNameBn={quota.activePlan.nameBn}
        isPaid={quota.isPaid}
        currentPeriodEnd={quota.currentPeriodEnd}
        onUpgradeClick={() => setUpgradeOpen(true)}
      />

      <SubscriptionRequiredDialog
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        role="host"
        reason="hostEventsLimit"
      />
    </>
  );
}
