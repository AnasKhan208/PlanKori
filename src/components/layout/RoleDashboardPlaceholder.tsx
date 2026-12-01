import {
  BadgeCheckIcon,
  CreditCardIcon,
  SettingsIcon,
  ShieldCheckIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import type { AuthenticatedSessionData } from '@/features/auth/queries';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

export interface DashboardQuickLink {
  href: string;
  label: string;
  variant?: 'default' | 'outline';
}

interface RoleDashboardPlaceholderProps {
  session: AuthenticatedSessionData;
  banner?: React.ReactNode;
  extraStatLabel?: string;
  extraStatValue?: string;
  quickLinks?: DashboardQuickLink[];
}

export async function RoleDashboardPlaceholder({
  session,
  banner,
  extraStatLabel,
  extraStatValue,
  quickLinks,
}: RoleDashboardPlaceholderProps) {
  const locale = await getLocale();
  const tHome = await getTranslations('dashboard.home');
  const tRoles = await getTranslations('roles');
  const tCommon = await getTranslations('common');

  const planDisplayName = session.plan
    ? locale === 'bn'
      ? session.plan.nameBn
      : session.plan.nameEn
    : session.role === 'admin'
      ? tCommon('adminPlanLabel')
      : tCommon('freePlanFallback');

  const nextDescByRole = {
    host: tHome('hostNextDesc'),
    company: tHome('companyNextDesc'),
    vendor: tHome('vendorNextDesc'),
    admin: tHome('adminNextDesc'),
  } as const;

  return (
    <div className="space-y-6">
      {banner}

      <div className="space-y-1.5">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          {tHome('welcome', { name: session.fullName })}
        </h1>
        <p className="text-sm text-muted-foreground sm:text-base">
          {tHome('subtitle')}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-2 text-xs font-medium">
              <BadgeCheckIcon className="size-4 text-primary" />
              <span>{tHome('roleCardTitle')}</span>
            </CardDescription>
            <CardTitle className="text-lg font-bold text-foreground">
              {tRoles(`${session.role}.label`)}
            </CardTitle>
          </CardHeader>
        </Card>

        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-2 text-xs font-medium">
              <CreditCardIcon className="size-4 text-marigold" />
              <span>{tHome('planCardTitle')}</span>
            </CardDescription>
            <CardTitle className="text-lg font-bold text-foreground">
              {planDisplayName}
            </CardTitle>
          </CardHeader>
        </Card>

        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-2 text-xs font-medium">
              <ShieldCheckIcon className="size-4 text-primary" />
              <span>{extraStatLabel ?? tHome('statusCardTitle')}</span>
            </CardDescription>
            <CardTitle className="text-lg font-bold text-primary">
              {extraStatValue ?? tHome('statusActive')}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Card className="border-border bg-card shadow-xs">
        <CardHeader className="space-y-1.5">
          <CardTitle className="text-base font-bold sm:text-lg">
            {tHome('nextSliceTitle')}
          </CardTitle>
          <CardDescription className="text-sm leading-relaxed">
            {nextDescByRole[session.role]}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          {quickLinks && quickLinks.length > 0 ? (
            quickLinks.map((ql) => (
              <Link
                key={ql.href}
                href={ql.href}
                className={cn(
                  buttonVariants({ variant: ql.variant ?? 'default' }),
                  'min-h-11 gap-2 text-sm font-semibold'
                )}
              >
                <span>{ql.label}</span>
              </Link>
            ))
          ) : (
            <Link
              href="/settings/profile"
              className={cn(
                buttonVariants({ variant: 'outline' }),
                'min-h-11 gap-2 text-sm font-semibold'
              )}
            >
              <SettingsIcon className="size-4" />
              <span>{tHome('manageSettingsCta')}</span>
            </Link>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
