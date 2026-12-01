import { requireRoleProfile } from '@/features/auth/queries';
import { RoleDashboardPlaceholder } from '@/components/layout/RoleDashboardPlaceholder';

export default async function AdminDashboardPage() {
  const session = await requireRoleProfile('admin');
  return <RoleDashboardPlaceholder session={session} />;
}
