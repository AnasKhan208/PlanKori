import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { CompanyProfileForm } from '@/features/profiles/components/CompanyProfileForm';
import { getCompanyProfileForOwner } from '@/features/profiles/queries';
import { VerificationStatusBanner } from '@/components/shared/VerificationStatusBanner';

const DEFAULT_COMPANY_FREE_PORTFOLIO_CAP = 6;

export default async function CompanyProfilePage() {
  const session = await requireRoleProfile('company');
  const [company, t] = await Promise.all([
    getCompanyProfileForOwner(session.userId),
    getTranslations('profiles.companyForm'),
  ]);

  if (!company) {
    notFound();
  }

  const maxPortfolioImages =
    session.plan?.maxPortfolioImages ?? DEFAULT_COMPANY_FREE_PORTFOLIO_CAP;

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          {t('pageTitle')}
        </h1>
        <p className="text-sm text-muted-foreground sm:text-base">
          {t('pageSubtitle')}
        </p>
      </div>

      <VerificationStatusBanner
        role="company"
        status={company.verification_status}
        rejectionReason={company.rejection_reason}
      />

      <CompanyProfileForm
        company={company}
        userId={session.userId}
        maxPortfolioImages={maxPortfolioImages}
      />
    </div>
  );
}
