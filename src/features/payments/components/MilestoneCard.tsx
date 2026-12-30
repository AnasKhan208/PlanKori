'use client';

import {
  CheckCircle2Icon,
  ClockIcon,
  CreditCardIcon,
  FileTextIcon,
  LockIcon,
  RotateCcwIcon,
  SendIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { MilestoneStepperItem } from '@/components/shared/EscrowMilestoneStepper';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { ReleaseCountdown } from '@/features/payments/components/ReleaseCountdown';
import { Link } from '@/i18n/navigation';
import type {
  MilestonePayEligibility,
  MilestoneReleaseEligibility,
} from '@/lib/payments/helpers';
import type { MilestoneStatus } from '@/lib/supabase/database.types';
import { cn } from '@/lib/utils';
import { formatDhakaDate } from '@/lib/utils/date';

export interface MilestoneCardData extends MilestoneStepperItem {
  id: string;
  track: 'host_to_company' | 'company_to_vendor';
  fundedAt?: string | null;
  fundedPaymentId?: string | null;
  releaseRequestedAt?: string | null;
  releaseNote?: string | null;
  autoApproveAfter?: string | null;
  approvedAt?: string | null;
  autoApproved?: boolean;
  releasedAt?: string | null;
  payoutPaymentId?: string | null;
  refundedAmount?: number;
  retainedAmount?: number;
  retainedCommissionAmount?: number;
  retainedNetPayoutAmount?: number;
  cancelledAt?: string | null;
}

interface MilestoneCardProps {
  milestone: MilestoneCardData;
  perspective: 'host' | 'company' | 'vendor';
  showCommission: boolean;
  isPayer: boolean;
  eligibility: MilestonePayEligibility;
  releaseEligibility: MilestoneReleaseEligibility;
  onPayClick?: (milestone: MilestoneCardData) => void;
  onRequestReleaseClick?: (milestone: MilestoneCardData) => void;
  onApproveReleaseClick?: (milestone: MilestoneCardData) => void;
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
  releaseEligibility,
  onPayClick,
  onRequestReleaseClick,
  onApproveReleaseClick,
}: MilestoneCardProps) {
  const locale = useLocale();
  const tEscrow = useTranslations('bidding.escrow');
  const tPay = useTranslations('payments.milestones');
  const tRel = useTranslations('payments.release');

  const isCompleted =
    milestone.status === 'released' ||
    milestone.status === 'approved_for_release' ||
    milestone.status === 'funded' ||
    milestone.status === 'release_requested';

  const isTrack1Final =
    milestone.track === 'host_to_company' &&
    milestone.milestoneType === 'final';

  const receiptPaymentId = isPayer
    ? milestone.fundedPaymentId
    : (milestone.payoutPaymentId ?? null);

  function getDisabledReleaseReasonText() {
    switch (releaseEligibility.reason) {
      case 'not_funded':
        return tRel('reasonNotFunded');
      case 'not_deliverable_booking':
        return tRel('reasonBookingNotDelivered');
      case 'not_deliverable_event':
        return tRel('reasonEventNotReady');
      case 'already_requested':
        return tRel('reasonAlreadyRequested');
      case 'already_approved':
        return tRel('reasonAwaitingPayout');
      case 'already_released':
        return tRel('reasonAlreadyReleased');
      case 'contract_inactive':
      default:
        return tRel('reasonContractInactive');
    }
  }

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
          {milestone.releasedAt && (
            <p
              data-testid={`milestone-released-at-${milestone.sequenceOrder}`}
              className="font-medium text-emerald-800"
            >
              {tRel('releasedOn', {
                date: formatDhakaDate(
                  milestone.releasedAt.slice(0, 10),
                  locale
                ),
              })}
              {milestone.autoApproved ? ` · ${tRel('autoApprovedTag')}` : ''}
            </p>
          )}
        </div>

        {milestone.releaseNote &&
          (milestone.status === 'release_requested' ||
            milestone.status === 'approved_for_release' ||
            milestone.status === 'released') && (
            <div
              data-testid={`milestone-release-note-${milestone.sequenceOrder}`}
              className="rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 text-[11px] text-foreground"
            >
              <span className="font-semibold">{tRel('noteDisplayPrefix')}: </span>
              <span>{milestone.releaseNote}</span>
            </div>
          )}

        {milestone.status === 'release_requested' &&
          milestone.autoApproveAfter && (
            <ReleaseCountdown
              autoApproveAfter={milestone.autoApproveAfter}
              sequenceOrder={milestone.sequenceOrder}
            />
          )}

        {milestone.status === 'refunded' && (
          <div className="space-y-1 rounded-lg border border-amber-500/30 bg-amber-50/70 px-2.5 py-2 text-[11px] text-amber-950">
            <p className="flex items-center gap-1.5 font-semibold">
              <RotateCcwIcon className="size-3.5 shrink-0" />
              <span>
                {milestone.refundedAmount !== undefined
                  ? tPay('refundedAmountNote', {
                      amount: Number(milestone.refundedAmount).toFixed(2),
                    })
                  : tPay('refundPendingBadgeNote')}
              </span>
            </p>
            {(milestone.retainedAmount ?? 0) > 0 && (
              <p className="pl-5 text-[11px]">
                {showCommission
                  ? tPay('retainedNetAmountNote', {
                      retained: Number(milestone.retainedAmount ?? 0).toFixed(2),
                      commission: Number(
                        milestone.retainedCommissionAmount ?? 0
                      ).toFixed(2),
                      net: Number(milestone.retainedNetPayoutAmount ?? 0).toFixed(
                        2
                      ),
                    })
                  : tPay('retainedAmountNote', {
                      amount: Number(milestone.retainedAmount ?? 0).toFixed(2),
                    })}
              </p>
            )}
          </div>
        )}

        {milestone.status === 'cancelled' && (
          <p className="rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground">
            {tPay('cancelledMilestoneNote')}
          </p>
        )}
      </div>

      {/* Action footer */}
      <div className="space-y-2 border-t border-border pt-3">
        {isPayer && milestone.status === 'pending' && (
          <>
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
          </>
        )}

        {isPayer && milestone.status === 'funded' && (
          <p
            data-testid={`awaiting-release-request-${milestone.sequenceOrder}`}
            className="text-[11px] font-medium text-muted-foreground"
          >
            {tRel('awaitingProviderRequest')}
          </p>
        )}

        {isPayer && milestone.status === 'release_requested' && (
          <Button
            type="button"
            onClick={() => onApproveReleaseClick?.(milestone)}
            data-testid={`approve-release-btn-${milestone.sequenceOrder}`}
            className="min-h-11 w-full gap-1.5 font-semibold"
          >
            <CheckCircle2Icon className="size-4" />
            <span>
              {isTrack1Final
                ? tRel('approveTrack1FinalButton')
                : tRel('approveButton')}
            </span>
          </Button>
        )}

        {!isPayer && milestone.status === 'pending' && (
          <>
            <Button
              type="button"
              disabled
              variant="outline"
              data-testid={`request-release-disabled-${milestone.sequenceOrder}`}
              className="min-h-11 w-full gap-1.5 font-semibold"
            >
              <LockIcon className="size-4" />
              <span>{tRel('requestButton')}</span>
            </Button>
            <p
              data-testid={`request-release-reason-${milestone.sequenceOrder}`}
              className="text-[11px] text-muted-foreground"
            >
              {tRel('reasonNotFunded')}
            </p>
          </>
        )}

        {!isPayer && milestone.status === 'funded' && (
          <>
            {releaseEligibility.canRequest ? (
              <Button
                type="button"
                onClick={() => onRequestReleaseClick?.(milestone)}
                data-testid={`request-release-btn-${milestone.sequenceOrder}`}
                className="min-h-11 w-full gap-1.5 font-semibold"
              >
                <SendIcon className="size-4" />
                <span>{tRel('requestButton')}</span>
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  disabled
                  variant="outline"
                  data-testid={`request-release-disabled-${milestone.sequenceOrder}`}
                  className="min-h-11 w-full gap-1.5 font-semibold"
                >
                  <LockIcon className="size-4" />
                  <span>{tRel('requestButton')}</span>
                </Button>
                <p
                  data-testid={`request-release-reason-${milestone.sequenceOrder}`}
                  className="text-[11px] text-muted-foreground"
                >
                  {getDisabledReleaseReasonText()}
                </p>
              </>
            )}
          </>
        )}

        {!isPayer && milestone.status === 'release_requested' && (
          <p
            data-testid={`awaiting-approval-${milestone.sequenceOrder}`}
            className="text-[11px] font-medium text-primary"
          >
            {tRel('awaitingPayerApproval')}
          </p>
        )}

        {milestone.status === 'approved_for_release' && (
          <p
            data-testid={`awaiting-payout-${milestone.sequenceOrder}`}
            className="rounded-lg border border-amber-500/35 bg-amber-50/70 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900"
          >
            {tRel('awaitingPayoutStatus')}
          </p>
        )}

        {receiptPaymentId && (
          <Link
            href={`/payments/receipt/${receiptPaymentId}`}
            data-testid={
              isPayer
                ? `funded-receipt-link-${milestone.sequenceOrder}`
                : `payout-receipt-link-${milestone.sequenceOrder}`
            }
            className={cn(
              buttonVariants({ variant: 'outline', size: 'sm' }),
              'min-h-11 w-full gap-1.5 text-xs font-semibold'
            )}
          >
            <FileTextIcon className="size-3.5" />
            <span>
              {isPayer ? tRel('viewPaymentReceipt') : tRel('viewPayoutAdvice')}
            </span>
          </Link>
        )}
      </div>
    </div>
  );
}
