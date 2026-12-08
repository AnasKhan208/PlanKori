import { ArrowRightIcon, ShieldCheckIcon } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { requireAuthenticatedProfile } from '@/features/auth/queries';
import { getAvailableGateways } from '@/features/payments/actions';
import { getUserSubscriptionPayments } from '@/features/payments/queries';
import { FairUseMeter } from '@/features/subscriptions/components/FairUseMeter';
import { FreeEventsMeter } from '@/features/subscriptions/components/FreeEventsMeter';
import { SubscriptionStatusCard } from '@/features/subscriptions/components/SubscriptionStatusCard';
import { getActiveSubscriptionWithUsage } from '@/features/subscriptions/queries';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

export default async function SubscriptionSettingsPage() {
  const session = await requireAuthenticatedProfile();
  const t = await getTranslations('subscription.settings');

  if (session.role === 'admin') {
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

        <Card className="border-border bg-card shadow-xs">
          <CardHeader>
            <div className="flex items-center gap-2 text-primary">
              <ShieldCheckIcon className="size-5" />
              <CardTitle className="text-lg font-bold">
                {t('adminNoteTitle')}
              </CardTitle>
            </div>
            <CardDescription>{t('adminNoteBody')}</CardDescription>
          </CardHeader>
          <CardContent>
            <Link
              href="/admin/subscriptions"
              className={cn(
                buttonVariants({ variant: 'default' }),
                'min-h-11 gap-1.5'
              )}
            >
              <span>{t('goToAdminSubscriptions')}</span>
              <ArrowRightIcon className="size-4" />
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  const [summary, availableGateways, paymentHistory] = await Promise.all([
    getActiveSubscriptionWithUsage(),
    getAvailableGateways(),
    getUserSubscriptionPayments(session.userId),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
            {t('pageTitle')}
          </h1>
          <p className="text-sm text-muted-foreground sm:text-base">
            {t('pageSubtitle')}
          </p>
        </div>
        <Link
          href="/pricing"
          className={cn(
            buttonVariants({ variant: 'outline' }),
            'min-h-11 gap-1.5 text-sm font-semibold'
          )}
        >
          <span>{t('viewPricingLink')}</span>
          <ArrowRightIcon className="size-4" />
        </Link>
      </div>

      {summary ? (
        <>
          <SubscriptionStatusCard
            summary={summary}
            availableGateways={availableGateways}
            paymentHistory={paymentHistory}
          />

          <div className="space-y-3">
            <h2 className="text-base font-bold text-foreground sm:text-lg">
              {t('usageHeading')}
            </h2>

            {summary.role === 'host' && (
              <FreeEventsMeter
                publishedCount={summary.usage.lifetimeEventsPublished}
                maxEventsLifetime={summary.limits.maxEventsLifetime}
                planNameEn={summary.effectivePlanNameEn}
                planNameBn={summary.effectivePlanNameBn}
                isPaid={summary.isPaid}
                currentPeriodEnd={summary.currentPeriodEnd}
                showSettingsLink={false}
              />
            )}

            {summary.role === 'company' && (
              <div className="grid gap-4 md:grid-cols-2">
                <FairUseMeter
                  kind="bids"
                  planNameEn={summary.effectivePlanNameEn}
                  planNameBn={summary.effectivePlanNameBn}
                  isPaid={summary.isPaid}
                  canTransact={summary.canTransact}
                  currentPeriodEnd={summary.currentPeriodEnd}
                  used={summary.usage.bidsSubmittedCount}
                  limit={summary.limits.maxBidsPerMonth}
                  showSettingsLink={false}
                />
                <FairUseMeter
                  kind="rfqs"
                  planNameEn={summary.effectivePlanNameEn}
                  planNameBn={summary.effectivePlanNameBn}
                  isPaid={summary.isPaid}
                  canTransact={summary.canTransact}
                  currentPeriodEnd={summary.currentPeriodEnd}
                  used={summary.usage.rfqsSentCount}
                  limit={summary.limits.maxRfqsPerMonth}
                  showSettingsLink={false}
                />
              </div>
            )}

            {summary.role === 'vendor' && (
              <div className="grid gap-4 md:grid-cols-2">
                <FairUseMeter
                  kind="services"
                  planNameEn={summary.effectivePlanNameEn}
                  planNameBn={summary.effectivePlanNameBn}
                  isPaid={summary.isPaid}
                  canTransact={summary.canTransact}
                  currentPeriodEnd={summary.currentPeriodEnd}
                  used={summary.usage.activeServicesCount}
                  limit={summary.limits.maxActiveServices}
                  showSettingsLink={false}
                />
                <FairUseMeter
                  kind="quotations"
                  planNameEn={summary.effectivePlanNameEn}
                  planNameBn={summary.effectivePlanNameBn}
                  isPaid={summary.isPaid}
                  canTransact={summary.canTransact}
                  currentPeriodEnd={summary.currentPeriodEnd}
                  used={summary.usage.quotationsSubmittedCount}
                  limit={summary.limits.maxQuotationsPerMonth}
                  showSettingsLink={false}
                />
              </div>
            )}
          </div>
        </>
      ) : (
        <Card className="border-border bg-card shadow-xs">
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            {t('unavailable')}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
