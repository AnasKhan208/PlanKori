'use client';

import { useState } from 'react';
import { ShieldCheckIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { ContactsUnlockedNotice } from '@/features/payments/components/ContactsUnlockedNotice';
import {
  MilestoneCard,
  type MilestoneCardData,
} from '@/features/payments/components/MilestoneCard';
import { PayMilestoneDialog } from '@/features/payments/components/PayMilestoneDialog';
import {
  getMilestonePayEligibility,
  type AvailableGateways,
} from '@/lib/payments/helpers';
import { cn } from '@/lib/utils';

interface MilestoneScheduleListProps {
  milestones: readonly MilestoneCardData[];
  perspective: 'host' | 'company' | 'vendor';
  track: 'host_to_company' | 'company_to_vendor';
  contractFundable: boolean;
  availableGateways?: AvailableGateways;
  conversationId?: string | null;
  className?: string;
}

export function MilestoneScheduleList({
  milestones,
  perspective,
  track,
  contractFundable,
  availableGateways = { sslcommerz: false, bkash: false },
  conversationId,
  className,
}: MilestoneScheduleListProps) {
  const tEscrow = useTranslations('bidding.escrow');
  const tPay = useTranslations('payments.milestones');
  const [selectedMilestone, setSelectedMilestone] =
    useState<MilestoneCardData | null>(null);

  const sorted = [...milestones].sort(
    (a, b) => a.sequenceOrder - b.sequenceOrder
  );

  const isPayer =
    (track === 'host_to_company' && perspective === 'host') ||
    (track === 'company_to_vendor' && perspective === 'company');

  const showCommission = !isPayer;

  const advanceFunded = sorted.some(
    (m) =>
      m.sequenceOrder === 1 &&
      (m.status === 'funded' ||
        m.status === 'release_requested' ||
        m.status === 'approved_for_release' ||
        m.status === 'released')
  );

  return (
    <div
      data-testid={`milestone-schedule-${perspective}`}
      className={cn('space-y-4', className)}
    >
      {perspective === 'host' && (
        <div
          data-testid="host-escrow-protection-banner"
          className="flex items-start gap-2 rounded-xl border border-primary/25 bg-primary/5 px-3.5 py-2.5 text-xs text-foreground"
        >
          <ShieldCheckIcon className="mt-0.5 size-4 shrink-0 text-primary" />
          <div className="space-y-0.5">
            <p className="font-bold">{tEscrow('hostFeeNote')}</p>
            <p className="text-muted-foreground">{tPay('hostEscrowProtectionDesc')}</p>
          </div>
        </div>
      )}

      {advanceFunded && (
        <ContactsUnlockedNotice track={track} conversationId={conversationId} />
      )}

      <div className="grid gap-3 md:grid-cols-3">
        {sorted.map((m) => (
          <div
            key={m.id}
            data-testid={`milestone-step-${m.sequenceOrder}`}
            className="flex flex-col"
          >
            <MilestoneCard
              milestone={m}
              perspective={perspective}
              showCommission={showCommission}
              isPayer={isPayer}
              eligibility={getMilestonePayEligibility(m, sorted, contractFundable)}
              onPayClick={(target) => setSelectedMilestone(target)}
            />
          </div>
        ))}
      </div>

      {isPayer && (
        <PayMilestoneDialog
          open={selectedMilestone !== null}
          onOpenChange={(open) => {
            if (!open) setSelectedMilestone(null);
          }}
          milestone={selectedMilestone}
          availableGateways={availableGateways}
        />
      )}
    </div>
  );
}
