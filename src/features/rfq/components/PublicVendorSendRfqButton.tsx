'use client';

import { useState } from 'react';
import { SendIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  SendRfqSheet,
  type SendRfqTargetVendor,
} from '@/features/rfq/components/SendRfqSheet';
import type { PublicVendorRfqEligibilityData } from '@/features/rfq/queries';
import { Button } from '@/components/ui/button';

interface PublicVendorSendRfqButtonProps {
  vendor: SendRfqTargetVendor;
  eligibility: PublicVendorRfqEligibilityData;
}

export function PublicVendorSendRfqButton({
  vendor,
  eligibility,
}: PublicVendorSendRfqButtonProps) {
  const t = useTranslations('rfq.publicVendorCta');
  const [open, setOpen] = useState(false);

  if (!eligibility.vendorAcceptsRfqs) {
    return (
      <div className="space-y-1.5">
        <Button
          type="button"
          disabled
          data-testid="public-vendor-send-rfq-btn"
          className="min-h-11 gap-1.5 px-5 font-semibold"
        >
          <SendIcon className="size-4" />
          <span>{t('buttonLabel')}</span>
        </Button>
        <p
          data-testid="public-vendor-not-accepting-note"
          className="text-xs text-muted-foreground"
        >
          {t('vendorNotAcceptingNote')}
        </p>
      </div>
    );
  }

  return (
    <>
      <Button
        type="button"
        data-testid="public-vendor-send-rfq-btn"
        onClick={() => setOpen(true)}
        className="min-h-11 gap-1.5 px-5 font-semibold"
      >
        <SendIcon className="size-4" />
        <span>{t('buttonLabel')}</span>
      </Button>

      <SendRfqSheet
        open={open}
        onOpenChange={setOpen}
        events={eligibility.events}
        vendor={vendor}
        categories={eligibility.categories}
        quota={eligibility.quota}
        initialServices={eligibility.vendorServices}
        initialAvailability={eligibility.vendorAvailability}
      />
    </>
  );
}
