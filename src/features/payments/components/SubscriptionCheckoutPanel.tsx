'use client';

import { useState } from 'react';
import {
  AlertCircleIcon,
  CreditCardIcon,
  ReceiptTextIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { initiateSubscriptionCheckout } from '@/features/payments/actions';
import { GatewayButton } from '@/features/payments/components/GatewayButton';
import type { SubscriptionPaymentHistoryItem } from '@/features/payments/queries';
import {
  PAID_PLAN_CODE_BY_ROLE,
  type PaidPlanCode,
  type SubscriptionSummaryData,
} from '@/features/subscriptions/helpers';
import {
  getSubscriptionCheckoutPrice,
  type AvailableGateways,
  type CheckoutGateway,
} from '@/lib/payments/helpers';
import type { PaymentStatus } from '@/lib/supabase/database.types';
import { formatBdt } from '@/lib/utils/currency';
import { formatDhakaDate } from '@/lib/utils/date';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface SubscriptionCheckoutPanelProps {
  summary: SubscriptionSummaryData;
  availableGateways: AvailableGateways;
  paymentHistory: SubscriptionPaymentHistoryItem[];
}

function getPaymentBadgeVariant(
  status: PaymentStatus
): 'default' | 'secondary' | 'outline' | 'success' | 'warning' | 'destructive' {
  switch (status) {
    case 'succeeded':
      return 'success';
    case 'initiated':
    case 'processing':
      return 'warning';
    case 'failed':
      return 'destructive';
    case 'cancelled':
    case 'refunded':
    default:
      return 'secondary';
  }
}

export function SubscriptionCheckoutPanel({
  summary,
  availableGateways,
  paymentHistory,
}: SubscriptionCheckoutPanelProps) {
  const locale = useLocale();
  const t = useTranslations('subscription.settings');
  const tPay = useTranslations('payments.subscription');
  const tPayStatus = useTranslations('payments.statusLabels');
  const [cycle, setCycle] = useState<'monthly' | 'annual'>('monthly');
  const [loadingGateway, setLoadingGateway] = useState<CheckoutGateway | null>(
    null
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const paidOption = summary.paidPlanOption;
  const enabledList: CheckoutGateway[] = [];
  if (availableGateways.sslcommerz) enabledList.push('sslcommerz');
  if (availableGateways.bkash) enabledList.push('bkash');

  if (summary.role === 'admin') {
    return null;
  }

  const paidPlanCode: PaidPlanCode = PAID_PLAN_CODE_BY_ROLE[summary.role];
  const selectedPrice = paidOption
    ? getSubscriptionCheckoutPrice(paidOption, cycle)
    : 0;

  async function handleCheckout(gateway: CheckoutGateway) {
    if (loadingGateway) return;
    setErrorMsg(null);
    setLoadingGateway(gateway);
    try {
      const res = await initiateSubscriptionCheckout({
        planCode: paidPlanCode,
        billingCycle: cycle,
        gateway,
      });
      if (!res.success) {
        setErrorMsg(res.error.message);
        setLoadingGateway(null);
        return;
      }
      window.location.assign(res.data.checkoutUrl);
    } catch {
      setErrorMsg(tPay('unexpectedError'));
      setLoadingGateway(null);
    }
  }

  return (
    <div className="space-y-6">
      {paidOption && (
        <Card
          data-testid="subscription-checkout-card"
          className="border-border bg-card shadow-xs"
        >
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
                data-testid="sub-cycle-monthly"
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
                data-testid="sub-cycle-annual"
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
              <span
                data-testid="sub-checkout-price"
                className="font-mono text-2xl font-extrabold text-primary"
              >
                {formatBdt(selectedPrice, { locale })}
              </span>
              <span className="text-xs text-muted-foreground">
                {cycle === 'annual' ? t('perYear') : t('perMonth')}
              </span>
            </div>

            {errorMsg && (
              <Alert variant="destructive" data-testid="sub-checkout-error">
                <AlertCircleIcon className="size-4" />
                <AlertDescription className="text-xs">
                  {errorMsg}
                </AlertDescription>
              </Alert>
            )}

            {enabledList.length === 0 ? (
              <Alert>
                <AlertDescription className="text-xs">
                  {tPay('noGatewaysAvailable')}
                </AlertDescription>
              </Alert>
            ) : (
              <div className="grid gap-2.5 sm:grid-cols-2">
                {enabledList.map((gw) => (
                  <GatewayButton
                    key={gw}
                    gateway={gw}
                    loading={loadingGateway === gw}
                    disabled={loadingGateway !== null}
                    onClick={() => void handleCheckout(gw)}
                    data-testid={`sub-checkout-gateway-${gw}`}
                  />
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Card
        data-testid="subscription-payment-history-card"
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
          {paymentHistory.length === 0 ? (
            <p
              data-testid="payment-history-empty"
              className="rounded-xl border border-dashed border-border bg-muted/20 p-6 text-center text-xs text-muted-foreground sm:text-sm"
            >
              {t('paymentHistoryEmpty')}
            </p>
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th className="py-2.5 pr-3 font-semibold">
                        {tPay('historyColumns.date')}
                      </th>
                      <th className="py-2.5 pr-3 font-semibold">
                        {tPay('historyColumns.plan')}
                      </th>
                      <th className="py-2.5 pr-3 font-semibold">
                        {tPay('historyColumns.amount')}
                      </th>
                      <th className="py-2.5 pr-3 font-semibold">
                        {tPay('historyColumns.status')}
                      </th>
                      <th className="py-2.5 font-semibold">
                        {tPay('historyColumns.reference')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {paymentHistory.map((item) => {
                      const planLabel =
                        locale === 'bn'
                          ? item.planNameBn || item.planCode || '—'
                          : item.planNameEn || item.planCode || '—';
                      return (
                        <tr
                          key={item.id}
                          data-testid={`sub-history-row-${item.paymentReference}`}
                        >
                          <td className="py-2.5 pr-3 font-mono text-xs text-muted-foreground">
                            {formatDhakaDate(
                              (item.paidAt ?? item.createdAt).slice(0, 10),
                              locale
                            )}
                          </td>
                          <td className="py-2.5 pr-3 font-medium text-foreground">
                            {planLabel}
                            {item.billingCycle
                              ? ` (${
                                  item.billingCycle === 'annual'
                                    ? t('annualCycle')
                                    : t('monthlyCycle')
                                })`
                              : ''}
                          </td>
                          <td className="py-2.5 pr-3 font-mono font-bold text-foreground">
                            {formatBdt(item.amount, { locale })}
                          </td>
                          <td className="py-2.5 pr-3">
                            <Badge variant={getPaymentBadgeVariant(item.status)}>
                              {tPayStatus(item.status)}
                            </Badge>
                          </td>
                          <td className="py-2.5 font-mono text-xs text-muted-foreground">
                            {item.paymentReference}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile stacked cards (< 768px) */}
              <div className="space-y-3 md:hidden">
                {paymentHistory.map((item) => {
                  const planLabel =
                    locale === 'bn'
                      ? item.planNameBn || item.planCode || '—'
                      : item.planNameEn || item.planCode || '—';
                  return (
                    <div
                      key={item.id}
                      data-testid={`sub-history-card-${item.paymentReference}`}
                      className="space-y-2 rounded-xl border border-border bg-muted/20 p-3.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-foreground">
                          {planLabel}
                        </span>
                        <Badge variant={getPaymentBadgeVariant(item.status)}>
                          {tPayStatus(item.status)}
                        </Badge>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-primary">
                          {formatBdt(item.amount, { locale })}
                        </span>
                        <span className="font-mono text-muted-foreground">
                          {formatDhakaDate(
                            (item.paidAt ?? item.createdAt).slice(0, 10),
                            locale
                          )}
                        </span>
                      </div>
                      <p className="font-mono text-[11px] text-muted-foreground">
                        {item.paymentReference}
                      </p>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
