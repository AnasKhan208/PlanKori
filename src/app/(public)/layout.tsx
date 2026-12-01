import { getOptionalSessionProfile } from '@/features/auth/queries';
import { PublicFooter } from '@/components/layout/PublicFooter';
import { PublicNavbar } from '@/components/layout/PublicNavbar';

export default async function PublicLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getOptionalSessionProfile();

  return (
    <div className="flex min-h-screen flex-col">
      <PublicNavbar session={session} />
      <main className="flex-1">{children}</main>
      <PublicFooter session={session} />
    </div>
  );
}
