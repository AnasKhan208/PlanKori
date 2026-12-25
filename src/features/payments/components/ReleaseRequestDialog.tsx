'use client';

import { useState, useTransition } from 'react';
import { AlertTriangleIcon, Loader2Icon, SendIcon } from 'lucide-react';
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
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { requestMilestoneRelease } from '@/features/payments/actions';
import { RELEASE_NOTE_MAX_LEN } from '@/features/payments/schemas';
import { useRouter } from '@/i18n/navigation';
import type { MilestoneStatus } from '@/lib/supabase/database.types';

export interface ReleaseRequestTarget {
  id: string;
  title: string;
  sequenceOrder: number;
  grossAmount: number;
  netPayoutAmount?: number;
}

interface ReleaseRequestDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  milestone: ReleaseRequestTarget | null;
  onSuccess?: (result: {
    milestoneId: string;
    status: MilestoneStatus;
    releaseRequestedAt: string;
    autoApproveAfter: string | null;
  }) => void;
}

export function ReleaseRequestDialog({
  open,
  onOpenChange,
  milestone,
  onSuccess,
}: ReleaseRequestDialogProps) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const t = useTranslations('payments.release');
  const tErr = useTranslations('payments.errors');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!milestone) {
    return null;
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!milestone || submitting) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const result = await requestMilestoneRelease({
        milestoneId: milestone.id,
        note: note.trim() || null,
      });
      if (!result.success) {
        setErrorMsg(result.error.message);
        toast.error(result.error.message);
        return;
      }
      onSuccess?.(result.data);
      toast.success(t('requestSuccessToast'));
      setNote('');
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
      <DialogContent data-testid="release-request-dialog">
        <DialogHeader>
          <DialogTitle>{t('requestDialogTitle')}</DialogTitle>
          <DialogDescription>
            {t('requestDialogDesc', { title: milestone.title })}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="flex items-center justify-between rounded-xl border border-border bg-muted/35 p-3.5 text-sm">
            <span className="font-medium text-muted-foreground">
              {t('netPayoutLabel')}
            </span>
            <CurrencyDisplay
              amount={milestone.netPayoutAmount ?? milestone.grossAmount}
              showDecimals={true}
              className="font-extrabold text-primary"
            />
          </div>

          {errorMsg && (
            <Alert variant="destructive" data-testid="release-request-error">
              <AlertTriangleIcon className="size-4" />
              <AlertDescription>{errorMsg}</AlertDescription>
            </Alert>
          )}

          <div className="space-y-1.5">
            <Label htmlFor={`release-note-${milestone.id}`}>
              {t('noteLabel')}
            </Label>
            <Textarea
              id={`release-note-${milestone.id}`}
              data-testid="release-note-input"
              rows={3}
              maxLength={RELEASE_NOTE_MAX_LEN}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t('notePlaceholder')}
            />
            <p className="text-[11px] text-muted-foreground">{t('noteHint')}</p>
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
              type="submit"
              disabled={submitting}
              data-testid="submit-release-request-btn"
              className="min-h-11 gap-1.5 font-semibold"
            >
              {submitting ? (
                <Loader2Icon className="size-4 animate-spin" />
              ) : (
                <SendIcon className="size-4" />
              )}
              <span>
                {submitting ? t('submittingRequest') : t('confirmRequestButton')}
              </span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
