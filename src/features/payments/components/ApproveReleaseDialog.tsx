'use client';

import { useState, useTransition } from 'react';
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  Loader2Icon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { approveMilestoneRelease } from '@/features/payments/actions';
import { useRouter } from '@/i18n/navigation';
import type { PayoutMode } from '@/lib/payments/helpers';
import type { MilestoneStatus, MilestoneType } from '@/lib/supabase/database.types';

export interface ApproveReleaseTarget {
  id: string;
  title: string;
  sequenceOrder: number;
  milestoneType: MilestoneType;
  track: 'host_to_company' | 'company_to_vendor';
  grossAmount: number;
  commissionAmount?: number;
  netPayoutAmount?: number;
}

interface ApproveReleaseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  milestone: ApproveReleaseTarget | null;
  showCommission: boolean;
  payoutMode: PayoutMode;
  onSuccess?: (result: {
    milestoneId: string;
    status: MilestoneStatus;
    payoutPaymentId: string | null;
  }) => void;
}

export function ApproveReleaseDialog({
  open,
  onOpenChange,
  milestone,
  showCommission,
  payoutMode,
  onSuccess,
}: ApproveReleaseDialogProps) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const t = useTranslations('payments.release');
  const tErr = useTranslations('payments.errors');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!milestone) {
    return null;
  }

  const isTrack1Final =
    milestone.track === 'host_to_company' && milestone.milestoneType === 'final';
  const isTrack2Final =
    milestone.track === 'company_to_vendor' &&
    milestone.milestoneType === 'final';

  async function handleConfirm() {
    if (!milestone || submitting) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const result = await approveMilestoneRelease({
        milestoneId: milestone.id,
      });
      if (!result.success) {
        setErrorMsg(result.error.message);
        toast.error(result.error.message);
        return;
      }
      onSuccess?.({
        milestoneId: result.data.milestoneId,
        status: result.data.status,
        payoutPaymentId: result.data.payoutPaymentId,
      });
      toast.success(
        result.data.settled
          ? t('approveSettledToast')
          : t('approveManualQueuedToast')
      );
      startTransition(() => {
        router.refresh();
      });
      onOpenChange(false);
    } catch {
      const fallbackMsg = tErr('releaseActionFailed');
      setErrorMsg(fallbackMsg);
      toast.error(fallbackMsg);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          setErrorMsg(null);
        }
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent data-testid="approve-release-dialog">
        <DialogHeader>
          <DialogTitle>
            {isTrack1Final
              ? t('approveTrack1FinalDialogTitle')
              : t('approveDialogTitle')}
          </DialogTitle>
          <DialogDescription>
            {isTrack1Final
              ? t('approveTrack1FinalDialogDesc', { title: milestone.title })
              : isTrack2Final
                ? t('approveTrack2FinalDialogDesc', { title: milestone.title })
                : t('approveDialogDesc', { title: milestone.title })}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {errorMsg && (
            <Alert variant="destructive" data-testid="approve-release-error">
              <AlertTriangleIcon className="size-4" />
              <AlertDescription>{errorMsg}</AlertDescription>
            </Alert>
          )}

          <div className="space-y-2 rounded-xl border border-border bg-muted/35 p-4 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">{t('grossLabel')}</span>
              <CurrencyDisplay
                amount={milestone.grossAmount}
                showDecimals={true}
                className="font-bold text-foreground"
              />
            </div>

            {showCommission && (
              <>
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>{t('commissionLabel')}</span>
                  <span className="font-mono font-medium text-destructive">
                    -
                    <CurrencyDisplay
                      amount={milestone.commissionAmount ?? 0}
                      showDecimals={true}
                    />
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
                  <span className="font-semibold text-foreground">
                    {t('netPayoutLabel')}
                  </span>
                  <CurrencyDisplay
                    amount={milestone.netPayoutAmount ?? milestone.grossAmount}
                    showDecimals={true}
                    className="font-extrabold text-primary"
                  />
                </div>
              </>
            )}
          </div>

          <p className="text-xs text-muted-foreground">
            {payoutMode === 'sandbox_auto'
              ? t('approveSandboxHint')
              : t('approveManualHint')}
          </p>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
            className="min-h-11"
          >
            {t('cancelButton')}
          </Button>
          <Button
            type="button"
            disabled={submitting}
            onClick={handleConfirm}
            data-testid="submit-approve-release-btn"
            className="min-h-11 gap-1.5 font-semibold"
          >
            {submitting ? (
              <Loader2Icon className="size-4 animate-spin" />
            ) : (
              <CheckCircle2Icon className="size-4" />
            )}
            <span>
              {submitting
                ? t('submittingApprove')
                : isTrack1Final
                  ? t('approveTrack1FinalButton')
                  : t('confirmApproveButton')}
            </span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
