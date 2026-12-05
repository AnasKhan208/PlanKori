'use client';

import { useState } from 'react';
import { AlertTriangleIcon, Loader2Icon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { withdrawQuotation } from '@/features/rfq/actions';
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
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

interface WithdrawQuotationDialogProps {
  quotationId: string;
  rfqTitle: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function WithdrawQuotationDialog({
  quotationId,
  rfqTitle,
  open,
  onOpenChange,
}: WithdrawQuotationDialogProps) {
  const router = useRouter();
  const t = useTranslations('rfq.withdrawDialog');
  const [note, setNote] = useState('');
  const [isPending, setIsPending] = useState(false);

  async function handleConfirm() {
    setIsPending(true);
    try {
      const res = await withdrawQuotation({
        quotationId,
        note: note.trim() || null,
      });
      if (!res.success) {
        toast.error(res.error.message);
        return;
      }
      toast.success(t('withdrawnToast'));
      onOpenChange(false);
      router.refresh();
    } finally {
      setIsPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="withdraw-quotation-dialog">
        <DialogHeader>
          <div className="flex items-center gap-2 text-destructive">
            <AlertTriangleIcon className="size-5 shrink-0" />
            <DialogTitle>{t('title')}</DialogTitle>
          </div>
          <DialogDescription>
            {t('description', { title: rfqTitle })}
          </DialogDescription>
        </DialogHeader>

        <p className="rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2.5 text-xs leading-relaxed text-foreground">
          {t('warning')}
        </p>

        <div className="space-y-2">
          <Label htmlFor="withdraw-quotation-note">{t('noteLabel')}</Label>
          <Textarea
            id="withdraw-quotation-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={300}
            rows={3}
            placeholder={t('notePlaceholder')}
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
            {t('keepButton')}
          </DialogClose>
          <Button
            type="button"
            variant="destructive"
            disabled={isPending}
            onClick={handleConfirm}
            data-testid="confirm-withdraw-quotation-btn"
            className="min-h-11 gap-1.5 px-4 font-semibold"
          >
            {isPending && <Loader2Icon className="size-4 animate-spin" />}
            <span>{t('confirmButton')}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
