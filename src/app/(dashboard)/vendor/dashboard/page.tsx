import { getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { getVendorVerificationSummary } from '@/features/profiles/queries';
import { RoleDashboardPlaceholder } from '@/components/layout/RoleDashboardPlaceholder';
import { VerificationStatusBanner } from '@/components/shared/VerificationStatusBanner';

export default async function VendorDashboardPage() {
  const session = await requireRoleProfile('vendor');
  const [summary, tNav] = await Promise.all([
    getVendorVerificationSummary(session.userId),
    getTranslations('dashboard.nav'),
  ]);

  return (
    <RoleDashboardPlaceholder
      session={session}
      banner={
        summary ? (
          <VerificationStatusBanner
            role="vendor"
            status={summary.verificationStatus}
            rejectionReason={summary.rejectionReason}
          />
        ) : undefined
      }
      quickLinks={[
        {
          href: '/vendor/profile',
          label: tNav('vendorProfile'),
          variant: 'default',
        },
        {
          href: '/vendor/verification',
          label: tNav('verification'),
          variant: 'outline',
        },
      ]}
    />
  );
}
