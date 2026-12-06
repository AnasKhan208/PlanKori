'use client';

import { useState } from 'react';
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  CircleDashedIcon,
  ShieldCheckIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  confirmEventCompleted,
  markEventReady,
} from '@/features/bookings/actions';
import { useRouter } from '@/i18n/navigation';
import type { EventCompletionReadiness } from '@/lib/constants/state-transitions';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDateTime } from '@/lib/utils/date';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';

interface EventCompletionPanelProps {
  eventId: string;
  role: 'company' | 'host';
  readiness: EventCompletionReadiness;
  readyForCompletionAt: string | null;
}

export function EventCompletionPanel({
  eventId,
  role,
  readiness,
  readyForCompletionAt,
}: EventCompletionPanelProps) {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations('bookings.completion');
  const [isPending, setIsPending] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!readiness.isEventInProgress) {
    return null;
  }

  const fmt = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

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

  async function handleConfirmCompleted() {
    setErrorMsg(null);
    setIsPending(true);
    try {
      const result = await confirmEventCompleted({ eventId });
      if (!result.success) {
        setErrorMsg(result.error.message);
        toast.error(result.error.message);
        return;
      }
      toast.success(t('confirmedCompletedToast'));
      setConfirmOpen(false);
      router.refresh();
    } finally {
      setIsPending(false);
    }
  }

  const conditions = [
    {
      key: 'datePassed',
      met: readiness.hasEventDatePassed,
      label: t('conditionDatePassed'),
    },
    {
      key: 'bookingsClosed',
      met: readiness.allBookingsClosed,
      label: readiness.allBookingsClosed
        ? t('conditionBookingsClosedMet')
        : t('conditionBookingsClosedUnmet', {
            count: fmt(readiness.openBookingsCount),
          }),
    },
    {
      key: 'readyMarked',
      met: readiness.isReadyMarked,
      label: readyForCompletionAt
        ? t('conditionReadyMarkedMet', {
            datetime: formatDhakaDateTime(readyForCompletionAt, locale),
          })
        : t('conditionReadyMarkedUnmet'),
    },
  ];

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

        <ul className="space-y-2">
          {conditions.map((cond) => (
            <li
              key={cond.key}
              data-testid={`completion-condition-${cond.key}`}
              data-met={cond.met ? 'true' : 'false'}
              className="flex items-center gap-2.5 rounded-xl border border-border bg-muted/25 px-3.5 py-2.5 text-xs sm:text-sm"
            >
              {cond.met ? (
                <CheckCircle2Icon className="size-4 shrink-0 text-emerald-600" />
              ) : (
                <CircleDashedIcon className="size-4 shrink-0 text-muted-foreground" />
              )}
              <span
                className={
                  cond.met
                    ? 'font-semibold text-foreground'
                    : 'text-muted-foreground'
                }
              >
                {cond.label}
              </span>
            </li>
          ))}
        </ul>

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

        {role === 'host' && (
          <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
            <DialogTrigger
              render={
                <Button
                  type="button"
                  disabled={isPending || !readiness.canHostConfirmCompleted}
                  data-testid="open-confirm-event-completed-btn"
                  className="min-h-11 gap-1.5 px-5 font-semibold"
                />
              }
            >
              <CheckCircle2Icon className="size-4" />
              <span>{t('confirmCompletedButton')}</span>
            </DialogTrigger>

            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t('confirmDialogTitle')}</DialogTitle>
                <DialogDescription>{t('confirmDialogDesc')}</DialogDescription>
              </DialogHeader>

              <DialogFooter>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={isPending}
                  onClick={() => setConfirmOpen(false)}
                  className="min-h-11"
                >
                  {t('cancelDialogButton')}
                </Button>
                <Button
                  type="button"
                  disabled={isPending}
                  data-testid="submit-confirm-event-completed-btn"
                  onClick={handleConfirmCompleted}
                  className="min-h-11 font-semibold"
                >
                  {isPending
                    ? t('submittingConfirmButton')
                    : t('confirmCompletedButton')}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </CardContent>
    </Card>
  );
}
