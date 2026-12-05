'use client';

import { useState } from 'react';
import { CheckCircle2Icon, InfoIcon, XCircleIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AcceptQuotationDialog } from '@/features/rfq/components/AcceptQuotationDialog';
import { CancelRfqDialog } from '@/features/rfq/components/CancelRfqDialog';
import { CounterOfferForm } from '@/features/rfq/components/CounterOfferForm';
import type { RfqListItem } from '@/features/rfq/queries';
import {
  canCompanyAcceptQuotation,
  canCompanyCancelRfq,
  canCompanyCounterQuotation,
  isQuotationDerivedExpired,
  MAX_QUOTATION_REVISIONS,
} from '@/lib/constants/state-transitions';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

interface CompanyRfqDetailActionsProps {
  rfq: RfqListItem;
  commissionRatePct: number;
}

export function CompanyRfqDetailActions({
  rfq,
  commissionRatePct,
}: CompanyRfqDetailActionsProps) {
  const t = useTranslations('rfq.companyDetail');
  const [acceptOpen, setAcceptOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);

  const quotation = rfq.quotation;
  const canCancel = canCompanyCancelRfq(rfq.status);
  const canAccept =
    quotation !== null &&
    canCompanyAcceptQuotation(
      rfq.status,
      quotation.status,
      quotation.validUntil
    );
  const canCounter =
    quotation !== null &&
    canCompanyCounterQuotation(
      rfq.status,
      quotation.status,
      quotation.revisionNumber,
      quotation.validUntil
    );

  const quoteExpired =
    quotation !== null &&
    isQuotationDerivedExpired(quotation.status, quotation.validUntil);
  const roundLimitReached =
    quotation !== null &&
    quotation.revisionNumber >= MAX_QUOTATION_REVISIONS &&
    (quotation.status === 'submitted' ||
      quotation.status === 'revised_by_vendor');

  return (
    <div className="space-y-4">
      {quoteExpired && (
        <Alert
          data-testid="quotation-expired-alert"
          className="border-destructive/30 bg-destructive/5"
        >
          <InfoIcon className="size-4 text-destructive" />
          <AlertDescription className="text-xs font-medium text-foreground">
            {t('quotationExpiredHint')}
          </AlertDescription>
        </Alert>
      )}

      {roundLimitReached && !quoteExpired && (
        <Alert
          data-testid="round-limit-alert"
          className="border-marigold/40 bg-marigold-tint/40"
        >
          <InfoIcon className="size-4 text-marigold" />
          <AlertDescription className="text-xs font-medium text-foreground">
            {t('roundLimitHint')}
          </AlertDescription>
        </Alert>
      )}

      {quotation && canCounter && (
        <CounterOfferForm
          quotationId={quotation.id}
          currentAmount={quotation.quotedAmount}
        />
      )}

      {(canAccept || canCancel || quoteExpired) && (
        <div className="flex flex-wrap items-center gap-3">
          {(canAccept || quoteExpired) && quotation && (
            <Button
              type="button"
              disabled={!canAccept}
              data-testid="open-accept-quotation-btn"
              onClick={() => setAcceptOpen(true)}
              className="min-h-11 gap-1.5 px-5 font-semibold"
            >
              <CheckCircle2Icon className="size-4" />
              <span>{t('acceptQuotationButton')}</span>
            </Button>
          )}

          {canCancel && (
            <Button
              type="button"
              variant="outline"
              data-testid="open-cancel-rfq-btn"
              onClick={() => setCancelOpen(true)}
              className="min-h-11 gap-1.5 border-destructive/40 px-4 font-semibold text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <XCircleIcon className="size-4" />
              <span>{t('cancelRfqButton')}</span>
            </Button>
          )}
        </div>
      )}

      {quotation && (
        <AcceptQuotationDialog
          quotationId={quotation.id}
          vendorName={rfq.vendor?.businessName ?? ''}
          quotedAmount={quotation.quotedAmount}
          commissionRatePct={commissionRatePct}
          serviceDate={rfq.serviceDate}
          open={acceptOpen}
          onOpenChange={setAcceptOpen}
        />
      )}

      <CancelRfqDialog
        rfqId={rfq.id}
        rfqTitle={rfq.title}
        hasQuotation={quotation !== null}
        open={cancelOpen}
        onOpenChange={setCancelOpen}
      />
    </div>
  );
}
