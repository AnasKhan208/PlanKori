'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangleIcon,
  CalendarDaysIcon,
  FlaskConicalIcon,
  Loader2Icon,
  RefreshCwIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { cancelBooking } from '@/features/bookings/actions';
import {
  cancelEvent,
  companyWithdrawFromEvent,
} from '@/features/events/actions';
import {
  previewCancellation,
  type CancellationPreviewData,
} from '@/features/payments/actions';
import { RefundTierTable } from '@/features/payments/components/RefundTierTable';
import { StrikeWarning } from '@/features/payments/components/StrikeWarning';
import { useRouter } from '@/i18n/navigation';
import type {
  CancellationBlockReason,
  CancellationTargetType,
} from '@/lib/payments/helpers';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDate } from '@/lib/utils/date';

interface CancellationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targetType: CancellationTargetType;
  targetId: string;
  targetLabel?: string;
}

export function CancellationDialog({
  open,
  onOpenChange,
  targetType,
  targetId,
  targetLabel,
}: CancellationDialogProps) {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations('cancellation.dialog');
  const tBlocks = useTranslations('cancellation.blocked');

  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [preview, setPreview] = useState<CancellationPreviewData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [previewChangedMsg, setPreviewChangedMsg] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);

  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const loadPreview = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const res = await previewCancellation({ targetType, targetId });
    if (!res.success) {
      setLoadError(res.error.message);
      setPreview(null);
    } else {
      setPreview(res.data);
    }
    setLoading(false);
  }, [targetType, targetId]);

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (nextOpen) {
        setLoading(true);
        setLoadError(null);
        setSubmitError(null);
        setPreviewChangedMsg(null);
        setReasonError(null);
      } else {
        setLoading(false);
        setPreview(null);
        setLoadError(null);
        setSubmitError(null);
        setPreviewChangedMsg(null);
        setReason('');
        setReasonError(null);
      }
      onOpenChange(nextOpen);
    },
    [onOpenChange]
  );

  useEffect(() => {
    if (!open) return;
    let active = true;
    void previewCancellation({ targetType, targetId }).then((res) => {
      if (!active) return;
      if (!res.success) {
        setLoadError(res.error.message);
        setPreview(null);
      } else {
        setPreview(res.data);
        setLoadError(null);
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [open, targetType, targetId]);

  function getBlockLabel(code: CancellationBlockReason): string {
    switch (code) {
      case 'on_or_after_target_date':
        return tBlocks('onOrAfterTargetDate');
      case 'pending_release':
        return tBlocks('pendingRelease');
      case 'disputed_milestone':
        return tBlocks('disputedMilestone');
      case 'wrong_role':
        return tBlocks('wrongRole');
      case 'invalid_status':
      default:
        return tBlocks('invalidStatus');
    }
  }

  async function handleConfirm(e: React.FormEvent) {
    e.preventDefault();
    if (!preview || !preview.canCancel) return;

    setReasonError(null);
    setSubmitError(null);
    setPreviewChangedMsg(null);

    const trimmed = reason.trim();
    if (trimmed.length < 10) {
      setReasonError(t('reasonMinError'));
      return;
    }
    if (trimmed.length > 500) {
      setReasonError(t('reasonMaxError'));
      return;
    }

    setSubmitting(true);
    try {
      let result:
        | { success: true }
        | { success: false; error: { code: string; message: string } };

      if (targetType === 'event') {
        result = await cancelEvent({
          eventId: targetId,
          reason: trimmed,
          expectedHash: preview.previewHash,
        });
      } else if (targetType === 'company_withdrawal') {
        result = await companyWithdrawFromEvent({
          eventId: targetId,
          reason: trimmed,
          expectedHash: preview.previewHash,
        });
      } else {
        result = await cancelBooking({
          bookingId: targetId,
          reason: trimmed,
          expectedHash: preview.previewHash,
        });
      }

      if (!result.success) {
        if (result.error.code === 'PREVIEW_CHANGED') {
          setPreviewChangedMsg(t('previewChangedAlert'));
          await loadPreview();
          return;
        }
        setSubmitError(result.error.message);
        toast.error(result.error.message);
        return;
      }

      toast.success(
        targetType === 'company_withdrawal'
          ? t('withdrawnToast')
          : t('cancelledToast')
      );
      onOpenChange(false);
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  const titleKey =
    targetType === 'company_withdrawal'
      ? 'withdrawTitle'
      : targetType === 'event'
        ? 'cancelEventTitle'
        : 'cancelBookingTitle';

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        data-testid="cancellation-dialog"
        className="max-h-[90vh] overflow-y-auto sm:max-w-xl"
      >
        <DialogHeader>
          <DialogTitle>
            {targetLabel
              ? t(`${titleKey}WithLabel`, { label: targetLabel })
              : t(titleKey)}
          </DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>

        {loading || (!preview && !loadError) ? (
          <div data-testid="cancellation-preview-loading" className="space-y-3 py-4">
            <Skeleton className="h-12 w-full rounded-xl" />
            <Skeleton className="h-28 w-full rounded-xl" />
            <Skeleton className="h-20 w-full rounded-xl" />
          </div>
        ) : loadError ? (
          <Alert variant="destructive">
            <AlertTriangleIcon className="size-4" />
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>{loadError}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void loadPreview()}
                className="min-h-11 gap-1.5"
              >
                <RefreshCwIcon className="size-3.5" />
                <span>{t('retryPreviewButton')}</span>
              </Button>
            </AlertDescription>
          </Alert>
        ) : preview ? (
          <form onSubmit={handleConfirm} className="space-y-4" noValidate>
            {previewChangedMsg && (
              <Alert
                variant="destructive"
                data-testid="preview-changed-alert"
              >
                <RefreshCwIcon className="size-4 shrink-0" />
                <AlertDescription>{previewChangedMsg}</AlertDescription>
              </Alert>
            )}

            {/* Refund Mode Banner */}
            {preview.refundMode === 'sandbox_auto' ? (
              <Alert
                data-testid="sandbox-refund-banner"
                className="border-amber-500/40 bg-amber-50/75 text-amber-950"
              >
                <FlaskConicalIcon className="size-4 shrink-0 text-amber-700" />
                <AlertDescription className="text-xs font-medium">
                  {t('sandboxRefundBanner')}
                </AlertDescription>
              </Alert>
            ) : (
              <Alert
                data-testid="manual-refund-banner"
                className="border-border bg-muted/40"
              >
                <AlertDescription className="text-xs font-medium">
                  {t('manualRefundBanner')}
                </AlertDescription>
              </Alert>
            )}

            {/* Strike Warning for Payee cancellations */}
            {preview.willRecordStrike && <StrikeWarning />}

            {/* Date & Days Before */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/35 p-3 text-xs sm:text-sm">
              <div className="flex items-center gap-2">
                <CalendarDaysIcon className="size-4 shrink-0 text-primary" />
                <span className="font-semibold text-foreground">
                  {t('targetDateLabel', {
                    date: formatDhakaDate(preview.targetDate, locale),
                  })}
                </span>
              </div>
              <Badge variant="outline" data-testid="cancellation-days-before">
                {t('daysBeforeBadge', { days: fmtNum(preview.daysBefore) })}
              </Badge>
            </div>

            {/* Blocked reasons if cannot cancel */}
            {!preview.canCancel && preview.blockedReasons.length > 0 && (
              <Alert
                variant="destructive"
                data-testid="cancellation-dialog-blocked"
              >
                <AlertTriangleIcon className="size-4 shrink-0" />
                <AlertDescription className="space-y-1 text-xs">
                  {preview.blockedReasons.map((code) => (
                    <p key={code}>{getBlockLabel(code)}</p>
                  ))}
                </AlertDescription>
              </Alert>
            )}

            {/* Tier table (payer) or 100% payee summary */}
            {preview.isPayerCancel && preview.status !== 'pending_advance' ? (
              <RefundTierTable activeTier={preview.tier} />
            ) : (
              preview.status !== 'pending_advance' && (
                <div
                  data-testid="payee-full-refund-summary"
                  className="rounded-xl border border-border bg-muted/25 p-3 text-xs text-foreground"
                >
                  {t('payeeFullRefundNote')}
                </div>
              )
            )}

            {/* Money Totals */}
            <div
              data-testid="cancellation-preview-totals"
              className="grid gap-2.5 sm:grid-cols-3"
            >
              <div className="rounded-xl border border-primary/25 bg-primary/5 p-3">
                <p className="text-[11px] font-medium text-muted-foreground">
                  {t('totalRefundLabel')}
                </p>
                <CurrencyDisplay
                  amount={preview.totalRefundToPayer}
                  showDecimals={true}
                  data-testid="preview-refund-total"
                  className="mt-1 block text-base font-extrabold text-primary"
                />
              </div>

              <div className="rounded-xl border border-border bg-muted/25 p-3">
                <p className="text-[11px] font-medium text-muted-foreground">
                  {t('totalRetainedLabel')}
                </p>
                <CurrencyDisplay
                  amount={preview.totalRetained}
                  showDecimals={true}
                  data-testid="preview-retained-total"
                  className="mt-1 block text-base font-extrabold text-foreground"
                />
                {preview.totalRetainedCommission > 0 && (
                  <p className="mt-0.5 text-[10px] text-muted-foreground">
                    {t('retainedCommissionNote', {
                      commission: preview.totalRetainedCommission.toFixed(2),
                      net: preview.totalRetainedNetPayout.toFixed(2),
                    })}
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-border bg-muted/25 p-3">
                <p className="text-[11px] font-medium text-muted-foreground">
                  {t('alreadyReleasedLabel')}
                </p>
                <CurrencyDisplay
                  amount={preview.alreadyReleasedTotal}
                  showDecimals={true}
                  data-testid="preview-released-total"
                  className="mt-1 block text-base font-extrabold text-foreground"
                />
              </div>
            </div>

            {/* Per-milestone breakdown */}
            {preview.milestones.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-foreground">
                  {t('milestonesBreakdownTitle')}
                </p>
                <div className="divide-y divide-border rounded-xl border border-border text-xs">
                  {preview.milestones.map((m) => (
                    <div
                      key={m.id}
                      data-testid={`preview-milestone-${m.sequenceOrder}`}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-foreground">
                          #{fmtNum(m.sequenceOrder)} · {m.title}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {m.status === 'funded'
                            ? t('milestoneFundedOutcome', {
                                pct: fmtNum(m.refundPct),
                              })
                            : m.status === 'pending'
                              ? t('milestonePendingOutcome')
                              : m.status === 'released'
                                ? t('milestoneReleasedOutcome')
                                : m.status}
                        </p>
                      </div>
                      {m.status === 'funded' && (
                        <div className="text-right font-mono">
                          <p className="font-bold text-primary">
                            {t('refundShort')}:{' '}
                            <CurrencyDisplay
                              amount={m.refundedAmount}
                              showDecimals={true}
                            />
                          </p>
                          {m.retainedAmount > 0 && (
                            <p className="text-[11px] text-muted-foreground">
                              {t('retainShort')}:{' '}
                              <CurrencyDisplay
                                amount={m.retainedAmount}
                                showDecimals={true}
                              />
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Cascade Vendor Bookings List (for events & withdrawals) */}
            {(preview.cascadeBookings.length > 0 ||
              preview.untouchedBookings.length > 0 ||
              preview.openRfqsCount > 0) && (
              <div
                data-testid="cancellation-cascade-section"
                className="space-y-2 rounded-xl border border-border bg-muted/20 p-3 text-xs"
              >
                <p className="font-bold text-foreground">
                  {t('cascadeSectionTitle')}
                </p>

                {preview.cascadeBookings.map((bk) => (
                  <div
                    key={bk.bookingId}
                    data-testid={`cascade-booking-${bk.bookingId}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-2.5 py-2"
                  >
                    <div>
                      <p className="font-semibold text-foreground">
                        {bk.bookingReference
                          ? `${bk.bookingReference} · `
                          : ''}
                        {locale === 'bn' ? bk.categoryNameBn : bk.categoryNameEn}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {t('cascadeBookingMeta', {
                          date: formatDhakaDate(bk.serviceDate, locale),
                          days: fmtNum(bk.daysBefore),
                          pct: fmtNum(bk.advanceRefundPct),
                        })}
                      </p>
                    </div>
                    {bk.totalRefund !== null && (
                      <span className="font-mono font-bold text-primary">
                        {t('refundShort')}:{' '}
                        <CurrencyDisplay
                          amount={bk.totalRefund}
                          showDecimals={true}
                        />
                      </span>
                    )}
                  </div>
                ))}

                {preview.untouchedBookings.length > 0 && (
                  <p className="text-[11px] text-muted-foreground">
                    {t('untouchedBookingsNote', {
                      count: fmtNum(preview.untouchedBookings.length),
                    })}
                  </p>
                )}

                {preview.openRfqsCount > 0 && (
                  <p className="text-[11px] text-muted-foreground">
                    {t('openRfqsCancelNote', {
                      count: fmtNum(preview.openRfqsCount),
                    })}
                  </p>
                )}
              </div>
            )}

            {submitError && (
              <Alert variant="destructive" data-testid="cancellation-submit-error">
                <AlertTriangleIcon className="size-4" />
                <AlertDescription>{submitError}</AlertDescription>
              </Alert>
            )}

            {preview.canCancel && (
              <div className="space-y-1.5">
                <Label htmlFor="s11c-cancel-reason">{t('reasonLabel')}</Label>
                <Textarea
                  id="s11c-cancel-reason"
                  rows={3}
                  disabled={submitting}
                  data-testid="cancellation-reason-input"
                  placeholder={t('reasonPlaceholder')}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
                {reasonError && (
                  <p
                    role="alert"
                    className="text-xs font-medium text-destructive"
                  >
                    {reasonError}
                  </p>
                )}
              </div>
            )}

            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                onClick={() => handleOpenChange(false)}
                className="min-h-11 px-4"
              >
                {t('keepButton')}
              </Button>
              {preview.canCancel && (
                <Button
                  type="submit"
                  variant="destructive"
                  disabled={submitting}
                  data-testid="confirm-cancellation-btn"
                  className="min-h-11 gap-1.5 px-4 font-semibold"
                >
                  {submitting && (
                    <Loader2Icon className="size-4 animate-spin" />
                  )}
                  <span>
                    {targetType === 'company_withdrawal'
                      ? t('confirmWithdrawButton')
                      : t('confirmCancelButton')}
                  </span>
                </Button>
              )}
            </DialogFooter>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
