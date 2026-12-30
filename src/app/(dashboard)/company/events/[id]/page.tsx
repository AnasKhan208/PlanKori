import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ArrowLeftIcon } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { getCompanyBiddingContext } from '@/features/bidding/queries';
import { getCompanyEventExecutionData } from '@/features/bookings/queries';
import { OpenChatButton } from '@/features/chat/components/OpenChatButton';
import { getCompanyEventConversationMap } from '@/features/chat/queries';
import { getAvailableGateways } from '@/features/payments/actions';
import {
  getContractSettlementLinks,
  getPayoutMode,
} from '@/features/payments/queries';
import { CompanyEventWorkspaceTabs } from '@/features/rfq/components/CompanyEventWorkspaceTabs';
import { getCompanyAwardedEventDetail } from '@/features/rfq/queries';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface CompanyAwardedEventDetailPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}

export async function generateMetadata({
  params,
}: CompanyAwardedEventDetailPageProps): Promise<Metadata> {
  const { id } = await params;
  const session = await requireRoleProfile('company');
  const [t, detail] = await Promise.all([
    getTranslations('rfq.eventWorkspace'),
    getCompanyAwardedEventDetail(session.userId, id),
  ]);
  if (!detail) {
    return { title: t('metaTitle') };
  }
  return { title: `${detail.event.title} | PlanKori` };
}

export default async function CompanyAwardedEventDetailPage({
  params,
  searchParams,
}: CompanyAwardedEventDetailPageProps) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const session = await requireRoleProfile('company');
  const [t, detail, compContext] = await Promise.all([
    getTranslations('rfq.eventWorkspace'),
    getCompanyAwardedEventDetail(session.userId, id),
    getCompanyBiddingContext(session.userId),
  ]);

  if (!detail || !compContext) {
    notFound();
  }

  const finalMilestoneStatus =
    detail.track1Milestones.find((m) => m.milestoneType === 'final')?.status ??
    null;

  const [
    execution,
    conversationMap,
    availableGateways,
    payoutMode,
    settlementLinks,
  ] = await Promise.all([
    getCompanyEventExecutionData({
      userId: session.userId,
      companyId: compContext.companyId,
      eventId: detail.event.id,
      eventStatus: detail.event.status,
      eventDate: detail.event.eventDate,
      eventEndDate: detail.event.eventEndDate,
      readyForCompletionAt: detail.event.readyForCompletionAt,
      finalMilestoneStatus,
    }),
    getCompanyEventConversationMap([detail.event.id]),
    getAvailableGateways(),
    getPayoutMode(),
    detail.event.status === 'cancelled'
      ? getContractSettlementLinks(detail.track1Milestones.map((m) => m.id))
      : Promise.resolve([]),
  ]);

  const conversationId = conversationMap[detail.event.id] ?? null;

  const initialTab =
    sp.tab === 'overview'
      ? 'overview'
      : sp.tab === 'checklist'
        ? 'checklist'
        : sp.tab === 'bookings'
          ? 'bookings'
          : 'sourcing';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/company/events"
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'sm' }),
            'min-h-11 gap-1.5 px-3 text-xs font-semibold sm:text-sm'
          )}
        >
          <ArrowLeftIcon className="size-4" />
          <span>{t('backToEvents')}</span>
        </Link>
        {conversationId && <OpenChatButton conversationId={conversationId} />}
      </div>

      <CompanyEventWorkspaceTabs
        detail={detail}
        execution={execution}
        initialTab={initialTab}
        availableGateways={availableGateways}
        payoutMode={payoutMode}
        conversationId={conversationId}
        currentUserId={session.userId}
        settlementLinks={settlementLinks}
      />
    </div>
  );
}
