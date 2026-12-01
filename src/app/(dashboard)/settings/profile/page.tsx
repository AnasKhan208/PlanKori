import { KeyRoundIcon, LanguagesIcon, UserIcon } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { LanguageSelectField } from '@/features/auth/components/LanguageSelectField';
import { requireAuthenticatedProfile } from '@/features/auth/queries';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export default async function ProfileSettingsPage() {
  const session = await requireAuthenticatedProfile();
  const t = await getTranslations('settings');
  const tRoles = await getTranslations('roles');
  const tCommon = await getTranslations('common');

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

      <Card className="border-border bg-card shadow-xs">
        <CardHeader className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base font-bold sm:text-lg">
              <UserIcon className="size-4 text-primary" />
              <span>{t('identityTitle')}</span>
            </CardTitle>
            <span className="rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
              {tCommon('readOnly')}
            </span>
          </div>
          <CardDescription>{t('identityDesc')}</CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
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
          </div>

          <div className="max-w-xs space-y-1.5">
            <Label htmlFor="profile-role">{t('role')}</Label>
            <Input
              id="profile-role"
              value={tRoles(`${session.role}.label`)}
              readOnly
              disabled
              className="min-h-11 bg-muted/50"
            />
          </div>

          <p className="rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
            {t('readOnlyNotice')}
          </p>
        </CardContent>
      </Card>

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
