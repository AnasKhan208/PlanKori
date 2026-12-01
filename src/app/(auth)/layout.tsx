import { getOptionalSessionProfile } from '@/features/auth/queries';
import { PublicFooter } from '@/components/layout/PublicFooter';
import { PublicNavbar } from '@/components/layout/PublicNavbar';

export default async function AuthGroupLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getOptionalSessionProfile();

  return (
    <div className="flex min-h-screen flex-col">
      <PublicNavbar session={session} />
      <main className="flex flex-1 items-center justify-center px-4 py-10 sm:px-6 sm:py-14">
        {children}
      </main>
      <PublicFooter session={session} />
    </div>
  );
}
