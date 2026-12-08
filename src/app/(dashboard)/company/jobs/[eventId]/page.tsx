import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ArrowLeftIcon } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { JobBriefViewer } from '@/features/bidding/components/JobBriefViewer';
import { JobDetailBidSection } from '@/features/bidding/components/JobDetailBidSection';
import { VerificationRequiredCard } from '@/features/bidding/components/VerificationRequiredCard';
import {
  getCompanyBiddingContext,
  getCompanyJobDetail,
  getCompanyMonthlyQuotaSummary,
  getCompanyPendingInvitationsCount,
} from '@/features/bidding/queries';
import { SubscriptionRequiredCard } from '@/features/subscriptions/components/SubscriptionRequiredCard';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface CompanyJobDetailPageProps {
  params: Promise<{
    eventId: string;
  }>;
  searchParams: Promise<{
    edit?: string;
  }>;
}

export async function generateMetadata({
  params,
}: CompanyJobDetailPageProps): Promise<Metadata> {
  const { eventId } = await params;
  const session = await requireRoleProfile('company');
  const [t, context] = await Promise.all([
    getTranslations('bidding.detail'),
    getCompanyBiddingContext(session.userId),
  ]);
  if (!context || context.verificationStatus !== 'verified') {
    return { title: t('metaTitle') };
  }
  const detail = await getCompanyJobDetail(context.companyId, eventId);
  if (!detail) {
    return { title: t('metaTitle') };
  }
  return { title: `${detail.job.title} | PlanKori` };
}

export default async function CompanyJobDetailPage({
  params,
  searchParams,
}: CompanyJobDetailPageProps) {
  const [{ eventId }, sp] = await Promise.all([params, searchParams]);
  const session = await requireRoleProfile('company');

  const [t, context] = await Promise.all([
    getTranslations('bidding.detail'),
    getCompanyBiddingContext(session.userId),
  ]);

  if (!context || context.verificationStatus !== 'verified') {
    return (
      <div className="space-y-6">
        <div>
          <Link
            href="/company/jobs"
            className={cn(
              buttonVariants({ variant: 'ghost', size: 'sm' }),
              'min-h-11 gap-1.5 px-3 text-xs font-semibold sm:text-sm'
            )}
          >
            <ArrowLeftIcon className="size-4" />
            <span>{t('backToJobs')}</span>
          </Link>
        </div>

        <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          {t('verificationHeading')}
        </h1>

        <VerificationRequiredCard
          status={context?.verificationStatus ?? 'unsubmitted'}
          rejectionReason={context?.rejectionReason}
        />
      </div>
    );
  }

  const [detail, quota] = await Promise.all([
    getCompanyJobDetail(context.companyId, eventId),
    getCompanyMonthlyQuotaSummary(session.userId),
  ]);

  if (!detail) {
    if (!quota.canTransact) {
      const pendingInvitationsCount = await getCompanyPendingInvitationsCount(
        context.companyId
      );
      return (
        <div className="space-y-6">
          <div>
            <Link
              href="/company/jobs"
              className={cn(
                buttonVariants({ variant: 'ghost', size: 'sm' }),
                'min-h-11 gap-1.5 px-3 text-xs font-semibold sm:text-sm'
              )}
            >
              <ArrowLeftIcon className="size-4" />
              <span>{t('backToJobs')}</span>
            </Link>
          </div>

          <SubscriptionRequiredCard
            role="company"
            reason="companyJobBoard"
            pendingInvitationsCount={pendingInvitationsCount}
          />
        </div>
      );
    }
    notFound();
  }

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/company/jobs"
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'sm' }),
            'min-h-11 gap-1.5 px-3 text-xs font-semibold sm:text-sm'
          )}
        >
          <ArrowLeftIcon className="size-4" />
          <span>{t('backToJobs')}</span>
        </Link>
      </div>

      <JobBriefViewer job={detail.job} attachments={detail.attachments} />

      <JobDetailBidSection
        detail={detail}
        quota={quota}
        initialEditing={sp.edit === '1'}
      />
    </div>
  );
}
