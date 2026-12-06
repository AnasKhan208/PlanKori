'use client';

import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangleIcon, XCircleIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { cancelBooking } from '@/features/bookings/actions';
import {
  createCancelBookingSchema,
  type CancelBookingInput,
} from '@/features/bookings/schemas';
import { useRouter } from '@/i18n/navigation';
import type { BookingStatus } from '@/lib/supabase/database.types';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

interface CancelBookingDialogProps {
  bookingId: string;
  bookingReference: string;
  status: BookingStatus;
}

export function CancelBookingDialog({
  bookingId,
  bookingReference,
  status,
}: CancelBookingDialogProps) {
  const router = useRouter();
  const t = useTranslations('bookings.cancelDialog');
  const tVal = useTranslations('bookings.validation');
  const [open, setOpen] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const canShowButton =
    status === 'pending_advance' ||
    status === 'confirmed' ||
    status === 'in_delivery' ||
    status === 'delivered';
  const isFundedBlocked = status !== 'pending_advance';

  const schema = createCancelBookingSchema({
    bookingRequired: tVal('bookingRequired'),
    eventRequired: tVal('eventRequired'),
    taskRequired: tVal('taskRequired'),
    titleMin: tVal('titleMin'),
    titleMax: tVal('titleMax'),
    descriptionMax: tVal('descriptionMax'),
    dueAtInvalid: tVal('dueAtInvalid'),
    taskStatusInvalid: tVal('taskStatusInvalid'),
    taskNoteMax: tVal('taskNoteMax'),
    taskIdsRequired: tVal('taskIdsRequired'),
    deliveryNoteMax: tVal('deliveryNoteMax'),
    cancellationReasonMin: tVal('cancellationReasonMin'),
    cancellationReasonMax: tVal('cancellationReasonMax'),
  });

  const form = useForm<CancelBookingInput>({
    resolver: zodResolver(schema),
    defaultValues: {
      bookingId,
      reason: '',
    },
  });

  if (!canShowButton) {
    return null;
  }

  async function onSubmit(values: CancelBookingInput) {
    if (isFundedBlocked) return;
    setServerError(null);
    setIsPending(true);
    try {
      const result = await cancelBooking(values);
      if (!result.success) {
        setServerError(result.error.message);
        toast.error(result.error.message);
        return;
      }

      toast.success(t('cancelledToast'));
      setOpen(false);
      form.reset({ bookingId, reason: '' });
      router.refresh();
    } finally {
      setIsPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button
            type="button"
            variant="outline"
            data-testid="open-cancel-booking-dialog"
            className="min-h-11 gap-1.5 border-destructive/40 text-destructive hover:bg-destructive/10"
          />
        }
      >
        <XCircleIcon className="size-4" />
        <span>{t('triggerButton')}</span>
      </DialogTrigger>

      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('title', { ref: bookingReference })}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>

        {status !== 'pending_advance' && (
          <Alert variant="destructive" data-testid="cancel-funded-s11-notice">
            <AlertTriangleIcon className="size-4" />
            <AlertDescription>{t('fundedS11Notice')}</AlertDescription>
          </Alert>
        )}

        {serverError && (
          <Alert variant="destructive" data-testid="cancel-booking-error">
            <AlertTriangleIcon className="size-4" />
            <AlertDescription>{serverError}</AlertDescription>
          </Alert>
        )}

        <form
          onSubmit={form.handleSubmit(onSubmit)}
          className="space-y-4"
          noValidate
        >
          <div className="space-y-1.5">
            <Label htmlFor={`cancel-reason-${bookingId}`}>
              {t('reasonLabel')}
            </Label>
            <Textarea
              id={`cancel-reason-${bookingId}`}
              rows={3}
              disabled={isPending || isFundedBlocked}
              data-testid="cancel-booking-reason"
              placeholder={t('reasonPlaceholder')}
              {...form.register('reason')}
            />
            {form.formState.errors.reason && (
              <p className="text-xs font-medium text-destructive">
                {form.formState.errors.reason.message}
              </p>
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={isPending}
              onClick={() => setOpen(false)}
              className="min-h-11"
            >
              {t('keepButton')}
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={isPending || isFundedBlocked}
              data-testid="confirm-cancel-booking-btn"
              className="min-h-11"
            >
              {isPending ? t('submittingButton') : t('confirmButton')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
