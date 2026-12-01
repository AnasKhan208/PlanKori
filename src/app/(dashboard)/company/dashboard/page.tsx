import { getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { getCompanyVerificationSummary } from '@/features/profiles/queries';
import { RoleDashboardPlaceholder } from '@/components/layout/RoleDashboardPlaceholder';
import { VerificationStatusBanner } from '@/components/shared/VerificationStatusBanner';

export default async function CompanyDashboardPage() {
  const session = await requireRoleProfile('company');
  const [summary, tNav] = await Promise.all([
    getCompanyVerificationSummary(session.userId),
    getTranslations('dashboard.nav'),
  ]);

  return (
    <RoleDashboardPlaceholder
      session={session}
      banner={
        summary ? (
          <VerificationStatusBanner
            role="company"
            status={summary.verificationStatus}
            rejectionReason={summary.rejectionReason}
          />
        ) : undefined
      }
      quickLinks={[
        {
          href: '/company/profile',
          label: tNav('companyProfile'),
          variant: 'default',
        },
        {
          href: '/company/verification',
          label: tNav('verification'),
          variant: 'outline',
        },
      ]}
    />
  );
}
