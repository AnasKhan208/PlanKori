import { SparklesIcon } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import type { AuthenticatedSessionData } from '@/features/auth/queries';
import { Link } from '@/i18n/navigation';
import { getDashboardPathForRole } from '@/lib/utils/auth-routing';

interface PublicFooterProps {
  session: AuthenticatedSessionData | null;
}

export async function PublicFooter({ session }: PublicFooterProps) {
  const tCommon = await getTranslations('common');
  const tNav = await getTranslations('navbar');
  const tFooter = await getTranslations('footer');
  const tRoles = await getTranslations('roles');

  return (
    <footer className="border-t border-border bg-card">
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-base font-extrabold text-foreground">
              <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
                <SparklesIcon className="size-3.5" />
              </span>
              <span>{tCommon('brand')}</span>
            </div>
            <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
              {tFooter('summary')}
            </p>
            <p className="inline-flex rounded-full border border-marigold/30 bg-marigold-tint px-3 py-1 font-mono text-xs font-medium text-accent-foreground">
              {tFooter('bdContext')}
            </p>
          </div>

          <div className="space-y-2.5">
            <h2 className="text-xs font-bold tracking-wider text-foreground uppercase">
              {tFooter('rolesHeading')}
            </h2>
            <ul className="space-y-1.5 text-sm text-muted-foreground">
              <li>{tRoles('host.label')}</li>
              <li>{tRoles('company.label')}</li>
              <li>{tRoles('vendor.label')}</li>
            </ul>
          </div>

          <div className="space-y-2.5">
            <h2 className="text-xs font-bold tracking-wider text-foreground uppercase">
              {tFooter('quickLinks')}
            </h2>
            <div className="flex flex-col items-start gap-1">
              <Link
                href="/companies"
                className="inline-flex min-h-11 items-center text-sm font-medium text-foreground hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none rounded-sm"
              >
                {tCommon('companiesDirectory')}
              </Link>
              <Link
                href="/vendors"
                className="inline-flex min-h-11 items-center text-sm font-medium text-foreground hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none rounded-sm"
              >
                {tCommon('vendorsDirectory')}
              </Link>
              <Link
                href="/pricing"
                className="inline-flex min-h-11 items-center text-sm font-medium text-foreground hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none rounded-sm"
              >
                {tNav('pricing')}
              </Link>
              {session ? (
                <>
                  <Link
                    href={getDashboardPathForRole(session.role)}
                    className="inline-flex min-h-11 items-center text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none rounded-sm"
                  >
                    {tCommon('goToDashboard')}
                  </Link>
                  <Link
                    href="/settings/profile"
                    className="inline-flex min-h-11 items-center text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none rounded-sm"
                  >
                    {tCommon('settings')}
                  </Link>
                </>
              ) : (
                <>
                  <Link
                    href="/register"
                    className="inline-flex min-h-11 items-center text-sm font-medium text-muted-foreground hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none rounded-sm"
                  >
                    {tCommon('register')}
                  </Link>
                  <Link
                    href="/login"
                    className="inline-flex min-h-11 items-center text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none rounded-sm"
                  >
                    {tCommon('login')}
                  </Link>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="mt-8 border-t border-border pt-6 text-xs text-muted-foreground">
          {tFooter('copyright')}
        </div>
      </div>
    </footer>
  );
}
