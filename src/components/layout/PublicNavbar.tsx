import { SparklesIcon } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import type { AuthenticatedSessionData } from '@/features/auth/queries';
import { Link } from '@/i18n/navigation';
import { LocaleSwitcher } from '@/components/layout/LocaleSwitcher';
import { UserAccountDropdown } from '@/components/layout/UserAccountDropdown';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface PublicNavbarProps {
  session: AuthenticatedSessionData | null;
}

export async function PublicNavbar({ session }: PublicNavbarProps) {
  const tCommon = await getTranslations('common');
  const tNav = await getTranslations('navbar');

  return (
    <header className="sticky top-0 z-40 w-full border-b border-border bg-card/95 backdrop-blur-sm">
      <div className="mx-auto flex min-h-16 max-w-6xl items-center justify-between gap-2 px-4 py-2 sm:px-6">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center gap-2 rounded-lg px-1 text-lg font-extrabold tracking-tight text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
              <SparklesIcon className="size-4" />
            </span>
            <span>{tCommon('brand')}</span>
          </Link>

          <nav
            aria-label="Primary"
            className="hidden items-center gap-1 md:flex"
          >
            <Link
              href="/companies"
              className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              {tNav('companies')}
            </Link>
            <Link
              href="/vendors"
              className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              {tNav('vendors')}
            </Link>
            <Link
              href="/pricing"
              className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              {tNav('pricing')}
            </Link>
            <Link
              href="/#how-it-works"
              className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              {tNav('howItWorks')}
            </Link>
            <Link
              href="/#event-categories"
              className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              {tNav('categories')}
            </Link>
          </nav>
        </div>

        <div className="flex items-center gap-2">
          <LocaleSwitcher isAuthenticated={Boolean(session)} />

          {session ? (
            <UserAccountDropdown
              fullName={session.fullName}
              email={session.email}
              role={session.role}
              avatarUrl={session.avatarUrl}
            />
          ) : (
            <div className="flex items-center gap-1.5 sm:gap-2">
              <Link
                href="/login"
                className={cn(
                  buttonVariants({ variant: 'ghost' }),
                  'min-h-11 px-2.5 text-sm font-semibold sm:px-3.5'
                )}
              >
                {tCommon('login')}
              </Link>
              <Link
                href="/register"
                className={cn(
                  buttonVariants({ variant: 'default' }),
                  'hidden min-h-11 px-3.5 text-sm font-semibold sm:inline-flex'
                )}
              >
                {tCommon('register')}
              </Link>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
