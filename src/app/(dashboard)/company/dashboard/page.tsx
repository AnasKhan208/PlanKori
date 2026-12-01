import { requireRoleProfile } from '@/features/auth/queries';
import { RoleDashboardPlaceholder } from '@/components/layout/RoleDashboardPlaceholder';

export default async function CompanyDashboardPage() {
  const session = await requireRoleProfile('company');
  return <RoleDashboardPlaceholder session={session} />;
}
