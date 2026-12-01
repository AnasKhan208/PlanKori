import { requireRoleProfile } from '@/features/auth/queries';

export default async function CompanyRoleLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireRoleProfile('company');
  return <>{children}</>;
}
