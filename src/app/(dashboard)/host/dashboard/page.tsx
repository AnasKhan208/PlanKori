import { requireRoleProfile } from '@/features/auth/queries';
import { RoleDashboardPlaceholder } from '@/components/layout/RoleDashboardPlaceholder';

export default async function HostDashboardPage() {
  const session = await requireRoleProfile('host');
  return <RoleDashboardPlaceholder session={session} />;
}
