import { getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { getAdminPendingKycCount } from '@/features/profiles/queries';
import { RoleDashboardPlaceholder } from '@/components/layout/RoleDashboardPlaceholder';

export default async function AdminDashboardPage() {
  const session = await requireRoleProfile('admin');
  const [pendingCount, tAdmin, tNav] = await Promise.all([
    getAdminPendingKycCount(),
    getTranslations('adminVerifications'),
    getTranslations('dashboard.nav'),
  ]);

  return (
    <RoleDashboardPlaceholder
      session={session}
      extraStatLabel={tAdmin('pendingQueueCountLabel')}
      extraStatValue={String(pendingCount)}
      quickLinks={[
        {
          href: '/admin/verifications',
          label: tNav('kycQueue'),
          variant: 'default',
        },
      ]}
    />
  );
}
