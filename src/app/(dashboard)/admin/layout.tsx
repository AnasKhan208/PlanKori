import { requireRoleProfile } from '@/features/auth/queries';

export default async function AdminRoleLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireRoleProfile('admin');
  return <>{children}</>;
}
