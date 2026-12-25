'use client';

import { useState } from 'react';
import { ShieldCheckIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { ApproveReleaseDialog } from '@/features/payments/components/ApproveReleaseDialog';
import { ContactsUnlockedNotice } from '@/features/payments/components/ContactsUnlockedNotice';
import {
  MilestoneCard,
  type MilestoneCardData,
} from '@/features/payments/components/MilestoneCard';
import { PayMilestoneDialog } from '@/features/payments/components/PayMilestoneDialog';
import { ReleaseRequestDialog } from '@/features/payments/components/ReleaseRequestDialog';
import { SandboxPayoutBanner } from '@/features/payments/components/SandboxPayoutBanner';
import {
  getMilestonePayEligibility,
  getMilestoneReleaseEligibility,
  type AvailableGateways,
  type PayoutMode,
} from '@/lib/payments/helpers';
import type { BookingStatus, EventStatus } from '@/lib/supabase/database.types';
import { cn } from '@/lib/utils';

interface MilestoneScheduleListProps {
  milestones: readonly MilestoneCardData[];
  perspective: 'host' | 'company' | 'vendor';
  track: 'host_to_company' | 'company_to_vendor';
  contractFundable: boolean;
  bookingStatus?: BookingStatus | null;
  eventStatus?: EventStatus | null;
  eventReadyForCompletionAt?: string | null;
  payoutMode?: PayoutMode;
  availableGateways?: AvailableGateways;
  conversationId?: string | null;
  className?: string;
}

export function MilestoneScheduleList({
  milestones,
  perspective,
  track,
  contractFundable,
  bookingStatus,
  eventStatus,
  eventReadyForCompletionAt,
  payoutMode = 'sandbox_auto',
  availableGateways = { sslcommerz: false, bkash: false },
  conversationId,
  className,
}: MilestoneScheduleListProps) {
  const tEscrow = useTranslations('bidding.escrow');
  const tPay = useTranslations('payments.milestones');
  const [selectedMilestone, setSelectedMilestone] =
    useState<MilestoneCardData | null>(null);
  const [releaseTarget, setReleaseTarget] =
    useState<MilestoneCardData | null>(null);
  const [approveTarget, setApproveTarget] =
    useState<MilestoneCardData | null>(null);
  const [milestonePatches, setMilestonePatches] = useState<
    Record<
      string,
      {
        baseStatus: MilestoneCardData['status'];
        patch: Partial<MilestoneCardData>;
      }
    >
  >({});

  const effectiveMilestones = milestones.map((m) => {
    const entry = milestonePatches[m.id];
    if (entry && m.status === entry.baseStatus) {
      return { ...m, ...entry.patch };
    }
    return m;
  });

  const sorted = [...effectiveMilestones].sort(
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

  const showSandboxBanner =
    payoutMode === 'sandbox_auto' &&
    sorted.some(
      (m) =>
        m.status === 'release_requested' ||
        m.status === 'approved_for_release' ||
        m.status === 'released'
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
            <p className="text-muted-foreground">
              {tPay('hostEscrowProtectionDesc')}
            </p>
          </div>
        </div>
      )}

      {showSandboxBanner && <SandboxPayoutBanner />}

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
              eligibility={getMilestonePayEligibility(
                m,
                sorted,
                contractFundable
              )}
              releaseEligibility={getMilestoneReleaseEligibility({
                track,
                milestoneType: m.milestoneType,
                status: m.status,
                bookingStatus,
                eventStatus,
                eventReadyForCompletionAt,
              })}
              onPayClick={(target) => setSelectedMilestone(target)}
              onRequestReleaseClick={(target) => setReleaseTarget(target)}
              onApproveReleaseClick={(target) => setApproveTarget(target)}
            />
          </div>
        ))}
      </div>

      {isPayer && (
        <>
          <PayMilestoneDialog
            open={selectedMilestone !== null}
            onOpenChange={(open) => {
              if (!open) setSelectedMilestone(null);
            }}
            milestone={selectedMilestone}
            availableGateways={availableGateways}
          />
          <ApproveReleaseDialog
            open={approveTarget !== null}
            onOpenChange={(open) => {
              if (!open) setApproveTarget(null);
            }}
            milestone={approveTarget}
            showCommission={showCommission}
            payoutMode={payoutMode}
            onSuccess={(res) => {
              if (!approveTarget) return;
              const baseStatus = approveTarget.status;
              setMilestonePatches((prev) => ({
                ...prev,
                [res.milestoneId]: {
                  baseStatus,
                  patch: {
                    status: res.status,
                    payoutPaymentId: res.payoutPaymentId,
                  },
                },
              }));
            }}
          />
        </>
      )}

      {!isPayer && (
        <ReleaseRequestDialog
          open={releaseTarget !== null}
          onOpenChange={(open) => {
            if (!open) setReleaseTarget(null);
          }}
          milestone={releaseTarget}
          onSuccess={(res) => {
            if (!releaseTarget) return;
            const baseStatus = releaseTarget.status;
            setMilestonePatches((prev) => ({
              ...prev,
              [res.milestoneId]: {
                baseStatus,
                patch: {
                  status: res.status,
                  releaseRequestedAt: res.releaseRequestedAt,
                  autoApproveAfter: res.autoApproveAfter,
                },
              },
            }));
          }}
        />
      )}
    </div>
  );
}
