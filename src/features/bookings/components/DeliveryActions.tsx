'use client';

import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  PackageCheckIcon,
  TruckIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import {
  confirmBookingCompleted,
  markDelivered,
  startDelivery,
} from '@/features/bookings/actions';
import { CancelBookingDialog } from '@/features/bookings/components/CancelBookingDialog';
import {
  createMarkDeliveredSchema,
  type MarkDeliveredInput,
} from '@/features/bookings/schemas';
import { useRouter } from '@/i18n/navigation';
import type { BookingStatus } from '@/lib/supabase/database.types';
import { addDaysToDhakaDate, formatDhakaDate } from '@/lib/utils/date';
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

interface DeliveryActionsProps {
  bookingId: string;
  bookingReference: string;
  perspective: 'company' | 'vendor';
  status: BookingStatus;
  serviceDate: string;
  canStartDeliveryWindow: boolean;
  hasDisputedMilestone: boolean;
}

export function DeliveryActions({
  bookingId,
  bookingReference,
  perspective,
  status,
  serviceDate,
  canStartDeliveryWindow,
  hasDisputedMilestone,
}: DeliveryActionsProps) {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations('bookings.deliveryActions');
  const tVal = useTranslations('bookings.validation');

  const [isPending, setIsPending] = useState(false);
  const [deliverOpen, setDeliverOpen] = useState(false);
  const [confirmCompleteOpen, setConfirmCompleteOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const deliverSchema = createMarkDeliveredSchema({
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

  const deliverForm = useForm({
    resolver: zodResolver(deliverSchema),
    defaultValues: {
      bookingId,
      note: '',
    },
  });

  const windowOpenDate = formatDhakaDate(
    addDaysToDhakaDate(serviceDate, -1),
    locale
  );

  async function handleStartDelivery() {
    setActionError(null);
    setIsPending(true);
    try {
      const result = await startDelivery({ bookingId });
      if (!result.success) {
        setActionError(result.error.message);
        toast.error(result.error.message);
        return;
      }
      toast.success(t('startedDeliveryToast'));
      router.refresh();
    } finally {
      setIsPending(false);
    }
  }

  async function handleMarkDelivered(values: MarkDeliveredInput) {
    setActionError(null);
    setIsPending(true);
    try {
      const result = await markDelivered(values);
      if (!result.success) {
        setActionError(result.error.message);
        toast.error(result.error.message);
        return;
      }
      toast.success(t('markedDeliveredToast'));
      setDeliverOpen(false);
      deliverForm.reset({ bookingId, note: '' });
      router.refresh();
    } finally {
      setIsPending(false);
    }
  }

  async function handleConfirmCompleted() {
    setActionError(null);
    setIsPending(true);
    try {
      const result = await confirmBookingCompleted({ bookingId });
      if (!result.success) {
        setActionError(result.error.message);
        toast.error(result.error.message);
        return;
      }
      toast.success(t('confirmedCompletedToast'));
      setConfirmCompleteOpen(false);
      router.refresh();
    } finally {
      setIsPending(false);
    }
  }

  return (
    <div data-testid="booking-delivery-actions" className="space-y-3">
      {actionError && (
        <Alert variant="destructive" data-testid="booking-action-error">
          <AlertTriangleIcon className="size-4" />
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      )}

      <div className="flex flex-wrap items-center gap-2.5">
        {perspective === 'vendor' && status === 'confirmed' && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              disabled={isPending || !canStartDeliveryWindow}
              onClick={handleStartDelivery}
              data-testid="start-delivery-btn"
              className="min-h-11 gap-1.5 font-semibold"
            >
              <TruckIcon className="size-4" />
              <span>{t('startDeliveryButton')}</span>
            </Button>
            {!canStartDeliveryWindow && (
              <span
                data-testid="start-delivery-window-reason"
                className="text-xs text-muted-foreground"
              >
                {t('startDeliveryWindowHint', { date: windowOpenDate })}
              </span>
            )}
          </div>
        )}

        {perspective === 'vendor' && status === 'in_delivery' && (
          <Dialog open={deliverOpen} onOpenChange={setDeliverOpen}>
            <DialogTrigger
              render={
                <Button
                  type="button"
                  data-testid="open-mark-delivered-btn"
                  className="min-h-11 gap-1.5 font-semibold"
                />
              }
            >
              <PackageCheckIcon className="size-4" />
              <span>{t('markDeliveredButton')}</span>
            </DialogTrigger>

            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t('deliverDialogTitle')}</DialogTitle>
                <DialogDescription>{t('deliverDialogDesc')}</DialogDescription>
              </DialogHeader>

              <form
                onSubmit={deliverForm.handleSubmit(handleMarkDelivered)}
                className="space-y-4"
                noValidate
              >
                <div className="space-y-1.5">
                  <Label htmlFor={`deliver-note-${bookingId}`}>
                    {t('deliveryNoteLabel')}
                  </Label>
                  <Textarea
                    id={`deliver-note-${bookingId}`}
                    rows={3}
                    data-testid="delivery-note-input"
                    placeholder={t('deliveryNotePlaceholder')}
                    {...deliverForm.register('note')}
                  />
                  {deliverForm.formState.errors.note && (
                    <p className="text-xs font-medium text-destructive">
                      {deliverForm.formState.errors.note.message}
                    </p>
                  )}
                </div>

                <DialogFooter>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={isPending}
                    onClick={() => setDeliverOpen(false)}
                    className="min-h-11"
                  >
                    {t('cancelDialogButton')}
                  </Button>
                  <Button
                    type="submit"
                    disabled={isPending}
                    data-testid="submit-mark-delivered-btn"
                    className="min-h-11"
                  >
                    {isPending
                      ? t('submittingDelivered')
                      : t('confirmDeliveredButton')}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        )}

        {perspective === 'company' && status === 'delivered' && (
          <Dialog
            open={confirmCompleteOpen}
            onOpenChange={setConfirmCompleteOpen}
          >
            <DialogTrigger
              render={
                <Button
                  type="button"
                  disabled={isPending || hasDisputedMilestone}
                  data-testid="open-confirm-booking-completed-btn"
                  className="min-h-11 gap-1.5 font-semibold"
                />
              }
            >
              <CheckCircle2Icon className="size-4" />
              <span>{t('confirmCompletedButton')}</span>
            </DialogTrigger>

            <DialogContent>
              <DialogHeader>
                <DialogTitle>
                  {t('confirmCompleteDialogTitle', { ref: bookingReference })}
                </DialogTitle>
                <DialogDescription>
                  {t('confirmCompleteDialogDesc')}
                </DialogDescription>
              </DialogHeader>

              <DialogFooter>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={isPending}
                  onClick={() => setConfirmCompleteOpen(false)}
                  className="min-h-11"
                >
                  {t('cancelDialogButton')}
                </Button>
                <Button
                  type="button"
                  disabled={isPending}
                  data-testid="submit-confirm-booking-completed-btn"
                  onClick={handleConfirmCompleted}
                  className="min-h-11"
                >
                  {isPending
                    ? t('submittingCompleted')
                    : t('confirmCompletedButton')}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}

        {perspective === 'company' &&
          status === 'delivered' &&
          hasDisputedMilestone && (
            <span className="text-xs font-medium text-destructive">
              {t('disputedMilestoneBlocked')}
            </span>
          )}

        <CancelBookingDialog
          bookingId={bookingId}
          bookingReference={bookingReference}
          status={status}
        />
      </div>
    </div>
  );
}
