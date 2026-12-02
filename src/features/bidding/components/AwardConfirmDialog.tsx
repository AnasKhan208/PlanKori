'use client';

import { useState, useTransition } from 'react';
import {
  AlertTriangleIcon,
  AwardIcon,
  Loader2Icon,
  PhoneIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { awardEventToBid } from '@/features/bidding/actions';
import type { HostBidComparisonItem } from '@/features/bidding/queries';
import { Link, useRouter } from '@/i18n/navigation';
import {
  calculateMilestoneSchedule,
  formatBdt,
} from '@/lib/utils/currency';
import { EscrowMilestoneStepper } from '@/components/shared/EscrowMilestoneStepper';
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
import { cn } from '@/lib/utils';

interface AwardConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  eventId: string;
  eventTitle: string;
  eventDate: string;
  eventEndDate: string | null;
  biddingDeadline: string;
  hostHasPhone: boolean;
  bid: HostBidComparisonItem | null;
}

export function AwardConfirmDialog({
  open,
  onOpenChange,
  eventId,
  eventTitle,
  eventDate,
  eventEndDate,
  biddingDeadline,
  hostHasPhone,
  bid,
}: AwardConfirmDialogProps) {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations('bidding.comparison.awardDialog');
  const tComp = useTranslations('bidding.comparison');
  const tCommon = useTranslations('common');

  const [isPending, startTransition] = useTransition();
  const [phoneError, setPhoneError] = useState(false);
  const [nowMs] = useState(() => Date.now());

  if (!bid) {
    return null;
  }

  const showPhoneWarning = !hostHasPhone || phoneError;
  const deadlineNotPassed = Date.parse(biddingDeadline) > nowMs;
  const schedule = calculateMilestoneSchedule({
    totalAmount: bid.proposedAmount,
    commissionRatePct: 0,
    eventDate,
    eventEndDate,
  }).map((m) => ({
    ...m,
    status: 'pending' as const,
  }));

  function handleConfirmAward() {
    if (!bid) return;
    startTransition(async () => {
      const res = await awardEventToBid({
        eventId,
        bidId: bid.id,
      });

      if (!res.success) {
        if (res.error.subCode === 'PHONE_REQUIRED') {
          setPhoneError(true);
        }
        toast.error(res.error.message);
        return;
      }

      toast.success(t('awardedToast'));
      onOpenChange(false);
      router.push(`/host/events/${eventId}`);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-2xl"
        data-testid="award-confirm-dialog"
      >
        <DialogHeader>
          <div className="flex items-center gap-2 text-primary">
            <AwardIcon className="size-5 shrink-0" />
            <DialogTitle>{t('title')}</DialogTitle>
          </div>
          <DialogDescription>
            {t('description', {
              eventTitle,
              companyName: bid.company.companyName,
              amount: formatBdt(bid.proposedAmount, {
                locale,
                showDecimals: true,
              }),
            })}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {showPhoneWarning && (
            <Alert
              variant="destructive"
              data-testid="award-dialog-phone-required"
            >
              <PhoneIcon className="size-4" />
              <AlertTitle>{tComp('phoneRequiredTitle')}</AlertTitle>
              <AlertDescription className="space-y-2">
                <p>{tComp('phoneRequiredBody')}</p>
                <Link
                  href="/settings/profile"
                  className={cn(
                    buttonVariants({ variant: 'outline', size: 'sm' }),
                    'min-h-11 px-4 text-xs font-semibold'
                  )}
                >
                  {tComp('goToProfileSettings')}
                </Link>
              </AlertDescription>
            </Alert>
          )}

          {deadlineNotPassed && (
            <Alert data-testid="award-early-deadline-warning">
              <AlertTriangleIcon className="size-4 text-marigold" />
              <AlertDescription>{t('deadlineNotPassedWarning')}</AlertDescription>
            </Alert>
          )}

          <Alert variant="destructive">
            <AlertTriangleIcon className="size-4" />
            <AlertDescription>{t('irreversibleWarning')}</AlertDescription>
          </Alert>

          <div className="space-y-2 rounded-xl border border-border bg-muted/20 p-3.5">
            <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
              {t('scheduleHeading')}
            </h3>
            <EscrowMilestoneStepper
              milestones={schedule}
              perspective="host"
              showDecimals={true}
              showPaymentsNote={false}
            />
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
            {tCommon('cancel')}
          </DialogClose>
          <Button
            type="button"
            data-testid="confirm-award-btn"
            disabled={isPending || showPhoneWarning}
            onClick={handleConfirmAward}
            className="min-h-11 gap-2 px-5 font-semibold"
          >
            {isPending ? (
              <Loader2Icon className="size-4 animate-spin" />
            ) : (
              <AwardIcon className="size-4" />
            )}
            <span>{t('confirmButton')}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
