import { requireAuthenticatedProfile } from '@/features/auth/queries';
import { DashboardShell } from '@/components/layout/DashboardShell';

export default async function DashboardGroupLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireAuthenticatedProfile();

  return <DashboardShell session={session}>{children}</DashboardShell>;
}
