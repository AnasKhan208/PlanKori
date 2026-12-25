'use client';

import {
  AlertTriangleIcon,
  ArrowLeftIcon,
  CheckCircle2Icon,
  ClockIcon,
  FileTextIcon,
  Loader2Icon,
  RefreshCwIcon,
  XCircleIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { PaymentResultData } from '@/features/payments/queries';
import type { PaymentResultDisplayState } from '@/lib/payments/helpers';
import { Link } from '@/i18n/navigation';
import { formatBdt } from '@/lib/utils/currency';
import { formatDhakaDateTime } from '@/lib/utils/date';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface PaymentStatusPanelProps {
  result: PaymentResultData;
  displayState: PaymentResultDisplayState;
  onManualReconcile?: () => void;
  reconciling?: boolean;
}

export function PaymentStatusPanel({
  result,
  displayState,
  onManualReconcile,
  reconciling = false,
}: PaymentStatusPanelProps) {
  const locale = useLocale();
  const t = useTranslations('payments.result');
  const tGw = useTranslations('payments.gateways');

  const gatewayLabel =
    result.gateway === 'sslcommerz' || result.gateway === 'bkash'
      ? tGw(`${result.gateway}.name`)
      : result.gateway;

  const whatPaid =
    result.purpose === 'subscription'
      ? locale === 'bn'
        ? result.planNameBn || result.planCode || t('subscriptionLabel')
        : result.planNameEn || result.planCode || t('subscriptionLabel')
      : result.milestoneTitle || t('escrowMilestoneLabel');

  const statusMeta = {
    confirming: {
      icon: Loader2Icon,
      iconClass: 'text-primary animate-spin',
      title: t('states.confirmingTitle'),
      desc: t('states.confirmingDesc'),
      border: 'border-primary/30',
    },
    still_confirming: {
      icon: ClockIcon,
      iconClass: 'text-amber-600',
      title: t('states.stillConfirmingTitle'),
      desc: t('states.stillConfirmingDesc'),
      border: 'border-amber-500/40',
    },
    succeeded: {
      icon: CheckCircle2Icon,
      iconClass: 'text-emerald-600',
      title: t('states.succeededTitle'),
      desc: t('states.succeededDesc'),
      border: 'border-emerald-600/40',
    },
    late_conflict_refund: {
      icon: AlertTriangleIcon,
      iconClass: 'text-amber-600',
      title: t('states.lateConflictTitle'),
      desc: t('states.lateConflictDesc'),
      border: 'border-amber-500/45',
    },
    failed: {
      icon: XCircleIcon,
      iconClass: 'text-destructive',
      title: t('states.failedTitle'),
      desc: t('states.failedDesc'),
      border: 'border-destructive/40',
    },
    cancelled: {
      icon: XCircleIcon,
      iconClass: 'text-muted-foreground',
      title: t('states.cancelledTitle'),
      desc: t('states.cancelledDesc'),
      border: 'border-border',
    },
  }[displayState];

  const Icon = statusMeta.icon;

  return (
    <Card
      data-testid="payment-result-card"
      data-payment-state={displayState}
      className={cn('mx-auto max-w-xl bg-card shadow-xs', statusMeta.border)}
    >
      <CardHeader className="space-y-2">
        <div className="flex items-center gap-3">
          <Icon className={cn('size-7 shrink-0', statusMeta.iconClass)} />
          <div>
            <CardTitle
              data-testid="payment-result-title"
              className="text-lg font-extrabold text-foreground sm:text-xl"
            >
              {statusMeta.title}
            </CardTitle>
            <CardDescription className="text-xs sm:text-sm">
              {statusMeta.desc}
            </CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {displayState === 'late_conflict_refund' && (
          <Alert
            variant="warning"
            data-testid="late-conflict-refund-alert"
          >
            <AlertTriangleIcon className="size-4" />
            <AlertTitle>{t('refundRecordedTitle')}</AlertTitle>
            <AlertDescription className="text-xs sm:text-sm">
              {result.lateConflictReason
                ? t('refundRecordedBodyWithReason', {
                    reason: result.lateConflictReason,
                  })
                : t('refundRecordedBody')}
              {result.refundReference ? ` (${result.refundReference})` : ''}
            </AlertDescription>
          </Alert>
        )}

        <dl className="grid gap-3 rounded-xl border border-border bg-muted/25 p-4 text-xs sm:grid-cols-2 sm:text-sm">
          <div>
            <dt className="text-muted-foreground">{t('summary.amountLabel')}</dt>
            <dd
              data-testid="payment-result-amount"
              className="mt-0.5 font-mono text-base font-extrabold text-primary"
            >
              {formatBdt(result.amount, { locale, showDecimals: true })}
            </dd>
          </div>

          <div>
            <dt className="text-muted-foreground">{t('summary.whatPaidLabel')}</dt>
            <dd className="mt-0.5 font-semibold text-foreground">{whatPaid}</dd>
          </div>

          <div>
            <dt className="text-muted-foreground">{t('summary.referenceLabel')}</dt>
            <dd
              data-testid="payment-result-reference"
              className="mt-0.5 font-mono font-semibold text-foreground"
            >
              {result.paymentReference}
            </dd>
          </div>

          <div>
            <dt className="text-muted-foreground">{t('summary.gatewayLabel')}</dt>
            <dd className="mt-0.5 font-semibold text-foreground">
              {gatewayLabel}
            </dd>
          </div>

          <div className="sm:col-span-2">
            <dt className="text-muted-foreground">{t('summary.dateLabel')}</dt>
            <dd className="mt-0.5 font-mono text-xs text-foreground sm:text-sm">
              {formatDhakaDateTime(result.paidAt ?? result.createdAt, locale)}
            </dd>
          </div>
        </dl>
      </CardContent>

      <CardFooter className="flex flex-col gap-2.5 border-t border-border/60 pt-4 sm:flex-row sm:flex-wrap sm:justify-between">
        {(displayState === 'failed' || displayState === 'cancelled') && (
          <Link
            href={result.retryHref}
            data-testid="payment-retry-link"
            className={cn(
              buttonVariants({ variant: 'default' }),
              'min-h-11 w-full gap-1.5 font-semibold sm:w-auto'
            )}
          >
            <RefreshCwIcon className="size-4" />
            <span>{t('retryPayment')}</span>
          </Link>
        )}

        {(displayState === 'confirming' || displayState === 'still_confirming') &&
          onManualReconcile && (
            <Button
              type="button"
              variant="outline"
              disabled={reconciling}
              onClick={onManualReconcile}
              data-testid="payment-reconcile-btn"
              className="min-h-11 w-full gap-1.5 font-semibold sm:w-auto"
            >
              <RefreshCwIcon
                className={cn('size-4', reconciling && 'animate-spin')}
              />
              <span>{t('checkNowButton')}</span>
            </Button>
          )}

        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
          {(displayState === 'succeeded' ||
            displayState === 'late_conflict_refund') && (
            <Link
              href={`/payments/receipt/${result.id}`}
              data-testid="payment-view-receipt-link"
              className={cn(
                buttonVariants({ variant: 'outline' }),
                'min-h-11 w-full gap-1.5 font-semibold sm:w-auto'
              )}
            >
              <FileTextIcon className="size-4" />
              <span>{t('viewReceiptButton')}</span>
            </Link>
          )}

          <Link
            href={result.backHref}
            data-testid="payment-back-link"
            className={cn(
              buttonVariants({
                variant:
                  displayState === 'succeeded' ||
                  displayState === 'late_conflict_refund'
                    ? 'default'
                    : 'outline',
              }),
              'min-h-11 w-full gap-1.5 font-semibold sm:w-auto'
            )}
          >
            <ArrowLeftIcon className="size-4" />
            <span>{t('continueButton')}</span>
          </Link>
        </div>
      </CardFooter>
    </Card>
  );
}
