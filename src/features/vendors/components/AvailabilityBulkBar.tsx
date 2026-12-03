'use client';

import { CheckIcon, Loader2Icon, SlashIcon, ClockIcon, XIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { AvailabilityStatus } from '@/lib/supabase/database.types';
import { toBengaliDigits } from '@/lib/utils/currency';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { VENDOR_AVAILABILITY_NOTE_MAX_CHARS } from '@/features/vendors/schemas';

interface AvailabilityBulkBarProps {
  selectedDates: readonly string[];
  note: string;
  onNoteChange: (nextNote: string) => void;
  onApplyStatus: (status: Exclude<AvailabilityStatus, 'booked'>) => void;
  onClearSelection: () => void;
  isPending?: boolean;
}

export function AvailabilityBulkBar({
  selectedDates,
  note,
  onNoteChange,
  onApplyStatus,
  onClearSelection,
  isPending = false,
}: AvailabilityBulkBarProps) {
  const locale = useLocale();
  const t = useTranslations('vendors.availabilityBulkBar');

  const countText =
    locale === 'bn'
      ? toBengaliDigits(String(selectedDates.length))
      : String(selectedDates.length);

  return (
    <div
      data-testid="availability-bulk-bar"
      className="space-y-3.5 rounded-2xl border border-border bg-card p-4 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-bold text-foreground">
          {selectedDates.length === 0
            ? t('noSelectionTitle')
            : t('selectedCountTitle', { count: countText })}
        </p>

        {selectedDates.length > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={isPending}
            onClick={onClearSelection}
            className="min-h-11 gap-1.5 px-3 text-xs font-semibold"
          >
            <XIcon className="size-4" />
            <span>{t('clearSelectionCta')}</span>
          </Button>
        )}
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="availability-internal-note">{t('noteLabel')}</Label>
        <Input
          id="availability-internal-note"
          value={note}
          maxLength={VENDOR_AVAILABILITY_NOTE_MAX_CHARS}
          disabled={isPending || selectedDates.length === 0}
          onChange={(e) => onNoteChange(e.target.value)}
          placeholder={t('notePlaceholder')}
          className="min-h-11"
        />
        <p className="text-xs text-muted-foreground">{t('notePrivacyHint')}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <Button
          type="button"
          variant="outline"
          disabled={isPending || selectedDates.length === 0}
          onClick={() => onApplyStatus('available')}
          className="min-h-11 flex-1 gap-1.5 border-emerald-600/40 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 sm:flex-none sm:px-4 sm:text-sm"
        >
          {isPending ? (
            <Loader2Icon className="size-4 animate-spin" />
          ) : (
            <CheckIcon className="size-4" />
          )}
          <span>{t('markAvailableCta')}</span>
        </Button>

        <Button
          type="button"
          variant="outline"
          disabled={isPending || selectedDates.length === 0}
          onClick={() => onApplyStatus('tentative')}
          className="min-h-11 flex-1 gap-1.5 border-marigold/60 bg-marigold-tint/40 text-xs font-semibold text-accent-foreground hover:bg-marigold-tint sm:flex-none sm:px-4 sm:text-sm"
        >
          {isPending ? (
            <Loader2Icon className="size-4 animate-spin" />
          ) : (
            <ClockIcon className="size-4" />
          )}
          <span>{t('markTentativeCta')}</span>
        </Button>

        <Button
          type="button"
          variant="destructive"
          disabled={isPending || selectedDates.length === 0}
          onClick={() => onApplyStatus('blocked')}
          className="min-h-11 flex-1 gap-1.5 text-xs font-semibold sm:flex-none sm:px-4 sm:text-sm"
        >
          {isPending ? (
            <Loader2Icon className="size-4 animate-spin" />
          ) : (
            <SlashIcon className="size-4" />
          )}
          <span>{t('markBlockedCta')}</span>
        </Button>
      </div>
    </div>
  );
}
