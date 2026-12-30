'use client';

import { BanIcon, FileTextIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { RefundStatusBadge } from '@/features/payments/components/RefundStatusBadge';
import type { ContractSettlementLinkItem } from '@/features/payments/queries';
import { Link } from '@/i18n/navigation';
import type { MilestoneStatus } from '@/lib/supabase/database.types';
import { cn } from '@/lib/utils';
import { formatDhakaDateTime } from '@/lib/utils/date';

interface OutcomeMilestone {
  id: string;
  status: MilestoneStatus;
  grossAmount: number;
  refundedAmount?: number;
  retainedAmount?: number;
  retainedCommissionAmount?: number;
  retainedNetPayoutAmount?: number;
}

interface CancellationOutcomeCardProps {
  entityType: 'event' | 'booking';
  cancelledByLabel: string;
  cancelledAt: string | null;
  cancellationReason: string | null;
  milestones: readonly OutcomeMilestone[];
  settlementLinks: readonly ContractSettlementLinkItem[];
  showCommission: boolean;
}

export function CancellationOutcomeCard({
  entityType,
  cancelledByLabel,
  cancelledAt,
  cancellationReason,
  milestones,
  settlementLinks,
  showCommission,
}: CancellationOutcomeCardProps) {
  const locale = useLocale();
  const t = useTranslations('cancellation.outcome');

  let refundedTotal = 0;
  let retainedTotal = 0;
  let retainedCommissionTotal = 0;
  let retainedNetTotal = 0;
  let releasedTotal = 0;

  for (const m of milestones) {
    if (m.status === 'refunded') {
      refundedTotal += Number(m.refundedAmount ?? 0);
      retainedTotal += Number(m.retainedAmount ?? 0);
      retainedCommissionTotal += Number(m.retainedCommissionAmount ?? 0);
      retainedNetTotal += Number(m.retainedNetPayoutAmount ?? 0);
    } else if (m.status === 'released') {
      releasedTotal += Number(m.grossAmount);
    }
  }

  return (
    <Card
      data-testid="cancellation-outcome-card"
      className="border-destructive/35 bg-destructive/5 shadow-xs"
    >
      <CardHeader className="space-y-1 pb-3">
        <CardTitle className="flex items-center gap-2 text-base font-bold text-destructive sm:text-lg">
          <BanIcon className="size-5 shrink-0" />
          <span>{t('title')}</span>
        </CardTitle>
        <CardDescription className="text-xs text-foreground/80 sm:text-sm">
          {cancelledAt
            ? t('cancelledMetaWithDate', {
                by: cancelledByLabel,
                date: formatDhakaDateTime(cancelledAt, locale),
              })
            : t('cancelledMeta', { by: cancelledByLabel })}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {cancellationReason && (
          <div
            data-testid={
              entityType === 'booking'
                ? 'booking-cancelled-reason'
                : 'event-cancelled-reason'
            }
            className="rounded-xl border border-destructive/25 bg-background/80 p-3 text-xs sm:text-sm"
          >
            <p className="font-bold text-foreground">{t('reasonLabel')}</p>
            <p className="mt-1 whitespace-pre-line text-foreground/90">
              {cancellationReason}
            </p>
          </div>
        )}

        {(refundedTotal > 0 || retainedTotal > 0 || releasedTotal > 0) && (
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-border bg-background/90 p-3">
              <p className="text-[11px] font-medium text-muted-foreground">
                {t('refundedTotalLabel')}
              </p>
              <CurrencyDisplay
                amount={refundedTotal}
                showDecimals={true}
                className="mt-1 block text-base font-extrabold text-foreground"
              />
            </div>

            <div className="rounded-xl border border-border bg-background/90 p-3">
              <p className="text-[11px] font-medium text-muted-foreground">
                {showCommission
                  ? t('retainedNetLabel')
                  : t('retainedTotalLabel')}
              </p>
              <CurrencyDisplay
                amount={showCommission ? retainedNetTotal : retainedTotal}
                showDecimals={true}
                className="mt-1 block text-base font-extrabold text-foreground"
              />
              {showCommission && retainedCommissionTotal > 0 && (
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {t('commissionHint', {
                    amount: retainedCommissionTotal.toFixed(2),
                  })}
                </p>
              )}
            </div>

            <div className="rounded-xl border border-border bg-background/90 p-3">
              <p className="text-[11px] font-medium text-muted-foreground">
                {t('releasedUntouchedLabel')}
              </p>
              <CurrencyDisplay
                amount={releasedTotal}
                showDecimals={true}
                className="mt-1 block text-base font-extrabold text-foreground"
              />
            </div>
          </div>
        )}

        {settlementLinks.length > 0 && (
          <div className="space-y-2 border-t border-destructive/20 pt-3">
            <p className="text-xs font-bold text-foreground">
              {t('settlementsTitle')}
            </p>
            <div className="space-y-2">
              {settlementLinks.map((link) => (
                <div
                  key={link.id}
                  data-testid={`outcome-settlement-${link.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background/90 px-3 py-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-foreground">
                      {link.paymentReference}
                    </span>
                    {link.purpose === 'refund' && (
                      <RefundStatusBadge status={link.status} />
                    )}
                    <span className="text-muted-foreground">
                      {link.purpose === 'refund'
                        ? t('refundItemLabel')
                        : link.paymentKind === 'cancellation_fee'
                          ? t('retentionPayoutLabel')
                          : t('payoutLabel')}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <CurrencyDisplay
                      amount={link.amount}
                      showDecimals={true}
                      className="font-bold text-foreground"
                    />
                    <Link
                      href={`/payments/receipt/${link.id}`}
                      className={cn(
                        buttonVariants({ variant: 'outline', size: 'sm' }),
                        'min-h-11 gap-1.5 px-3 text-xs font-semibold'
                      )}
                    >
                      <FileTextIcon className="size-3.5" />
                      <span>
                        {link.purpose === 'refund'
                          ? t('viewRefundAdvice')
                          : t('viewPayoutAdvice')}
                      </span>
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
