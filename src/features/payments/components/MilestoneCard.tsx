'use client';

import {
  CheckCircle2Icon,
  ClockIcon,
  CreditCardIcon,
  LockIcon,
  RotateCcwIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { MilestoneStepperItem } from '@/components/shared/EscrowMilestoneStepper';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatDhakaDate } from '@/lib/utils/date';
import type { MilestoneStatus } from '@/lib/supabase/database.types';
import type { MilestonePayEligibility } from '@/lib/payments/helpers';
import { cn } from '@/lib/utils';

export interface MilestoneCardData extends MilestoneStepperItem {
  id: string;
  track: 'host_to_company' | 'company_to_vendor';
  fundedAt?: string | null;
}

interface MilestoneCardProps {
  milestone: MilestoneCardData;
  perspective: 'host' | 'company' | 'vendor';
  showCommission: boolean;
  isPayer: boolean;
  eligibility: MilestonePayEligibility;
  onPayClick?: (milestone: MilestoneCardData) => void;
}

function getStatusVariant(
  status: MilestoneStatus
): 'default' | 'secondary' | 'outline' | 'success' | 'warning' | 'destructive' {
  switch (status) {
    case 'released':
    case 'approved_for_release':
      return 'success';
    case 'funded':
    case 'release_requested':
      return 'default';
    case 'disputed':
      return 'destructive';
    case 'refunded':
    case 'cancelled':
      return 'secondary';
    case 'pending':
    default:
      return 'warning';
  }
}

export function MilestoneCard({
  milestone,
  perspective,
  showCommission,
  isPayer,
  eligibility,
  onPayClick,
}: MilestoneCardProps) {
  const locale = useLocale();
  const tEscrow = useTranslations('bidding.escrow');
  const tPay = useTranslations('payments.milestones');

  const isCompleted =
    milestone.status === 'released' ||
    milestone.status === 'approved_for_release' ||
    milestone.status === 'funded';

  return (
    <div
      data-testid={`milestone-card-${milestone.sequenceOrder}`}
      data-milestone-id={milestone.id}
      className="flex h-full flex-col justify-between gap-3 rounded-xl border border-border bg-background/80 p-4"
    >
      <div className="space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'flex size-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold',
                isCompleted
                  ? 'bg-emerald-600 text-white'
                  : 'bg-primary/10 text-primary'
              )}
            >
              {isCompleted ? (
                <CheckCircle2Icon className="size-3.5" />
              ) : (
                milestone.sequenceOrder
              )}
            </span>
            <div>
              <p className="text-xs font-bold text-foreground sm:text-sm">
                {tEscrow(`milestoneType.${milestone.milestoneType}`)}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {milestone.title}
              </p>
            </div>
          </div>

          <Badge
            variant={getStatusVariant(milestone.status)}
            data-testid={`milestone-status-${milestone.sequenceOrder}`}
            className="shrink-0 text-[10px]"
          >
            {tEscrow(`milestoneStatus.${milestone.status}`)}
          </Badge>
        </div>

        {!showCommission ? (
          <div className="space-y-1">
            <p className="text-[11px] text-muted-foreground">
              {perspective === 'host'
                ? tEscrow('hostAmountLabel')
                : tEscrow('companyGrossLabel')}
            </p>
            <CurrencyDisplay
              amount={milestone.grossAmount}
              showDecimals={true}
              className="text-lg font-extrabold text-foreground"
            />
          </div>
        ) : (
          <div className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2 text-muted-foreground">
              <span>{tEscrow('companyGrossLabel')}</span>
              <CurrencyDisplay
                amount={milestone.grossAmount}
                showDecimals={true}
                className="font-semibold text-foreground"
              />
            </div>
            <div className="flex items-center justify-between gap-2 text-muted-foreground">
              <span>
                {tEscrow('companyCommissionLabel', {
                  rate: (milestone.commissionRatePct ?? 0).toFixed(2),
                })}
              </span>
              <span className="font-mono font-medium text-destructive">
                -
                <CurrencyDisplay
                  amount={milestone.commissionAmount ?? 0}
                  showDecimals={true}
                />
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-border pt-1.5">
              <span className="font-semibold text-foreground">
                {tEscrow('companyNetLabel')}
              </span>
              <CurrencyDisplay
                amount={milestone.netPayoutAmount ?? milestone.grossAmount}
                showDecimals={true}
                className="text-sm font-extrabold text-primary"
              />
            </div>
          </div>
        )}

        <div className="space-y-1 text-[11px] text-muted-foreground">
          <div className="flex items-center gap-1.5">
            <ClockIcon className="size-3.5 shrink-0 text-primary" />
            <span>
              {tEscrow('dueDateLabel', {
                date: formatDhakaDate(milestone.dueDate, locale),
              })}
            </span>
          </div>
          {milestone.fundedAt && (
            <p
              data-testid={`milestone-funded-at-${milestone.sequenceOrder}`}
              className="font-medium text-emerald-700"
            >
              {tPay('fundedOn', {
                date: formatDhakaDate(milestone.fundedAt.slice(0, 10), locale),
              })}
            </p>
          )}
        </div>

        {milestone.status === 'refunded' && (
          <p className="flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-50/70 px-2.5 py-1.5 text-[11px] font-medium text-amber-900">
            <RotateCcwIcon className="size-3.5 shrink-0" />
            <span>{tPay('refundPendingBadgeNote')}</span>
          </p>
        )}
      </div>

      {isPayer && milestone.status === 'pending' && (
        <div className="space-y-1.5 border-t border-border pt-3">
          {eligibility.payable ? (
            <Button
              type="button"
              onClick={() => onPayClick?.(milestone)}
              data-testid={`pay-milestone-btn-${milestone.sequenceOrder}`}
              className="min-h-11 w-full gap-1.5 font-semibold"
            >
              <CreditCardIcon className="size-4" />
              <span>
                {milestone.sequenceOrder === 1
                  ? tPay('payAdvanceButton')
                  : tPay('payMilestoneButton')}
              </span>
            </Button>
          ) : (
            <>
              <Button
                type="button"
                disabled
                variant="outline"
                data-testid={`pay-milestone-disabled-${milestone.sequenceOrder}`}
                className="min-h-11 w-full gap-1.5 font-semibold"
              >
                <LockIcon className="size-4" />
                <span>{tPay('payMilestoneButton')}</span>
              </Button>
              <p
                data-testid={`pay-milestone-reason-${milestone.sequenceOrder}`}
                className="text-[11px] text-muted-foreground"
              >
                {eligibility.reason === 'earlier_unpaid'
                  ? tPay('earlierUnpaidReason')
                  : tPay('contractUnfundableReason')}
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
