import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { KycVerificationManager } from '@/features/profiles/components/KycVerificationManager';
import { getCompanyVerificationWorkspace } from '@/features/profiles/queries';

export default async function CompanyVerificationPage() {
  const session = await requireRoleProfile('company');
  const [workspace, t] = await Promise.all([
    getCompanyVerificationWorkspace(session.userId),
    getTranslations('verification.page'),
  ]);

  if (!workspace) {
    notFound();
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          {t('companyTitle')}
        </h1>
        <p className="text-sm text-muted-foreground sm:text-base">
          {t('companySubtitle')}
        </p>
      </div>

      <KycVerificationManager
        userId={session.userId}
        provider={workspace.provider}
        latestDocumentsByType={workspace.latestDocumentsByType}
      />
    </div>
  );
}
