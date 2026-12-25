'use client';

import { useState } from 'react';
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  ShieldCheckIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { markEventReady } from '@/features/bookings/actions';
import { ApproveReleaseDialog } from '@/features/payments/components/ApproveReleaseDialog';
import { CompletionConditionsList } from '@/features/payments/components/CompletionConditionsList';
import type { MilestoneCardData } from '@/features/payments/components/MilestoneCard';
import { useRouter } from '@/i18n/navigation';
import type { EventCompletionReadiness } from '@/lib/constants/state-transitions';
import type { PayoutMode } from '@/lib/payments/helpers';

interface EventCompletionPanelProps {
  eventId: string;
  role: 'company' | 'host';
  readiness: EventCompletionReadiness;
  readyForCompletionAt: string | null;
  finalMilestone?: MilestoneCardData | null;
  payoutMode?: PayoutMode;
}

export function EventCompletionPanel({
  eventId,
  role,
  readiness,
  readyForCompletionAt,
  finalMilestone = null,
  payoutMode = 'sandbox_auto',
}: EventCompletionPanelProps) {
  const router = useRouter();
  const t = useTranslations('bookings.completion');
  const tRel = useTranslations('payments.release');
  const [isPending, setIsPending] = useState(false);
  const [approveOpen, setApproveOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!readiness.isEventInProgress) {
    return null;
  }

  async function handleMarkReady() {
    setErrorMsg(null);
    setIsPending(true);
    try {
      const result = await markEventReady({ eventId });
      if (!result.success) {
        setErrorMsg(result.error.message);
        toast.error(result.error.message);
        return;
      }
      toast.success(t('markedReadyToast'));
      router.refresh();
    } finally {
      setIsPending(false);
    }
  }

  return (
    <Card
      data-testid="event-completion-panel"
      className="border-primary/30 bg-card shadow-xs"
    >
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base font-bold sm:text-lg">
          <ShieldCheckIcon className="size-5 text-primary" />
          <span>{t('title')}</span>
        </CardTitle>
        <CardDescription>
          {role === 'company' ? t('companyDesc') : t('hostDesc')}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {errorMsg && (
          <Alert variant="destructive" data-testid="completion-error-alert">
            <AlertTriangleIcon className="size-4" />
            <AlertDescription>{errorMsg}</AlertDescription>
          </Alert>
        )}

        <CompletionConditionsList
          readiness={readiness}
          readyForCompletionAt={readyForCompletionAt}
        />

        {role === 'company' && (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              disabled={isPending || !readiness.canCompanyMarkReady}
              onClick={handleMarkReady}
              data-testid="mark-event-ready-btn"
              className="min-h-11 gap-1.5 px-5 font-semibold"
            >
              <CheckCircle2Icon className="size-4" />
              <span>
                {readiness.isReadyMarked
                  ? t('alreadyMarkedReadyButton')
                  : t('markReadyButton')}
              </span>
            </Button>
          </div>
        )}

        {role === 'host' &&
          finalMilestone &&
          finalMilestone.status === 'release_requested' && (
            <>
              <Button
                type="button"
                disabled={isPending || !readiness.canHostApproveFinalAndComplete}
                onClick={() => setApproveOpen(true)}
                data-testid="panel-approve-final-btn"
                className="min-h-11 gap-1.5 px-5 font-semibold"
              >
                <CheckCircle2Icon className="size-4" />
                <span>{tRel('approveTrack1FinalButton')}</span>
              </Button>

              <ApproveReleaseDialog
                open={approveOpen}
                onOpenChange={setApproveOpen}
                milestone={finalMilestone}
                showCommission={false}
                payoutMode={payoutMode}
              />
            </>
          )}
      </CardContent>
    </Card>
  );
}
