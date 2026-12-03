import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { getVendorVerificationSummary } from '@/features/profiles/queries';
import { VendorServicesManager } from '@/features/vendors/components/VendorServicesManager';
import { getVendorOwnServices } from '@/features/vendors/queries';
import { VerificationStatusBanner } from '@/components/shared/VerificationStatusBanner';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('vendors.servicesPage');
  return { title: t('metaTitle') };
}

export default async function VendorServicesPage() {
  const session = await requireRoleProfile('vendor');
  const [servicesData, verification] = await Promise.all([
    getVendorOwnServices(session.userId),
    getVendorVerificationSummary(session.userId),
  ]);

  if (!servicesData.context) {
    return null;
  }

  return (
    <div className="space-y-6">
      {verification && verification.verificationStatus !== 'verified' && (
        <VerificationStatusBanner
          role="vendor"
          status={verification.verificationStatus}
          rejectionReason={verification.rejectionReason}
        />
      )}

      <VendorServicesManager
        userId={session.userId}
        context={servicesData.context}
        services={servicesData.services}
        activeCount={servicesData.activeCount}
        totalCount={servicesData.totalCount}
        isOverCap={servicesData.isOverCap}
        categories={servicesData.categories}
      />
    </div>
  );
}
