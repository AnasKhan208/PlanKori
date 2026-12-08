import { getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { AdminSubscriptionsManager } from '@/features/subscriptions/components/AdminSubscriptionsManager';
import { CommissionSettingsForm } from '@/features/subscriptions/components/CommissionSettingsForm';
import {
  getCommissionAuditHistory,
  getPublicPricingData,
  getSubscriptionAuditHistory,
  searchAdminUserSubscriptions,
} from '@/features/subscriptions/queries';

export default async function AdminSubscriptionsPage() {
  await requireRoleProfile('admin');
  const t = await getTranslations('subscription.admin');

  const [pricing, initialUsers, commissionAudit, subscriptionAudit] =
    await Promise.all([
      getPublicPricingData(),
      searchAdminUserSubscriptions('', 30),
      getCommissionAuditHistory(20),
      getSubscriptionAuditHistory(20),
    ]);

  return (
    <div className="space-y-8">
      <div className="space-y-1.5">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          {t('pageTitle')}
        </h1>
        <p className="text-sm text-muted-foreground sm:text-base">
          {t('pageSubtitle')}
        </p>
      </div>

      <CommissionSettingsForm
        initialCompanyPct={pricing.commission.companyPct}
        initialVendorPct={pricing.commission.vendorPct}
        auditHistory={commissionAudit}
      />

      <AdminSubscriptionsManager
        initialUsers={initialUsers}
        auditHistory={subscriptionAudit}
      />
    </div>
  );
}
