import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ArrowLeftIcon } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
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
  const [t, detail] = await Promise.all([
    getTranslations('rfq.eventWorkspace'),
    getCompanyAwardedEventDetail(session.userId, id),
  ]);

  if (!detail) {
    notFound();
  }

  const initialTab = sp.tab === 'overview' ? 'overview' : 'sourcing';

  return (
    <div className="space-y-6">
      <div>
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
      </div>

      <CompanyEventWorkspaceTabs detail={detail} initialTab={initialTab} />
    </div>
  );
}
