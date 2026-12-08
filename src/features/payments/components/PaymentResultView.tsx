'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { PaymentStatusPanel } from '@/features/payments/components/PaymentStatusPanel';
import type { PaymentResultData } from '@/features/payments/queries';
import { useRouter } from '@/i18n/navigation';
import { mapPaymentResultState } from '@/lib/payments/helpers';
import type { PaymentStatus } from '@/lib/supabase/database.types';

interface PaymentResultViewProps {
  initialResult: PaymentResultData;
}

const POLL_INTERVAL_MS = 3_000;
const MAX_POLL_DURATION_MS = 30_000;

export function PaymentResultView({ initialResult }: PaymentResultViewProps) {
  const router = useRouter();
  const [status, setStatus] = useState<PaymentStatus>(initialResult.status);
  const [timedOut, setTimedOut] = useState(false);
  const [reconciled, setReconciled] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const reconciledOnceRef = useRef(false);

  const runReconcile = useCallback(async () => {
    setReconciling(true);
    try {
      const res = await fetch('/api/payments/reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paymentReference: initialResult.paymentReference,
        }),
        cache: 'no-store',
      });
      if (res.ok) {
        const body = (await res.json()) as { status?: PaymentStatus };
        if (body.status) {
          setStatus(body.status);
          if (body.status !== 'initiated' && body.status !== 'processing') {
            router.refresh();
          }
        }
      }
    } finally {
      setReconciled(true);
      setReconciling(false);
    }
  }, [initialResult.paymentReference, router]);

  useEffect(() => {
    if (status !== 'initiated' && status !== 'processing') {
      return;
    }

    const startedAt = Date.now();
    let cancelled = false;

    const timer = setInterval(async () => {
      if (cancelled) return;

      try {
        const res = await fetch(
          `/api/payments/status?ref=${encodeURIComponent(
            initialResult.paymentReference
          )}`,
          { cache: 'no-store' }
        );
        if (res.ok) {
          const body = (await res.json()) as { status?: PaymentStatus };
          if (
            body.status &&
            body.status !== 'initiated' &&
            body.status !== 'processing'
          ) {
            clearInterval(timer);
            setStatus(body.status);
            router.refresh();
            return;
          }
        }
      } catch {
        // Ignore transient poll error and keep polling until timeout
      }

      if (Date.now() - startedAt >= MAX_POLL_DURATION_MS) {
        clearInterval(timer);
        setTimedOut(true);
        if (!reconciledOnceRef.current) {
          reconciledOnceRef.current = true;
          void runReconcile();
        }
      }
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [initialResult.paymentReference, router, runReconcile, status]);

  const displayState = mapPaymentResultState({
    status,
    timedOut,
    reconciled,
    hasLateConflictRefund: initialResult.hasLateConflictRefund,
  });

  return (
    <PaymentStatusPanel
      result={{ ...initialResult, status }}
      displayState={displayState}
      onManualReconcile={() => void runReconcile()}
      reconciling={reconciling}
    />
  );
}
