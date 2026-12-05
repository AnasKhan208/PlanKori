'use client';

import { useState } from 'react';
import { XCircleIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { DeclineRfqDialog } from '@/features/rfq/components/DeclineRfqDialog';
import { WithdrawQuotationDialog } from '@/features/rfq/components/WithdrawQuotationDialog';
import type { RfqListItem } from '@/features/rfq/queries';
import {
  canVendorDeclineRfq,
  canVendorWithdrawQuotation,
} from '@/lib/constants/state-transitions';
import { Button } from '@/components/ui/button';

export function VendorRfqDetailActions({ rfq }: { rfq: RfqListItem }) {
  const t = useTranslations('rfq.vendorDetail');
  const [declineOpen, setDeclineOpen] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);

  const canDecline = canVendorDeclineRfq(rfq.status);
  const canWithdraw =
    rfq.quotation !== null &&
    canVendorWithdrawQuotation(rfq.status, rfq.quotation.status);

  if (!canDecline && !canWithdraw) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      {canDecline && (
        <Button
          type="button"
          variant="outline"
          data-testid="open-decline-rfq-btn"
          onClick={() => setDeclineOpen(true)}
          className="min-h-11 gap-1.5 border-destructive/40 px-4 font-semibold text-destructive hover:bg-destructive/10 hover:text-destructive"
        >
          <XCircleIcon className="size-4" />
          <span>{t('declineRfqButton')}</span>
        </Button>
      )}

      {canWithdraw && rfq.quotation && (
        <Button
          type="button"
          variant="outline"
          data-testid="open-withdraw-quotation-btn"
          onClick={() => setWithdrawOpen(true)}
          className="min-h-11 gap-1.5 border-destructive/40 px-4 font-semibold text-destructive hover:bg-destructive/10 hover:text-destructive"
        >
          <XCircleIcon className="size-4" />
          <span>{t('withdrawQuotationButton')}</span>
        </Button>
      )}

      <DeclineRfqDialog
        rfqId={rfq.id}
        rfqTitle={rfq.title}
        open={declineOpen}
        onOpenChange={setDeclineOpen}
      />

      {rfq.quotation && (
        <WithdrawQuotationDialog
          quotationId={rfq.quotation.id}
          rfqTitle={rfq.title}
          open={withdrawOpen}
          onOpenChange={setWithdrawOpen}
        />
      )}
    </div>
  );
}
