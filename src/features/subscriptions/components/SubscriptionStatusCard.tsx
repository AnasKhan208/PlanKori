'use client';

import { useState } from 'react';
import {
  CalendarClockIcon,
  CreditCardIcon,
  InfoIcon,
  ReceiptTextIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { SubscriptionSummaryData } from '@/features/subscriptions/helpers';
import { CancelSubscriptionDialog } from '@/features/subscriptions/components/CancelSubscriptionDialog';
import { PlanBadge } from '@/features/subscriptions/components/PlanBadge';
import { formatBdt, toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDate } from '@/lib/utils/date';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface SubscriptionStatusCardProps {
  summary: SubscriptionSummaryData;
  showCheckoutAndHistory?: boolean;
}

export function SubscriptionStatusCard({
  summary,
  showCheckoutAndHistory = true,
}: SubscriptionStatusCardProps) {
  const locale = useLocale();
  const t = useTranslations('subscription.settings');
  const tPaywall = useTranslations('subscription.paywall');
  const [cycle, setCycle] = useState<'monthly' | 'annual'>('monthly');

  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const planName =
    locale === 'bn'
      ? summary.effectivePlanNameBn
      : summary.effectivePlanNameEn;

  const paidOption = summary.paidPlanOption;
  const selectedPrice = paidOption
    ? cycle === 'annual'
      ? paidOption.priceAnnualBdt
      : paidOption.priceMonthlyBdt
    : 0;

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

          <p className="flex items-start gap-2 rounded-lg border border-border bg-muted/35 px-3.5 py-2.5 text-xs text-muted-foreground">
            <InfoIcon className="mt-0.5 size-4 shrink-0 text-primary" />
            <span>{t('renewalOpensWithPaymentsNote')}</span>
          </p>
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

      {showCheckoutAndHistory && paidOption && (
        <Card className="border-border bg-card shadow-xs">
          <CardHeader>
            <div className="flex items-center gap-2 text-primary">
              <CreditCardIcon className="size-5 shrink-0" />
              <CardTitle className="text-base font-extrabold text-foreground sm:text-lg">
                {locale === 'bn' ? paidOption.nameBn : paidOption.nameEn}
              </CardTitle>
            </div>
            <CardDescription>{t('checkoutSectionDesc')}</CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            <div className="inline-flex rounded-xl border border-border bg-muted/40 p-1">
              <button
                type="button"
                onClick={() => setCycle('monthly')}
                className={cn(
                  'min-h-11 rounded-lg px-4 text-xs font-semibold sm:text-sm',
                  cycle === 'monthly'
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground'
                )}
              >
                {t('monthlyCycle')}
              </button>
              <button
                type="button"
                onClick={() => setCycle('annual')}
                className={cn(
                  'min-h-11 rounded-lg px-4 text-xs font-semibold sm:text-sm',
                  cycle === 'annual'
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground'
                )}
              >
                {t('annualCycle')}
              </button>
            </div>

            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-mono text-2xl font-extrabold text-primary">
                {formatBdt(selectedPrice, { locale })}
              </span>
              <span className="text-xs text-muted-foreground">
                {cycle === 'annual' ? t('perYear') : t('perMonth')}
              </span>
            </div>

            <p
              data-testid="settings-checkout-coming-soon-note"
              className="rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground"
            >
              {tPaywall('checkoutComingSoonNote')}
            </p>
          </CardContent>

          <CardFooter className="border-t border-border/60 pt-4">
            <Button
              type="button"
              disabled
              data-testid="settings-checkout-coming-soon-btn"
              className="min-h-11 w-full font-semibold sm:w-auto"
            >
              {summary.isPaid ? t('renewButton') : tPaywall('subscribeButton')}
            </Button>
          </CardFooter>
        </Card>
      )}

      {showCheckoutAndHistory && (
        <Card
          data-testid="payment-history-empty-card"
          className="border-border bg-card shadow-xs"
        >
          <CardHeader>
            <div className="flex items-center gap-2 text-primary">
              <ReceiptTextIcon className="size-5 shrink-0" />
              <CardTitle className="text-base font-extrabold text-foreground sm:text-lg">
                {t('paymentHistoryTitle')}
              </CardTitle>
            </div>
          </CardHeader>
          <CardContent>
            <p className="rounded-xl border border-dashed border-border bg-muted/20 p-6 text-center text-xs text-muted-foreground sm:text-sm">
              {t('paymentHistoryEmpty')}
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
