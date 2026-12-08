'use client';

import { useState, useTransition } from 'react';
import { Loader2Icon, RotateCcwIcon, XCircleIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  resumeSubscriptionAction,
  scheduleCancelAtPeriodEndAction,
} from '@/features/subscriptions/actions';
import { useRouter } from '@/i18n/navigation';
import { formatDhakaDate } from '@/lib/utils/date';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface CancelSubscriptionDialogProps {
  planNameEn: string;
  planNameBn: string;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  isPaid: boolean;
  isInGrace: boolean;
}

export function CancelSubscriptionDialog({
  planNameEn,
  planNameBn,
  currentPeriodEnd,
  cancelAtPeriodEnd,
  isPaid,
  isInGrace,
}: CancelSubscriptionDialogProps) {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations('subscription.cancelDialog');
  const tCommon = useTranslations('common');
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  if (!isPaid || isInGrace) {
    return null;
  }

  const planName = locale === 'bn' ? planNameBn : planNameEn;
  const endDateStr = currentPeriodEnd
    ? formatDhakaDate(currentPeriodEnd, locale)
    : '';

  function handleScheduleCancel() {
    startTransition(async () => {
      const res = await scheduleCancelAtPeriodEndAction();
      if (!res.success) {
        toast.error(res.error.message);
        return;
      }
      toast.success(t('cancelledToast', { date: endDateStr }));
      setOpen(false);
      router.refresh();
    });
  }

  function handleResume() {
    startTransition(async () => {
      const res = await resumeSubscriptionAction();
      if (!res.success) {
        toast.error(res.error.message);
        return;
      }
      toast.success(t('resumedToast'));
      router.refresh();
    });
  }

  if (cancelAtPeriodEnd) {
    return (
      <Button
        type="button"
        variant="default"
        disabled={isPending}
        onClick={handleResume}
        data-testid="resume-subscription-btn"
        className="min-h-11 gap-2 px-4 font-semibold"
      >
        {isPending ? (
          <Loader2Icon className="size-4 animate-spin" />
        ) : (
          <RotateCcwIcon className="size-4" />
        )}
        <span>{t('resumeButton')}</span>
      </Button>
    );
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={isPending}
        onClick={() => setOpen(true)}
        data-testid="open-cancel-subscription-dialog-btn"
        className="min-h-11 gap-2 px-4 font-semibold text-destructive hover:text-destructive"
      >
        <XCircleIcon className="size-4" />
        <span>{t('triggerButton')}</span>
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="max-w-md"
          data-testid="cancel-subscription-dialog"
        >
          <DialogHeader>
            <DialogTitle>{t('title', { plan: planName })}</DialogTitle>
            <DialogDescription className="text-sm leading-relaxed">
              {t('description', { date: endDateStr })}
            </DialogDescription>
          </DialogHeader>

          <p className="rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground">
            {t('contractsSafeNote')}
          </p>

          <DialogFooter className="gap-2">
            <DialogClose
              render={
                <Button
                  type="button"
                  variant="outline"
                  disabled={isPending}
                  className="min-h-11 px-4"
                />
              }
            >
              {tCommon('cancel')}
            </DialogClose>
            <Button
              type="button"
              variant="destructive"
              disabled={isPending}
              onClick={handleScheduleCancel}
              data-testid="confirm-cancel-subscription-btn"
              className="min-h-11 gap-2 px-4 font-semibold"
            >
              {isPending && <Loader2Icon className="size-4 animate-spin" />}
              <span>{t('confirmButton')}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
