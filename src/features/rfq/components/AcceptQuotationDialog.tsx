'use client';

import { useMemo, useState } from 'react';
import { AlertTriangleIcon, CheckCircle2Icon, Loader2Icon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { acceptQuotation } from '@/features/rfq/actions';
import { useRouter } from '@/i18n/navigation';
import { calculateMilestoneSchedule } from '@/lib/utils/currency';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { EscrowMilestoneStepper } from '@/components/shared/EscrowMilestoneStepper';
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

interface AcceptQuotationDialogProps {
  quotationId: string;
  vendorName: string;
  quotedAmount: number;
  commissionRatePct: number;
  serviceDate: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AcceptQuotationDialog({
  quotationId,
  vendorName,
  quotedAmount,
  commissionRatePct,
  serviceDate,
  open,
  onOpenChange,
}: AcceptQuotationDialogProps) {
  const router = useRouter();
  const t = useTranslations('rfq.acceptDialog');
  const [isPending, setIsPending] = useState(false);

  const schedulePreview = useMemo(() => {
    try {
      return calculateMilestoneSchedule({
        totalAmount: quotedAmount,
        commissionRatePct,
        eventDate: serviceDate,
      }).map((m) => ({
        ...m,
        status: 'pending' as const,
      }));
    } catch {
      return [];
    }
  }, [quotedAmount, commissionRatePct, serviceDate]);

  async function handleConfirm() {
    setIsPending(true);
    try {
      const res = await acceptQuotation({ quotationId });
      if (!res.success) {
        toast.error(res.error.message);
        return;
      }
      toast.success(
        t('acceptedToast', { ref: res.data.bookingReference })
      );
      onOpenChange(false);
      router.refresh();
    } finally {
      setIsPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[90vh] max-w-2xl overflow-y-auto"
        data-testid="accept-quotation-dialog"
      >
        <DialogHeader>
          <div className="flex items-center gap-2 text-primary">
            <CheckCircle2Icon className="size-5 shrink-0" />
            <DialogTitle>{t('title')}</DialogTitle>
          </div>
          <DialogDescription>
            {t('description', { vendor: vendorName })}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/25 bg-primary/5 p-3.5">
            <span className="text-xs font-semibold text-foreground sm:text-sm">
              {t('agreedTotalLabel')}
            </span>
            <CurrencyDisplay
              amount={quotedAmount}
              showDecimals={true}
              className="text-lg font-extrabold text-primary"
            />
          </div>

          <div className="space-y-2">
            <p className="text-xs font-bold tracking-wide text-foreground uppercase">
              {t('scheduleHeading')}
            </p>
            <EscrowMilestoneStepper
              milestones={schedulePreview}
              perspective="company"
              showDecimals={true}
              showPaymentsNote={false}
            />
          </div>

          <div className="flex items-start gap-2 rounded-xl border border-marigold/40 bg-marigold-tint/45 px-3.5 py-2.5 text-xs leading-relaxed text-foreground">
            <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-marigold" />
            <span>{t('irreversibleWarning')}</span>
          </div>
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
            {t('cancelButton')}
          </DialogClose>
          <Button
            type="button"
            disabled={isPending}
            onClick={handleConfirm}
            data-testid="confirm-accept-quotation-btn"
            className="min-h-11 gap-1.5 px-5 font-semibold"
          >
            {isPending && <Loader2Icon className="size-4 animate-spin" />}
            <span>{t('confirmButton')}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
