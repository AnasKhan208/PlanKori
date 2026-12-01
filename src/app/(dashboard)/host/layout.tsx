import { requireRoleProfile } from '@/features/auth/queries';

export default async function HostRoleLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireRoleProfile('host');
  return <>{children}</>;
}
