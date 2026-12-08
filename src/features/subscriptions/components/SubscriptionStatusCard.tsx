'use client';

import { CalendarClockIcon, InfoIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { SubscriptionCheckoutPanel } from '@/features/payments/components/SubscriptionCheckoutPanel';
import type { SubscriptionPaymentHistoryItem } from '@/features/payments/queries';
import type { SubscriptionSummaryData } from '@/features/subscriptions/helpers';
import { CancelSubscriptionDialog } from '@/features/subscriptions/components/CancelSubscriptionDialog';
import { PlanBadge } from '@/features/subscriptions/components/PlanBadge';
import type { AvailableGateways } from '@/lib/payments/helpers';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDate } from '@/lib/utils/date';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

interface SubscriptionStatusCardProps {
  summary: SubscriptionSummaryData;
  showCheckoutAndHistory?: boolean;
  availableGateways?: AvailableGateways;
  paymentHistory?: SubscriptionPaymentHistoryItem[];
}

export function SubscriptionStatusCard({
  summary,
  showCheckoutAndHistory = true,
  availableGateways = { sslcommerz: false, bkash: false },
  paymentHistory = [],
}: SubscriptionStatusCardProps) {
  const locale = useLocale();
  const t = useTranslations('subscription.settings');

  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const planName =
    locale === 'bn'
      ? summary.effectivePlanNameBn
      : summary.effectivePlanNameEn;

  return (
    <div className="space-y-6">
      <Card
        data-testid="subscription-status-card"
        className="border-border bg-card shadow-xs"
      >
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1.5">
            <CardDescription className="text-xs font-semibold uppercase tracking-wide">
              {t('currentPlanLabel')}
            </CardDescription>
            <CardTitle className="text-xl font-extrabold text-foreground sm:text-2xl">
              {planName}
            </CardTitle>
          </div>
          <PlanBadge
            planNameEn={summary.effectivePlanNameEn}
            planNameBn={summary.effectivePlanNameBn}
            isPaid={summary.isPaid}
            isInGrace={summary.isInGrace}
            status={summary.subscriptionStatus}
            cancelAtPeriodEnd={summary.cancelAtPeriodEnd}
          />
        </CardHeader>

        <CardContent className="space-y-4">
          {summary.isInGrace && (
            <Alert variant="destructive" data-testid="subscription-grace-alert">
              <CalendarClockIcon className="size-4" />
              <AlertTitle>{t('graceAlertTitle')}</AlertTitle>
              <AlertDescription>
                {t('graceAlertBody', {
                  days: fmtNum(summary.graceDaysRemaining),
                })}
              </AlertDescription>
            </Alert>
          )}

          {summary.isPaid && !summary.isInGrace && summary.cancelAtPeriodEnd && (
            <Alert variant="warning" data-testid="subscription-cancelling-alert">
              <InfoIcon className="size-4" />
              <AlertTitle>{t('cancellingAlertTitle')}</AlertTitle>
              <AlertDescription>
                {t('cancellingAlertBody', {
                  date: summary.currentPeriodEnd
                    ? formatDhakaDate(summary.currentPeriodEnd, locale)
                    : '',
                })}
              </AlertDescription>
            </Alert>
          )}

          <dl className="grid gap-3 rounded-xl border border-border bg-muted/25 p-4 text-xs sm:grid-cols-3 sm:text-sm">
            <div>
              <dt className="text-muted-foreground">{t('statusFieldLabel')}</dt>
              <dd className="mt-0.5 font-bold text-foreground">
                {summary.isInGrace
                  ? t('statusValues.grace', {
                      days: fmtNum(summary.graceDaysRemaining),
                    })
                  : summary.isPaid && summary.subscriptionStatus === 'trialing'
                    ? t('statusValues.trialUntil', {
                        date: summary.currentPeriodEnd
                          ? formatDhakaDate(summary.currentPeriodEnd, locale)
                          : '—',
                      })
                    : summary.isPaid
                      ? t('statusValues.active')
                      : t('statusValues.free')}
              </dd>
            </div>

            <div>
              <dt className="text-muted-foreground">{t('periodStartLabel')}</dt>
              <dd className="mt-0.5 font-mono font-semibold text-foreground">
                {summary.isPaid && summary.currentPeriodStart
                  ? formatDhakaDate(summary.currentPeriodStart, locale)
                  : '—'}
              </dd>
            </div>

            <div>
              <dt className="text-muted-foreground">{t('periodEndLabel')}</dt>
              <dd className="mt-0.5 font-mono font-semibold text-foreground">
                {summary.isPaid && summary.currentPeriodEnd
                  ? formatDhakaDate(summary.currentPeriodEnd, locale)
                  : '—'}
              </dd>
            </div>
          </dl>

          {(summary.role === 'company' || summary.role === 'vendor') && (
            <p className="text-xs text-muted-foreground sm:text-sm">
              {t('liveCommissionLine', {
                pct: fmtNum(summary.commissionRatePct.toFixed(2)),
              })}
            </p>
          )}
        </CardContent>

        {summary.isPaid && !summary.isInGrace && (
          <CardFooter className="border-t border-border/60 pt-4">
            <CancelSubscriptionDialog
              planNameEn={summary.effectivePlanNameEn}
              planNameBn={summary.effectivePlanNameBn}
              currentPeriodEnd={summary.currentPeriodEnd}
              cancelAtPeriodEnd={summary.cancelAtPeriodEnd}
              isPaid={summary.isPaid}
              isInGrace={summary.isInGrace}
            />
          </CardFooter>
        )}
      </Card>

      {showCheckoutAndHistory && (
        <SubscriptionCheckoutPanel
          summary={summary}
          availableGateways={availableGateways}
          paymentHistory={paymentHistory}
        />
      )}
    </div>
  );
}
