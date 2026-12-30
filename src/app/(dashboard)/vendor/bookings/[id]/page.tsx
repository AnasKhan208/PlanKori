import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { BookingDetailView } from '@/features/bookings/components/BookingDetailView';
import { getVendorBookingDetail } from '@/features/bookings/queries';
import { getConversationIdByBookingOrRfq } from '@/features/chat/queries';
import {
  getContractSettlementLinks,
  getPayoutMode,
} from '@/features/payments/queries';

interface VendorBookingDetailPageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({
  params,
}: VendorBookingDetailPageProps): Promise<Metadata> {
  const { id } = await params;
  const session = await requireRoleProfile('vendor');
  const [t, detail] = await Promise.all([
    getTranslations('bookings.detail'),
    getVendorBookingDetail(session.userId, id),
  ]);
  if (!detail) {
    return { title: t('metaTitle') };
  }
  return { title: `${detail.booking.bookingReference} | PlanKori` };
}

export default async function VendorBookingDetailPage({
  params,
}: VendorBookingDetailPageProps) {
  const { id } = await params;
  const session = await requireRoleProfile('vendor');
  const detail = await getVendorBookingDetail(session.userId, id);

  if (!detail) {
    notFound();
  }

  const [conversationId, payoutMode, settlementLinks] = await Promise.all([
    getConversationIdByBookingOrRfq(
      detail.booking.id,
      detail.booking.rfqId
    ),
    getPayoutMode(),
    detail.booking.status === 'cancelled'
      ? getContractSettlementLinks(detail.booking.milestones.map((m) => m.id))
      : Promise.resolve([]),
  ]);

  return (
    <BookingDetailView
      detail={detail}
      perspective="vendor"
      conversationId={conversationId}
      payoutMode={payoutMode}
      currentUserId={session.userId}
      settlementLinks={settlementLinks}
    />
  );
}
