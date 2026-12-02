'use client';

import { useState, useTransition } from 'react';
import { Loader2Icon, MailIcon, XCircleIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { declineInvitation } from '@/features/bidding/actions';
import { DECLINE_REASON_MAX_LEN } from '@/features/bidding/schemas';
import type { InvitationStatus } from '@/lib/supabase/database.types';
import { toBengaliDigits } from '@/lib/utils/currency';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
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
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

interface InvitationBannerProps {
  eventId: string;
  initialStatus: InvitationStatus;
  message: string | null;
  hasBid: boolean;
  onDeclined?: () => void;
}

export function InvitationBanner({
  eventId,
  initialStatus,
  message,
  hasBid,
  onDeclined,
}: InvitationBannerProps) {
  const locale = useLocale();
  const t = useTranslations('bidding.detail.invitation');
  const tStatus = useTranslations('events.detail.invitationStatus');

  const [status, setStatus] = useState<InvitationStatus>(initialStatus);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [isPending, startTransition] = useTransition();

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const canDecline =
    !hasBid && (status === 'pending' || status === 'viewed');

  function handleConfirmDecline(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await declineInvitation({
        eventId,
        reason: reason.trim() || null,
      });

      if (!res.success) {
        toast.error(res.error.message);
        return;
      }

      setStatus('declined');
      setDialogOpen(false);
      toast.success(t('declinedToast'));
      onDeclined?.();
    });
  }

  if (status === 'declined') {
    return (
      <Alert variant="destructive" data-testid="invitation-declined-banner">
        <XCircleIcon className="size-4" />
        <AlertTitle>{t('declinedTitle')}</AlertTitle>
        <AlertDescription>{t('declinedBody')}</AlertDescription>
      </Alert>
    );
  }

  return (
    <>
      <Alert
        data-testid="company-invitation-banner"
        className="border-primary/30 bg-primary/5"
      >
        <MailIcon className="size-4 text-primary" />
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <AlertTitle className="mb-0">{t('bannerTitle')}</AlertTitle>
              <Badge variant="secondary" data-testid="invitation-status-badge">
                {t('statusLabel', { status: tStatus(status) })}
              </Badge>
            </div>
            {message && (
              <AlertDescription className="text-foreground/90">
                <span className="font-semibold">{t('hostMessageLabel')}: </span>
                “{message}”
              </AlertDescription>
            )}
          </div>

          {canDecline && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="open-decline-invite-btn"
              onClick={() => setDialogOpen(true)}
              className="min-h-11 shrink-0 gap-1.5 px-4 text-xs font-semibold"
            >
              <XCircleIcon className="size-3.5" />
              <span>{t('declineButton')}</span>
            </Button>
          )}
        </div>
      </Alert>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent data-testid="decline-invite-dialog">
          <form onSubmit={handleConfirmDecline} className="space-y-4">
            <DialogHeader>
              <DialogTitle>{t('declineDialogTitle')}</DialogTitle>
              <DialogDescription>{t('declineDialogDesc')}</DialogDescription>
            </DialogHeader>

            <div className="grid gap-2">
              <div className="flex items-center justify-between text-xs">
                <Label htmlFor="decline-invite-reason">
                  {t('declineReasonLabel')}
                </Label>
                <span className="font-mono text-muted-foreground">
                  {fmtNum(reason.length)}/{fmtNum(DECLINE_REASON_MAX_LEN)}
                </span>
              </div>
              <Textarea
                id="decline-invite-reason"
                data-testid="decline-reason-input"
                rows={3}
                maxLength={DECLINE_REASON_MAX_LEN}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={t('declineReasonPlaceholder')}
                disabled={isPending}
              />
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
                {t('keepInviteButton')}
              </DialogClose>
              <Button
                type="submit"
                variant="destructive"
                data-testid="confirm-decline-invite-btn"
                disabled={isPending}
                className="min-h-11 gap-1.5 px-4 font-semibold"
              >
                {isPending && <Loader2Icon className="size-4 animate-spin" />}
                <span>{t('confirmDeclineButton')}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
