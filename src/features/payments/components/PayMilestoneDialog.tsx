'use client';

import { useState } from 'react';
import { AlertCircleIcon, ShieldCheckIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { initiateMilestonePayment } from '@/features/payments/actions';
import { GatewayButton } from '@/features/payments/components/GatewayButton';
import type {
  AvailableGateways,
  CheckoutGateway,
} from '@/lib/payments/helpers';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { Alert, AlertDescription } from '@/components/ui/alert';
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

export interface PayMilestoneTarget {
  id: string;
  title: string;
  sequenceOrder: number;
  grossAmount: number;
  track: 'host_to_company' | 'company_to_vendor';
}

interface PayMilestoneDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  milestone: PayMilestoneTarget | null;
  availableGateways: AvailableGateways;
}

export function PayMilestoneDialog({
  open,
  onOpenChange,
  milestone,
  availableGateways,
}: PayMilestoneDialogProps) {
  const t = useTranslations('payments.dialog');
  const tCommon = useTranslations('common');
  const [loadingGateway, setLoadingGateway] = useState<CheckoutGateway | null>(
    null
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!milestone) {
    return null;
  }

  const enabledList: CheckoutGateway[] = [];
  if (availableGateways.sslcommerz) enabledList.push('sslcommerz');
  if (availableGateways.bkash) enabledList.push('bkash');

  async function handlePay(gateway: CheckoutGateway) {
    if (!milestone || loadingGateway) return;
    setErrorMsg(null);
    setLoadingGateway(gateway);
    try {
      const res = await initiateMilestonePayment({
        milestoneId: milestone.id,
        gateway,
      });
      if (!res.success) {
        setErrorMsg(res.error.message);
        setLoadingGateway(null);
        return;
      }
      window.location.assign(res.data.checkoutUrl);
    } catch {
      setErrorMsg(t('unexpectedError'));
      setLoadingGateway(null);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!loadingGateway) {
          setErrorMsg(null);
          onOpenChange(next);
        }
      }}
    >
      <DialogContent
        data-testid="pay-milestone-dialog"
        className="max-w-md"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-extrabold">
            <ShieldCheckIcon className="size-5 text-primary" />
            <span>{t('title')}</span>
          </DialogTitle>
          <DialogDescription>{milestone.title}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex items-center justify-between rounded-xl border border-primary/25 bg-primary/5 px-4 py-3">
            <span className="text-xs font-semibold text-muted-foreground sm:text-sm">
              {t('amountLabel')}
            </span>
            <CurrencyDisplay
              amount={milestone.grossAmount}
              showDecimals={true}
              data-testid="pay-dialog-amount"
              className="text-xl font-extrabold text-primary"
            />
          </div>

          <p className="rounded-lg border border-border bg-muted/35 px-3.5 py-2.5 text-xs text-muted-foreground">
            {milestone.track === 'host_to_company'
              ? t('hostEscrowNote')
              : milestone.sequenceOrder === 1
                ? t('vendorAdvanceNote')
                : t('vendorEscrowNote')}
          </p>

          {errorMsg && (
            <Alert variant="destructive" data-testid="pay-dialog-error">
              <AlertCircleIcon className="size-4" />
              <AlertDescription className="text-xs">{errorMsg}</AlertDescription>
            </Alert>
          )}

          {enabledList.length === 0 ? (
            <Alert data-testid="no-gateways-alert">
              <AlertDescription className="text-xs">
                {t('noGatewaysAvailable')}
              </AlertDescription>
            </Alert>
          ) : (
            <div className="space-y-2.5">
              <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                {t('chooseGatewayLabel')}
              </p>
              {enabledList.map((gw) => (
                <GatewayButton
                  key={gw}
                  gateway={gw}
                  loading={loadingGateway === gw}
                  disabled={loadingGateway !== null}
                  onClick={() => void handlePay(gw)}
                  data-testid={`pay-dialog-gateway-${gw}`}
                />
              ))}
            </div>
          )}
        </div>

        <DialogFooter>
          <DialogClose
            render={
              <Button
                type="button"
                variant="outline"
                disabled={loadingGateway !== null}
                className="min-h-11 w-full sm:w-auto"
              />
            }
          >
            {tCommon('cancel')}
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
