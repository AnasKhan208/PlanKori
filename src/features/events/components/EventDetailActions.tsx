'use client';

import { useState, useTransition } from 'react';
import {
  BanIcon,
  EditIcon,
  InfoIcon,
  Loader2Icon,
  LockIcon,
  SendIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  cancelEvent,
  closeEventBidding,
  publishEvent,
} from '@/features/events/actions';
import { HostUpgradeDialog } from '@/features/events/components/HostUpgradeDialog';
import type { HostQuotaSummary } from '@/features/events/queries';
import { createCancelEventSchema } from '@/features/events/schemas';
import { useEventValidationMessages } from '@/features/events/components/useEventValidationMessages';
import { Link, useRouter } from '@/i18n/navigation';
import {
  canHostCancelEventInS3,
  canHostEditEventContent,
} from '@/lib/constants/state-transitions';
import type { EventStatus } from '@/lib/supabase/database.types';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

interface EventDetailActionsProps {
  eventId: string;
  status: EventStatus;
  quota: HostQuotaSummary;
  activeBidsCount?: number;
}

export function EventDetailActions({
  eventId,
  status,
  quota,
  activeBidsCount = 0,
}: EventDetailActionsProps) {
  const router = useRouter();
  const t = useTranslations('events.detail');
  const validationMsgs = useEventValidationMessages();

  const [isPending, startTransition] = useTransition();
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelReasonError, setCancelReasonError] = useState<string | null>(
    null
  );
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [upgradeReason, setUpgradeReason] = useState<'quota' | 'inviteOnly'>(
    'quota'
  );

  const isPublishedBidsLocked = status === 'published' && activeBidsCount > 0;
  const canEdit = canHostEditEventContent(status) && !isPublishedBidsLocked;
  const canPublish = status === 'draft';
  const canCloseBidding = status === 'published';
  const canCancel = canHostCancelEventInS3(status);

  if (!canEdit && !canPublish && !canCloseBidding && !canCancel && !isPublishedBidsLocked) {
    return null;
  }

  function handlePublish() {
    startTransition(async () => {
      const res = await publishEvent({ eventId });
      if (!res.success) {
        if (res.error.code === 'QUOTA_EXCEEDED') {
          setUpgradeReason('quota');
          setUpgradeOpen(true);
        }
        toast.error(res.error.message);
        return;
      }

      toast.success(t('publishedToast'));
      router.refresh();
    });
  }

  function handleCloseBidding() {
    startTransition(async () => {
      const res = await closeEventBidding({ eventId });
      if (!res.success) {
        toast.error(res.error.message);
        return;
      }

      toast.success(t('biddingClosedToast'));
      router.refresh();
    });
  }

  function handleCancelSubmit(e: React.FormEvent) {
    e.preventDefault();
    setCancelReasonError(null);

    const parsed = createCancelEventSchema(validationMsgs).safeParse({
      eventId,
      reason: cancelReason,
    });

    if (!parsed.success) {
      const msg =
        parsed.error.issues[0]?.message ?? validationMsgs.cancelReasonMin;
      setCancelReasonError(msg);
      return;
    }

    startTransition(async () => {
      const res = await cancelEvent({
        eventId,
        reason: parsed.data.reason,
      });

      if (!res.success) {
        setCancelReasonError(res.error.message);
        toast.error(res.error.message);
        return;
      }

      setCancelDialogOpen(false);
      setCancelReason('');
      toast.success(t('cancelledToast'));
      router.refresh();
    });
  }

  return (
    <>
      {isPublishedBidsLocked && (
        <Alert data-testid="host-bids-locked-alert">
          <LockIcon className="size-4 text-marigold" />
          <AlertTitle>{t('bidsLockedBannerTitle')}</AlertTitle>
          <AlertDescription>{t('bidsLockedBannerBody')}</AlertDescription>
        </Alert>
      )}

      {status === 'published' && activeBidsCount === 0 && (
        <p
          data-testid="host-bids-unlocked-hint"
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
        >
          <InfoIcon className="size-3.5 shrink-0 text-primary" />
          <span>{t('bidsUnlockedHint')}</span>
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2.5">
        {canEdit && (
          <Link
            href={`/host/events/new?eventId=${eventId}`}
            className={cn(
              buttonVariants({ variant: 'outline' }),
              'min-h-11 gap-1.5 px-4 text-sm font-semibold'
            )}
          >
            <EditIcon className="size-4" />
            <span>
              {status === 'draft' ? t('editDraftButton') : t('editDetailsButton')}
            </span>
          </Link>
        )}

        {canPublish && (
          <Button
            type="button"
            disabled={isPending}
            onClick={handlePublish}
            className="min-h-11 gap-1.5 px-4 text-sm font-semibold"
          >
            {isPending ? (
              <Loader2Icon className="size-4 animate-spin" />
            ) : (
              <SendIcon className="size-4" />
            )}
            <span>{t('publishButton')}</span>
          </Button>
        )}

        {canCloseBidding && (
          <Button
            type="button"
            variant="secondary"
            disabled={isPending}
            onClick={handleCloseBidding}
            className="min-h-11 gap-1.5 px-4 text-sm font-semibold"
          >
            {isPending ? (
              <Loader2Icon className="size-4 animate-spin" />
            ) : (
              <LockIcon className="size-4" />
            )}
            <span>{t('closeBiddingButton')}</span>
          </Button>
        )}

        {canCancel && (
          <Button
            type="button"
            variant="destructive"
            disabled={isPending}
            onClick={() => {
              setCancelReasonError(null);
              setCancelDialogOpen(true);
            }}
            className="min-h-11 gap-1.5 px-4 text-sm font-semibold"
          >
            <BanIcon className="size-4" />
            <span>{t('cancelEventButton')}</span>
          </Button>
        )}
      </div>

      <Dialog open={cancelDialogOpen} onOpenChange={setCancelDialogOpen}>
        <DialogContent>
          <form onSubmit={handleCancelSubmit} className="space-y-4">
            <DialogHeader>
              <DialogTitle>{t('cancelDialogTitle')}</DialogTitle>
              <DialogDescription>
                {status === 'published' || status === 'bidding_closed'
                  ? t('cancelDialogDescNoRefund')
                  : t('cancelDialogDescDraft')}
              </DialogDescription>
            </DialogHeader>

            <div className="grid gap-2">
              <Label htmlFor="cancel-event-reason">
                {t('cancelReasonLabel')}
              </Label>
              <Textarea
                id="cancel-event-reason"
                rows={4}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder={t('cancelReasonPlaceholder')}
                disabled={isPending}
                aria-invalid={Boolean(cancelReasonError)}
              />
              {cancelReasonError && (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {cancelReasonError}
                </p>
              )}
            </div>

            <DialogFooter>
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
                {t('keepEventButton')}
              </DialogClose>
              <Button
                type="submit"
                variant="destructive"
                disabled={isPending}
                className="min-h-11 gap-1.5 px-4 font-semibold"
              >
                {isPending && <Loader2Icon className="size-4 animate-spin" />}
                <span>{t('confirmCancelButton')}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <HostUpgradeDialog
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        reason={upgradeReason}
        plans={quota.allHostPlans}
        currentPlanCode={quota.activePlan.code}
      />
    </>
  );
}
