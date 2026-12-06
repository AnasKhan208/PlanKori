'use client';

import { CheckCircle2Icon, ClockIcon, InfoIcon, ShieldCheckIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type {
  MilestoneStatus,
  MilestoneType,
} from '@/lib/supabase/database.types';
import { formatDhakaDate } from '@/lib/utils/date';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export interface MilestoneStepperItem {
  id?: string;
  sequenceOrder: number;
  milestoneType: MilestoneType;
  title: string;
  percentage: number;
  grossAmount: number;
  commissionRatePct?: number;
  commissionAmount?: number;
  netPayoutAmount?: number;
  dueDate: string;
  status: MilestoneStatus;
}

interface EscrowMilestoneStepperProps {
  milestones: readonly MilestoneStepperItem[];
  perspective: 'host' | 'company' | 'vendor';
  showCommission?: boolean;
  showDecimals?: boolean;
  showPaymentsNote?: boolean;
  className?: string;
}

function getMilestoneStatusVariant(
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

export function EscrowMilestoneStepper({
  milestones,
  perspective,
  showCommission,
  showDecimals = true,
  showPaymentsNote = true,
  className,
}: EscrowMilestoneStepperProps) {
  const locale = useLocale();
  const t = useTranslations('bidding.escrow');
  const displayCommission = showCommission ?? perspective !== 'host';

  const sorted = [...milestones].sort(
    (a, b) => a.sequenceOrder - b.sequenceOrder
  );

  return (
    <div
      data-testid={`milestone-schedule-${perspective}`}
      className={cn('space-y-3', className)}
    >
      {perspective === 'host' && (
        <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <ShieldCheckIcon className="size-3.5 shrink-0 text-primary" />
          <span>{t('hostFeeNote')}</span>
        </p>
      )}

      <div className="grid gap-3 md:grid-cols-3">
        {sorted.map((m) => {
          const isCompleted =
            m.status === 'released' || m.status === 'approved_for_release';
          return (
            <div
              key={m.id ?? `${m.sequenceOrder}-${m.milestoneType}`}
              data-testid={`milestone-step-${m.sequenceOrder}`}
              className="flex flex-col justify-between gap-2.5 rounded-xl border border-border bg-background/70 p-3.5"
            >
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
                      m.sequenceOrder
                    )}
                  </span>
                  <span className="text-xs font-bold text-foreground sm:text-sm">
                    {t(`milestoneType.${m.milestoneType}`)}
                  </span>
                </div>

                <Badge
                  variant={getMilestoneStatusVariant(m.status)}
                  className="shrink-0 text-[10px]"
                >
                  {t(`milestoneStatus.${m.status}`)}
                </Badge>
              </div>

              {!displayCommission ? (
                <div className="space-y-1">
                  <p className="text-[11px] text-muted-foreground">
                    {t('hostAmountLabel')}
                  </p>
                  <CurrencyDisplay
                    amount={m.grossAmount}
                    showDecimals={showDecimals}
                    className="text-base font-extrabold text-foreground"
                  />
                </div>
              ) : (
                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2 text-muted-foreground">
                    <span>{t('companyGrossLabel')}</span>
                    <CurrencyDisplay
                      amount={m.grossAmount}
                      showDecimals={showDecimals}
                      className="font-semibold text-foreground"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-muted-foreground">
                    <span>
                      {t('companyCommissionLabel', {
                        rate: (m.commissionRatePct ?? 0).toFixed(2),
                      })}
                    </span>
                    <span className="font-mono font-medium text-destructive">
                      -
                      <CurrencyDisplay
                        amount={m.commissionAmount ?? 0}
                        showDecimals={showDecimals}
                      />
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 border-t border-border pt-1.5">
                    <span className="font-semibold text-foreground">
                      {t('companyNetLabel')}
                    </span>
                    <CurrencyDisplay
                      amount={m.netPayoutAmount ?? m.grossAmount}
                      showDecimals={showDecimals}
                      className="text-sm font-extrabold text-primary"
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <ClockIcon className="size-3.5 shrink-0 text-primary" />
                <span>
                  {t('dueDateLabel', {
                    date: formatDhakaDate(m.dueDate, locale),
                  })}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {showPaymentsNote && (
        <p className="flex items-center gap-1.5 rounded-lg border border-border bg-muted/35 px-3 py-2 text-xs text-muted-foreground">
          <InfoIcon className="size-3.5 shrink-0 text-primary" />
          <span>{t('paymentsComingS11Note')}</span>
        </p>
      )}
    </div>
  );
}

export { EscrowMilestoneStepper as MilestoneSchedule };
