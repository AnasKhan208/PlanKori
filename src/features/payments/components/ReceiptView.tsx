'use client';

import {
  ArrowLeftIcon,
  FlaskConicalIcon,
  PrinterIcon,
  ShieldCheckIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { RefundStatusBadge } from '@/features/payments/components/RefundStatusBadge';
import { SandboxPayoutBanner } from '@/features/payments/components/SandboxPayoutBanner';
import type { ReceiptData } from '@/features/payments/queries';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDateTime } from '@/lib/utils/date';

interface ReceiptViewProps {
  receipt: ReceiptData;
  backHref: string;
}

export function ReceiptView({ receipt, backHref }: ReceiptViewProps) {
  const locale = useLocale();
  const t = useTranslations('payments.receipt');
  const tStatus = useTranslations('payments.statusLabels');
  const tGw = useTranslations('payments.gateways');

  const isPayout = receipt.purpose === 'payout';
  const isRefund = receipt.purpose === 'refund';
  const isRetentionPayout =
    isPayout && receipt.paymentKind === 'cancellation_fee';
  const isSandboxSimulated = receipt.payoutMode === 'sandbox_simulated';
  const isRefundSandboxSimulated =
    isRefund && receipt.refundMode === 'sandbox_simulated';

  const gatewayLabel =
    receipt.gateway === 'sslcommerz' || receipt.gateway === 'bkash'
      ? tGw(`${receipt.gateway}.name`)
      : t('manualBankLabel');

  const itemSummary =
    receipt.purpose === 'subscription'
      ? locale === 'bn'
        ? receipt.planNameBn || receipt.planCode || t('subscriptionLabel')
        : receipt.planNameEn || receipt.planCode || t('subscriptionLabel')
      : receipt.milestoneTitle
        ? `${receipt.milestoneSequence ? `#${locale === 'bn' ? toBengaliDigits(String(receipt.milestoneSequence)) : receipt.milestoneSequence} · ` : ''}${receipt.milestoneTitle}`
        : t(`purposes.${receipt.purpose}`);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link
          href={backHref}
          data-testid="receipt-back-link"
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'sm' }),
            'min-h-11 gap-1.5 px-3 text-xs font-semibold sm:text-sm'
          )}
        >
          <ArrowLeftIcon className="size-4" />
          <span>{t('backButton')}</span>
        </Link>

        <Button
          type="button"
          onClick={() => window.print()}
          data-testid="print-receipt-btn"
          className="min-h-11 gap-1.5 px-4 text-xs font-semibold sm:text-sm"
        >
          <PrinterIcon className="size-4" />
          <span>{t('printButton')}</span>
        </Button>
      </div>

      {isPayout && isSandboxSimulated && (
        <SandboxPayoutBanner className="print:border-border" />
      )}

      {isRefundSandboxSimulated && (
        <Alert
          data-testid="sandbox-refund-banner"
          className="border-amber-500/40 bg-amber-50/75 text-amber-950 print:border-border"
        >
          <FlaskConicalIcon className="size-4 shrink-0 text-amber-700" />
          <AlertDescription className="text-xs font-medium">
            {t('sandboxRefundBanner')}
          </AlertDescription>
        </Alert>
      )}

      <Card
        data-testid="receipt-card"
        className="border-border bg-card shadow-xs print:border print:shadow-none"
      >
        <CardHeader className="space-y-3 border-b border-border pb-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-primary">
                <ShieldCheckIcon className="size-5" />
                <span className="text-xs font-bold tracking-wider uppercase">
                  PlanKori
                </span>
              </div>
              <CardTitle
                data-testid="receipt-title"
                className="text-xl font-extrabold text-foreground sm:text-2xl"
              >
                {isRefund
                  ? t('refundAdviceTitle')
                  : isRetentionPayout
                    ? t('retentionPayoutAdviceTitle')
                    : isPayout
                      ? t('payoutAdviceTitle')
                      : t('paymentReceiptTitle')}
              </CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                {isRetentionPayout
                  ? t('retentionPayoutDesc')
                  : t(`purposes.${receipt.purpose}`)}
              </CardDescription>
            </div>

            {isRefund ? (
              <RefundStatusBadge status={receipt.status} />
            ) : (
              <Badge
                variant={receipt.status === 'succeeded' ? 'success' : 'secondary'}
                data-testid="receipt-status-badge"
              >
                {tStatus(receipt.status)}
              </Badge>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-5 pt-5">
          <div className="rounded-xl border border-primary/20 bg-primary/5 p-4 text-center">
            <p className="text-xs font-medium text-muted-foreground">
              {isRefund
                ? t('refundAmountLabel')
                : isPayout
                  ? t('netPayoutAmountLabel')
                  : t('amountLabel')}
            </p>
            <p
              data-testid="receipt-amount"
              className="mt-1 text-2xl font-extrabold text-primary sm:text-3xl"
            >
              <CurrencyDisplay amount={receipt.amount} showDecimals={true} />
            </p>
          </div>

          <dl className="grid gap-3 text-xs sm:grid-cols-2 sm:text-sm">
            <div className="rounded-xl border border-border bg-muted/25 p-3">
              <dt className="text-muted-foreground">{t('referenceLabel')}</dt>
              <dd
                data-testid="receipt-reference"
                className="mt-0.5 font-mono font-bold text-foreground"
              >
                {receipt.paymentReference}
              </dd>
            </div>

            <div className="rounded-xl border border-border bg-muted/25 p-3">
              <dt className="text-muted-foreground">{t('dateLabel')}</dt>
              <dd className="mt-0.5 font-mono text-foreground">
                {formatDhakaDateTime(
                  receipt.paidAt ?? receipt.createdAt,
                  locale
                )}
              </dd>
            </div>

            <div className="rounded-xl border border-border bg-muted/25 p-3">
              <dt className="text-muted-foreground">{t('fromLabel')}</dt>
              <dd
                data-testid="receipt-from-label"
                className="mt-0.5 font-semibold text-foreground"
              >
                {receipt.fromLabel}
              </dd>
            </div>

            <div className="rounded-xl border border-border bg-muted/25 p-3">
              <dt className="text-muted-foreground">{t('toLabel')}</dt>
              <dd
                data-testid="receipt-to-label"
                className="mt-0.5 font-semibold text-foreground"
              >
                {receipt.toLabel}
              </dd>
            </div>

            <div className="rounded-xl border border-border bg-muted/25 p-3">
              <dt className="text-muted-foreground">{t('gatewayLabel')}</dt>
              <dd className="mt-0.5 font-semibold text-foreground">
                {gatewayLabel}
              </dd>
            </div>

            <div className="rounded-xl border border-border bg-muted/25 p-3">
              <dt className="text-muted-foreground">{t('trxIdLabel')}</dt>
              <dd
                data-testid="receipt-masked-trx"
                className="mt-0.5 font-mono font-semibold text-foreground"
              >
                {receipt.maskedTrxId ?? '—'}
              </dd>
            </div>

            {isRefund && receipt.originalPaymentReference && (
              <div className="rounded-xl border border-border bg-muted/25 p-3 sm:col-span-2">
                <dt className="text-muted-foreground">
                  {t('originalPaymentRefLabel')}
                </dt>
                <dd
                  data-testid="receipt-original-ref"
                  className="mt-0.5 font-mono font-bold text-foreground"
                >
                  {receipt.originalPaymentReference}
                </dd>
              </div>
            )}

            <div className="rounded-xl border border-border bg-muted/25 p-3 sm:col-span-2">
              <dt className="text-muted-foreground">{t('itemLabel')}</dt>
              <dd className="mt-0.5 font-semibold text-foreground">
                {itemSummary}
              </dd>
              {(receipt.eventTitle || receipt.bookingReference) && (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {receipt.bookingReference
                    ? `${t('bookingRefPrefix')}: ${receipt.bookingReference}`
                    : receipt.eventTitle}
                </p>
              )}
            </div>
          </dl>

          {!isRefund &&
            receipt.showCommission &&
            receipt.grossAmount !== null &&
            receipt.commissionAmount !== null &&
            receipt.netPayoutAmount !== null && (
              <div
                data-testid="receipt-commission-breakdown"
                className="space-y-2 rounded-xl border border-border bg-muted/35 p-4 text-xs sm:text-sm"
              >
                <p className="font-bold text-foreground">
                  {t('commissionBreakdownTitle')}
                </p>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">
                    {t('grossAmountLabel')}
                  </span>
                  <CurrencyDisplay
                    amount={receipt.grossAmount}
                    showDecimals={true}
                    className="font-semibold"
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">
                    {t('commissionRateLabel', {
                      rate: (receipt.commissionRatePct ?? 0).toFixed(2),
                    })}
                  </span>
                  <span className="font-mono font-medium text-destructive">
                    -
                    <CurrencyDisplay
                      amount={receipt.commissionAmount}
                      showDecimals={true}
                    />
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-border pt-2">
                  <span className="font-bold text-foreground">
                    {t('netPayoutAmountLabel')}
                  </span>
                  <CurrencyDisplay
                    amount={receipt.netPayoutAmount}
                    showDecimals={true}
                    className="font-extrabold text-primary"
                  />
                </div>
              </div>
            )}
        </CardContent>

        <CardFooter className="border-t border-border pt-4 text-[11px] text-muted-foreground">
          {t('footerPrivacyNote')}
        </CardFooter>
      </Card>
    </div>
  );
}
