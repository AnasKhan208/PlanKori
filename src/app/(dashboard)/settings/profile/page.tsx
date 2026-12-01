import {
  ArrowRightIcon,
  KeyRoundIcon,
  LanguagesIcon,
  ShieldCheckIcon,
  UserIcon,
} from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { LanguageSelectField } from '@/features/auth/components/LanguageSelectField';
import { requireAuthenticatedProfile } from '@/features/auth/queries';
import { HostProfileForm } from '@/features/profiles/components/HostProfileForm';
import { getHostProfileForEditor } from '@/features/profiles/queries';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

export default async function ProfileSettingsPage() {
  const session = await requireAuthenticatedProfile();
  const t = await getTranslations('settings');
  const tRoles = await getTranslations('roles');
  const tCommon = await getTranslations('common');

  const hostProfile =
    session.role === 'host'
      ? await getHostProfileForEditor(session.userId)
      : null;

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          {t('title')}
        </h1>
        <p className="text-sm text-muted-foreground sm:text-base">
          {t('subtitle')}
        </p>
      </div>

      {session.role === 'host' && hostProfile ? (
        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base font-bold sm:text-lg">
              <UserIcon className="size-4 text-primary" />
              <span>{t('hostProfileTitle')}</span>
            </CardTitle>
            <CardDescription>{t('hostProfileDesc')}</CardDescription>
          </CardHeader>
          <CardContent>
            <HostProfileForm
              profile={hostProfile}
              roleLabel={tRoles('host.label')}
            />
          </CardContent>
        </Card>
      ) : (
        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base font-bold sm:text-lg">
              <UserIcon className="size-4 text-primary" />
              <span>{t('identityTitle')}</span>
            </CardTitle>
            <CardDescription>{t('identityDesc')}</CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="profile-fullname">{t('fullName')}</Label>
                <Input
                  id="profile-fullname"
                  value={session.fullName}
                  readOnly
                  disabled
                  className="min-h-11 bg-muted/50"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="profile-email">{t('email')}</Label>
                <Input
                  id="profile-email"
                  value={session.email}
                  readOnly
                  disabled
                  className="min-h-11 bg-muted/50"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="profile-role">{t('role')}</Label>
                <Input
                  id="profile-role"
                  value={tRoles(`${session.role}.label`)}
                  readOnly
                  disabled
                  className="min-h-11 bg-muted/50"
                />
              </div>
            </div>

            {(session.role === 'company' || session.role === 'vendor') && (
              <div className="flex flex-col justify-between gap-3 rounded-xl border border-primary/25 bg-primary/5 p-4 sm:flex-row sm:items-center">
                <div className="space-y-1">
                  <p className="text-sm font-bold text-foreground">
                    {session.role === 'company'
                      ? t('companyProfileRedirectTitle')
                      : t('vendorProfileRedirectTitle')}
                  </p>
                  <p className="text-xs leading-relaxed text-muted-foreground sm:text-sm">
                    {session.role === 'company'
                      ? t('companyProfileRedirectBody')
                      : t('vendorProfileRedirectBody')}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href={
                      session.role === 'company'
                        ? '/company/profile'
                        : '/vendor/profile'
                    }
                    className={cn(
                      buttonVariants({ variant: 'default' }),
                      'min-h-11 gap-1.5 text-xs font-semibold sm:text-sm'
                    )}
                  >
                    <span>{t('openRoleProfileCta')}</span>
                    <ArrowRightIcon className="size-4" />
                  </Link>
                  <Link
                    href={
                      session.role === 'company'
                        ? '/company/verification'
                        : '/vendor/verification'
                    }
                    className={cn(
                      buttonVariants({ variant: 'outline' }),
                      'min-h-11 gap-1.5 bg-card text-xs font-semibold sm:text-sm'
                    )}
                  >
                    <ShieldCheckIcon className="size-4" />
                    <span>{t('openKycCta')}</span>
                  </Link>
                </div>
              </div>
            )}

            {session.role === 'admin' && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 p-4">
                <p className="text-sm text-muted-foreground">
                  {t('adminQueueRedirectBody')}
                </p>
                <Link
                  href="/admin/verifications"
                  className={cn(
                    buttonVariants({ variant: 'default' }),
                    'min-h-11 gap-1.5 text-sm font-semibold'
                  )}
                >
                  <span>{t('openAdminQueueCta')}</span>
                  <ArrowRightIcon className="size-4" />
                </Link>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Card className="border-border bg-card shadow-xs">
        <CardHeader className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-base font-bold sm:text-lg">
            <LanguagesIcon className="size-4 text-primary" />
            <span>{t('languageTitle')}</span>
          </CardTitle>
          <CardDescription>{t('languageDesc')}</CardDescription>
        </CardHeader>
        <CardContent>
          <LanguageSelectField />
        </CardContent>
      </Card>

      <Card className="border-border bg-card shadow-xs">
        <CardHeader className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base font-bold sm:text-lg">
              <KeyRoundIcon className="size-4 text-marigold" />
              <span>{t('securityTitle')}</span>
            </CardTitle>
            <span className="rounded-full border border-marigold/30 bg-marigold-tint px-2.5 py-0.5 text-xs font-semibold text-accent-foreground">
              {tCommon('comingSoon')}
            </span>
          </div>
          <CardDescription>{t('securityDesc')}</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {t('passwordComingSoon')}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
