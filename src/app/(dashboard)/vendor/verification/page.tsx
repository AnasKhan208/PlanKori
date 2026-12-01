import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { KycVerificationManager } from '@/features/profiles/components/KycVerificationManager';
import { getVendorVerificationWorkspace } from '@/features/profiles/queries';

export default async function VendorVerificationPage() {
  const session = await requireRoleProfile('vendor');
  const [workspace, t] = await Promise.all([
    getVendorVerificationWorkspace(session.userId),
    getTranslations('verification.page'),
  ]);

  if (!workspace) {
    notFound();
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          {t('vendorTitle')}
        </h1>
        <p className="text-sm text-muted-foreground sm:text-base">
          {t('vendorSubtitle')}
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
