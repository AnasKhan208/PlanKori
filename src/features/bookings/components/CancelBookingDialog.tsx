'use client';

import { useState } from 'react';
import { InfoIcon, XCircleIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { CancellationDialog } from '@/features/payments/components/CancellationDialog';
import { evaluateCancellationEligibility } from '@/lib/payments/helpers';
import type { BookingStatus, MilestoneStatus } from '@/lib/supabase/database.types';
import { Button } from '@/components/ui/button';

interface CancelBookingDialogProps {
  bookingId: string;
  bookingReference: string;
  perspective: 'company' | 'vendor';
  status: BookingStatus;
  serviceDate: string;
  milestoneStatuses?: readonly MilestoneStatus[];
}

export function CancelBookingDialog({
  bookingId,
  bookingReference,
  perspective,
  status,
  serviceDate,
  milestoneStatuses = [],
}: CancelBookingDialogProps) {
  const t = useTranslations('bookings.cancelDialog');
  const tBlocks = useTranslations('cancellation.blocked');
  const [open, setOpen] = useState(false);

  const canShowArea =
    status === 'pending_advance' ||
    status === 'confirmed' ||
    status === 'in_delivery' ||
    status === 'delivered';

  if (!canShowArea) {
    return null;
  }

  const eligibility = evaluateCancellationEligibility({
    targetType: 'booking',
    actorRole: perspective,
    status,
    targetDateYmd: serviceDate,
    milestoneStatuses,
  });

  if (!eligibility.canCancel) {
    const first = eligibility.blockedReasons[0];
    let reasonText = tBlocks('invalidStatus');
    if (first === 'on_or_after_target_date') {
      reasonText = tBlocks('onOrAfterTargetDate');
    } else if (first === 'pending_release') {
      reasonText = tBlocks('pendingRelease');
    } else if (first === 'disputed_milestone') {
      reasonText = tBlocks('disputedMilestone');
    } else if (status === 'delivered') {
      reasonText = tBlocks('deliveredBookingBlocked');
    } else if (status === 'in_delivery' && perspective === 'company') {
      reasonText = tBlocks('inDeliveryCompanyBlocked');
    }

    return (
      <span
        data-testid="cancel-booking-blocked-reason"
        className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
      >
        <InfoIcon className="size-3.5 shrink-0" />
        <span>{reasonText}</span>
      </span>
    );
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        data-testid="open-cancel-booking-dialog"
        onClick={() => setOpen(true)}
        className="min-h-11 gap-1.5 border-destructive/40 text-destructive hover:bg-destructive/10"
      >
        <XCircleIcon className="size-4" />
        <span>{t('triggerButton')}</span>
      </Button>

      <CancellationDialog
        open={open}
        onOpenChange={setOpen}
        targetType="booking"
        targetId={bookingId}
        targetLabel={bookingReference}
      />
    </>
  );
}
