import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { BookingDetailView } from '@/features/bookings/components/BookingDetailView';
import { getCompanyBookingDetail } from '@/features/bookings/queries';
import { getConversationIdByBookingOrRfq } from '@/features/chat/queries';
import { getAvailableGateways } from '@/features/payments/actions';
import {
  getContractSettlementLinks,
  getPayoutMode,
} from '@/features/payments/queries';

interface CompanyBookingDetailPageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({
  params,
}: CompanyBookingDetailPageProps): Promise<Metadata> {
  const { id } = await params;
  const session = await requireRoleProfile('company');
  const [t, detail] = await Promise.all([
    getTranslations('bookings.detail'),
    getCompanyBookingDetail(session.userId, id),
  ]);
  if (!detail) {
    return { title: t('metaTitle') };
  }
  return { title: `${detail.booking.bookingReference} | PlanKori` };
}

export default async function CompanyBookingDetailPage({
  params,
}: CompanyBookingDetailPageProps) {
  const { id } = await params;
  const session = await requireRoleProfile('company');
  const detail = await getCompanyBookingDetail(session.userId, id);

  if (!detail) {
    notFound();
  }

  const [conversationId, availableGateways, payoutMode, settlementLinks] =
    await Promise.all([
      getConversationIdByBookingOrRfq(
        detail.booking.id,
        detail.booking.rfqId
      ),
      getAvailableGateways(),
      getPayoutMode(),
      detail.booking.status === 'cancelled'
        ? getContractSettlementLinks(detail.booking.milestones.map((m) => m.id))
        : Promise.resolve([]),
    ]);

  return (
    <BookingDetailView
      detail={detail}
      perspective="company"
      conversationId={conversationId}
      availableGateways={availableGateways}
      payoutMode={payoutMode}
      currentUserId={session.userId}
      settlementLinks={settlementLinks}
    />
  );
}
