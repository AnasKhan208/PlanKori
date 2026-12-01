import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { VendorProfileForm } from '@/features/profiles/components/VendorProfileForm';
import {
  getActiveVendorCategories,
  getVendorProfileForOwner,
} from '@/features/profiles/queries';
import { VerificationStatusBanner } from '@/components/shared/VerificationStatusBanner';

export default async function VendorProfilePage() {
  const session = await requireRoleProfile('vendor');
  const [vendor, categories, t] = await Promise.all([
    getVendorProfileForOwner(session.userId),
    getActiveVendorCategories(),
    getTranslations('profiles.vendorForm'),
  ]);

  if (!vendor) {
    notFound();
  }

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
        role="vendor"
        status={vendor.verification_status}
        rejectionReason={vendor.rejection_reason}
      />

      <VendorProfileForm
        vendor={vendor}
        categories={categories}
        userId={session.userId}
      />
    </div>
  );
}
