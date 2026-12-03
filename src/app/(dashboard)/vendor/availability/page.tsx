import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { VendorAvailabilityManager } from '@/features/vendors/components/VendorAvailabilityManager';
import {
  getVendorOwnAvailability,
  getVendorWorkspaceContext,
} from '@/features/vendors/queries';
import {
  AVAILABILITY_MAX_WINDOW_DAYS,
  getDhakaDateWindow,
} from '@/lib/utils/date';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('vendors.availabilityPage');
  return { title: t('metaTitle') };
}

export default async function VendorAvailabilityPage() {
  const session = await requireRoleProfile('vendor');
  const context = await getVendorWorkspaceContext(session.userId);
  if (!context) {
    return null;
  }

  const window = getDhakaDateWindow(AVAILABILITY_MAX_WINDOW_DAYS);
  const items = await getVendorOwnAvailability(
    context.vendorId,
    window.start,
    window.end
  );

  return (
    <VendorAvailabilityManager
      minDate={window.start}
      maxDate={window.end}
      initialItems={items}
      verificationStatus={context.verificationStatus}
    />
  );
}
