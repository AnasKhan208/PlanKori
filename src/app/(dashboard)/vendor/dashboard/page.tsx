import { requireRoleProfile } from '@/features/auth/queries';
import { RoleDashboardPlaceholder } from '@/components/layout/RoleDashboardPlaceholder';

export default async function VendorDashboardPage() {
  const session = await requireRoleProfile('vendor');
  return <RoleDashboardPlaceholder session={session} />;
}
