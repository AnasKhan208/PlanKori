'use client';

import { useState } from 'react';
import { useLocale } from 'next-intl';
import { CompanyUpgradeDialog } from '@/features/bidding/components/CompanyUpgradeDialog';
import type {
  CompanyRfqQuotaSummary,
  VendorQuotationQuotaSummary,
} from '@/features/rfq/queries';
import { VendorUpgradeDialog } from '@/features/vendors/components/ServiceLimitDialog';
import { QuotaUsageMeter } from '@/components/shared/QuotaUsageMeter';

export function CompanyRfqQuotaSection({
  quota,
}: {
  quota: CompanyRfqQuotaSummary;
}) {
  const locale = useLocale();
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  const planName =
    locale === 'bn' ? quota.activePlan.nameBn : quota.activePlan.nameEn;

  return (
    <>
      <QuotaUsageMeter
        planName={planName}
        used={quota.rfqsSentCount}
        limit={quota.activePlan.maxRfqsPerMonth}
        namespace="rfq.companyQuotaMeter"
        onUpgradeClick={() => setUpgradeOpen(true)}
      />

      <CompanyUpgradeDialog
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        plans={quota.allCompanyPlans}
        currentPlanCode={quota.activePlan.code}
        reason="rfqLimit"
      />
    </>
  );
}

export function VendorQuotationQuotaSection({
  quota,
}: {
  quota: VendorQuotationQuotaSummary;
}) {
  const locale = useLocale();
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  const planName =
    locale === 'bn' ? quota.activePlan.nameBn : quota.activePlan.nameEn;

  return (
    <>
      <QuotaUsageMeter
        planName={planName}
        used={quota.quotationsSubmittedCount}
        limit={quota.activePlan.maxQuotationsPerMonth}
        namespace="rfq.vendorQuotaMeter"
        onUpgradeClick={() => setUpgradeOpen(true)}
      />

      <VendorUpgradeDialog
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        plans={quota.allVendorPlans}
        currentPlanCode={quota.activePlan.code}
        reason="quotationLimit"
      />
    </>
  );
}
