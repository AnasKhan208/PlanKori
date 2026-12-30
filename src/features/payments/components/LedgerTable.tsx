'use client';

import { FileTextIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { RefundStatusBadge } from '@/features/payments/components/RefundStatusBadge';
import type { PaymentLedgerItem } from '@/features/payments/queries';
import { Link } from '@/i18n/navigation';
import type { PaymentStatus } from '@/lib/supabase/database.types';
import { cn } from '@/lib/utils';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDateTime } from '@/lib/utils/date';

interface LedgerTableProps {
  items: readonly PaymentLedgerItem[];
  showCommissionColumns?: boolean;
  emptyTitle: string;
  emptyBody: string;
  testId?: string;
}

function getPaymentStatusVariant(
  status: PaymentStatus
): 'default' | 'secondary' | 'outline' | 'success' | 'warning' | 'destructive' {
  switch (status) {
    case 'succeeded':
      return 'success';
    case 'processing':
    case 'initiated':
      return 'warning';
    case 'failed':
      return 'destructive';
    case 'refunded':
    case 'cancelled':
    default:
      return 'secondary';
  }
}

export function LedgerTable({
  items,
  showCommissionColumns = false,
  emptyTitle,
  emptyBody,
  testId = 'ledger-table',
}: LedgerTableProps) {
  const locale = useLocale();
  const t = useTranslations('payments.ledger');
  const tStatus = useTranslations('payments.statusLabels');
  const tGw = useTranslations('payments.gateways');

  if (items.length === 0) {
    return (
      <div
        data-testid={`${testId}-empty`}
        className="rounded-2xl border border-dashed border-border bg-muted/20 p-8 text-center"
      >
        <p className="text-sm font-bold text-foreground">{emptyTitle}</p>
        <p className="mt-1 text-xs text-muted-foreground">{emptyBody}</p>
      </div>
    );
  }

  function formatGateway(gw: PaymentLedgerItem['gateway']) {
    if (gw === 'sslcommerz' || gw === 'bkash') {
      return tGw(`${gw}.name`);
    }
    return t('manualBankGateway');
  }

  function formatPurpose(item: PaymentLedgerItem) {
    return t(`purposes.${item.purpose}`);
  }

  function formatContext(item: PaymentLedgerItem) {
    if (item.milestoneTitle) {
      const seqPrefix = item.milestoneSequence
        ? `#${locale === 'bn' ? toBengaliDigits(String(item.milestoneSequence)) : item.milestoneSequence} · `
        : '';
      return `${seqPrefix}${item.milestoneTitle}`;
    }
    return formatPurpose(item);
  }

  return (
    <div data-testid={testId} className="space-y-3">
      {/* Desktop Table (>= 768px) */}
      <div className="hidden overflow-x-auto rounded-2xl border border-border bg-card shadow-xs md:block">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-border bg-muted/40 text-[11px] font-bold tracking-wide text-muted-foreground uppercase">
            <tr>
              <th className="px-4 py-3">{t('colDate')}</th>
              <th className="px-4 py-3">{t('colReference')}</th>
              <th className="px-4 py-3">{t('colItem')}</th>
              <th className="px-4 py-3">{t('colParty')}</th>
              <th className="px-4 py-3">{t('colGateway')}</th>
              <th className="px-4 py-3 text-right">{t('colAmount')}</th>
              {showCommissionColumns && (
                <th className="px-4 py-3 text-right">{t('colCommission')}</th>
              )}
              <th className="px-4 py-3">{t('colStatus')}</th>
              <th className="px-4 py-3 text-right">{t('colAction')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {items.map((item) => (
              <tr
                key={item.id}
                data-testid={`ledger-row-${item.id}`}
                className="hover:bg-muted/20"
              >
                <td className="px-4 py-3 whitespace-nowrap font-mono text-[11px] text-muted-foreground">
                  {formatDhakaDateTime(item.paidAt ?? item.createdAt, locale)}
                </td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <p className="font-mono font-bold text-foreground">
                    {item.paymentReference}
                  </p>
                  {item.maskedTrxId && (
                    <p className="font-mono text-[11px] text-muted-foreground">
                      {item.maskedTrxId}
                    </p>
                  )}
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="font-semibold text-foreground">
                      {formatContext(item)}
                    </p>
                    {item.paymentKind === 'cancellation_fee' && (
                      <Badge variant="outline" className="text-[10px]">
                        {t('cancellationFeeLabel')}
                      </Badge>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {item.bookingReference
                      ? `${item.bookingReference}`
                      : item.eventTitle ?? formatPurpose(item)}
                  </p>
                  {item.purpose !== 'refund' && item.refundedTotal > 0 && (
                    <p className="text-[11px] font-medium text-amber-800">
                      {t('refundedTotalHint', {
                        amount: item.refundedTotal.toFixed(2),
                      })}
                    </p>
                  )}
                </td>
                <td className="px-4 py-3 font-medium text-foreground">
                  {item.counterpartLabel}
                </td>
                <td className="px-4 py-3 text-muted-foreground">
                  {formatGateway(item.gateway)}
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap">
                  <CurrencyDisplay
                    amount={item.amount}
                    showDecimals={true}
                    className={cn(
                      'font-bold',
                      item.direction === 'out'
                        ? 'text-emerald-700'
                        : 'text-foreground'
                    )}
                  />
                </td>
                {showCommissionColumns && (
                  <td className="px-4 py-3 text-right whitespace-nowrap text-muted-foreground">
                    {item.commissionAmount !== null ? (
                      <CurrencyDisplay
                        amount={item.commissionAmount}
                        showDecimals={true}
                      />
                    ) : (
                      '—'
                    )}
                  </td>
                )}
                <td className="px-4 py-3 whitespace-nowrap">
                  {item.purpose === 'refund' ? (
                    <RefundStatusBadge status={item.status} />
                  ) : (
                    <Badge variant={getPaymentStatusVariant(item.status)}>
                      {tStatus(item.status)}
                    </Badge>
                  )}
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap">
                  <Link
                    href={`/payments/receipt/${item.id}`}
                    data-testid={`receipt-link-${item.id}`}
                    className={cn(
                      buttonVariants({ variant: 'outline', size: 'sm' }),
                      'min-h-11 gap-1.5 px-3 text-xs font-semibold'
                    )}
                  >
                    <FileTextIcon className="size-3.5" />
                    <span>
                      {item.purpose === 'refund'
                        ? t('viewRefundAdvice')
                        : item.purpose === 'payout'
                          ? t('viewPayoutAdvice')
                          : t('viewReceipt')}
                    </span>
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile Stacked Cards (< 768px) */}
      <div className="space-y-3 md:hidden">
        {items.map((item) => (
          <div
            key={item.id}
            data-testid={`ledger-mobile-card-${item.id}`}
            className="space-y-2.5 rounded-2xl border border-border bg-card p-4 shadow-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate font-mono text-xs font-bold text-foreground">
                  {item.paymentReference}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {formatDhakaDateTime(item.paidAt ?? item.createdAt, locale)}
                </p>
              </div>
              {item.purpose === 'refund' ? (
                <RefundStatusBadge status={item.status} />
              ) : (
                <Badge variant={getPaymentStatusVariant(item.status)}>
                  {tStatus(item.status)}
                </Badge>
              )}
            </div>

            <div className="space-y-1 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <p className="font-semibold text-foreground">
                  {formatContext(item)}
                </p>
                {item.paymentKind === 'cancellation_fee' && (
                  <Badge variant="outline" className="text-[10px]">
                    {t('cancellationFeeLabel')}
                  </Badge>
                )}
              </div>
              <p className="text-muted-foreground">
                {item.counterpartLabel} · {formatGateway(item.gateway)}
              </p>
              {item.purpose !== 'refund' && item.refundedTotal > 0 && (
                <p className="text-[11px] font-medium text-amber-800">
                  {t('refundedTotalHint', {
                    amount: item.refundedTotal.toFixed(2),
                  })}
                </p>
              )}
              {item.maskedTrxId && (
                <p className="font-mono text-[11px] text-muted-foreground">
                  {t('trxLabel')}: {item.maskedTrxId}
                </p>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-border pt-2.5">
              <div>
                <CurrencyDisplay
                  amount={item.amount}
                  showDecimals={true}
                  className="text-base font-extrabold text-primary"
                />
                {showCommissionColumns && item.commissionAmount !== null && (
                  <p className="text-[11px] text-muted-foreground">
                    {t('colCommission')}:{' '}
                    <CurrencyDisplay
                      amount={item.commissionAmount}
                      showDecimals={true}
                    />
                  </p>
                )}
              </div>

              <Link
                href={`/payments/receipt/${item.id}`}
                data-testid={`receipt-mobile-link-${item.id}`}
                className={cn(
                  buttonVariants({ variant: 'outline', size: 'sm' }),
                  'min-h-11 gap-1.5 px-3 text-xs font-semibold'
                )}
              >
                <FileTextIcon className="size-3.5" />
                <span>
                  {item.purpose === 'refund'
                    ? t('viewRefundAdvice')
                    : item.purpose === 'payout'
                      ? t('viewPayoutAdvice')
                      : t('viewReceipt')}
                </span>
              </Link>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
