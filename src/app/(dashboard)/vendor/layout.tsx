import { requireRoleProfile } from '@/features/auth/queries';

export default async function VendorRoleLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireRoleProfile('vendor');
  return <>{children}</>;
}
