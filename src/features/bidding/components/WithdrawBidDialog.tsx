'use client';

import { useState } from 'react';
import { AlertTriangleIcon, Loader2Icon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { withdrawBid } from '@/features/bidding/actions';
import { useRouter } from '@/i18n/navigation';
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

interface WithdrawBidDialogProps {
  bidId: string;
  eventTitle: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onWithdrawn?: () => void;
}

export function WithdrawBidDialog({
  bidId,
  eventTitle,
  open,
  onOpenChange,
  onWithdrawn,
}: WithdrawBidDialogProps) {
  const router = useRouter();
  const t = useTranslations('bidding.withdrawDialog');
  const [isPending, setIsPending] = useState(false);

  async function handleConfirm() {
    setIsPending(true);
    try {
      const res = await withdrawBid({ bidId });
      if (!res.success) {
        toast.error(res.error.message);
        return;
      }

      toast.success(t('withdrawnToast'));
      onOpenChange(false);
      onWithdrawn?.();
      router.refresh();
    } finally {
      setIsPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="withdraw-bid-dialog">
        <DialogHeader>
          <div className="flex items-center gap-2 text-destructive">
            <AlertTriangleIcon className="size-5 shrink-0" />
            <DialogTitle>{t('title')}</DialogTitle>
          </div>
          <DialogDescription>
            {t('description', { title: eventTitle })}
          </DialogDescription>
        </DialogHeader>

        <p className="rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2.5 text-xs leading-relaxed text-foreground">
          {t('quotaAndFinalWarning')}
        </p>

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
            {t('keepBidButton')}
          </DialogClose>
          <Button
            type="button"
            variant="destructive"
            disabled={isPending}
            onClick={handleConfirm}
            className="min-h-11 gap-1.5 px-4 font-semibold"
          >
            {isPending && <Loader2Icon className="size-4 animate-spin" />}
            <span>{t('confirmWithdrawButton')}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
