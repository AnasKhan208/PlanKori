import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  ArrowLeftIcon,
  AwardIcon,
  ClockIcon,
  GavelIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { BidComparisonTable } from '@/features/bidding/components/BidComparisonTable';
import { getHostEventBidsForComparison } from '@/features/bidding/queries';
import { getHostEventConversationMap } from '@/features/chat/queries';
import { EventStatusBadge } from '@/features/events/components/EventStatusBadge';
import { Link } from '@/i18n/navigation';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDateTime } from '@/lib/utils/date';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface HostEventBidsPageProps {
  params: Promise<{
    id: string;
  }>;
}

export async function generateMetadata({
  params,
}: HostEventBidsPageProps): Promise<Metadata> {
  const { id } = await params;
  const session = await requireRoleProfile('host');
  const [t, data] = await Promise.all([
    getTranslations('bidding.comparison'),
    getHostEventBidsForComparison(session.userId, id),
  ]);
  if (!data) {
    return { title: t('metaTitle') };
  }
  return { title: `${t('title')} · ${data.event.title} | PlanKori` };
}

export default async function HostEventBidsPage({
  params,
}: HostEventBidsPageProps) {
  const { id } = await params;
  const session = await requireRoleProfile('host');

  const [locale, t, data, conversationIdByCompanyId] = await Promise.all([
    getLocale(),
    getTranslations('bidding.comparison'),
    getHostEventBidsForComparison(session.userId, id),
    getHostEventConversationMap(id),
  ]);

  if (!data) {
    notFound();
  }

  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const isAwardedOrLater =
    data.event.status === 'awarded' ||
    data.event.status === 'in_progress' ||
    data.event.status === 'completed' ||
    data.event.status === 'disputed';

  return (
    <div className="space-y-6">
      <div>
        <Link
          href={`/host/events/${data.event.id}`}
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'sm' }),
            'min-h-11 gap-1.5 px-3 text-xs font-semibold sm:text-sm'
          )}
        >
          <ArrowLeftIcon className="size-4" />
          <span>{t('backToEvent')}</span>
        </Link>
      </div>

      {/* Header */}
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-5 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold tracking-wide text-primary uppercase">
            {data.event.category
              ? locale === 'bn'
                ? data.event.category.nameBn
                : data.event.category.nameEn
              : ''}
          </span>
          <EventStatusBadge
            status={data.event.status}
            biddingDeadline={data.event.biddingDeadline}
          />
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="text-xl font-extrabold tracking-tight text-foreground sm:text-2xl">
            {t('title')} · {data.event.title}
          </h1>

          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="gap-1.5 font-mono text-xs">
              <GavelIcon className="size-3.5 text-primary" />
              <span>
                {t('bidsCountLabel', { count: fmtNum(data.totalBidsCount) })}
              </span>
            </Badge>

            <Badge
              variant={data.event.isWithinAwardWindow ? 'secondary' : 'destructive'}
              className="gap-1.5 text-xs"
            >
              <ClockIcon className="size-3.5" />
              <span>
                {data.event.isWithinAwardWindow
                  ? t('awardByLabel', {
                      datetime: formatDhakaDateTime(
                        data.event.awardByIso,
                        locale
                      ),
                    })
                  : t('awardWindowExpiredBadge')}
              </span>
            </Badge>
          </div>
        </div>
      </div>

      {isAwardedOrLater && (
        <Alert data-testid="event-already-awarded-banner">
          <AwardIcon className="size-4 text-emerald-600" />
          <AlertTitle>{t('alreadyAwardedTitle')}</AlertTitle>
          <AlertDescription className="space-y-2">
            <p>{t('alreadyAwardedBody')}</p>
            <Link
              href={`/host/events/${data.event.id}`}
              className={cn(
                buttonVariants({ variant: 'outline', size: 'sm' }),
                'min-h-11 px-4 text-xs font-semibold'
              )}
            >
              {t('goToEventOverview')}
            </Link>
          </AlertDescription>
        </Alert>
      )}

      <BidComparisonTable
        event={data.event}
        hostHasPhone={data.hostHasPhone}
        initialActiveBids={data.activeBids}
        initialOtherBids={data.otherBids}
        conversationIdByCompanyId={conversationIdByCompanyId}
      />
    </div>
  );
}
