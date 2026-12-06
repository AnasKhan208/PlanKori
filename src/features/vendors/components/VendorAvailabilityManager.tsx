'use client';

import { useMemo, useState } from 'react';
import { Link, useRouter } from '@/i18n/navigation';
import { AlertTriangleIcon, LockIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { setVendorAvailability } from '@/features/vendors/actions';
import { AvailabilityBulkBar } from '@/features/vendors/components/AvailabilityBulkBar';
import { VendorCalendarGrid } from '@/features/vendors/components/VendorCalendarGrid';
import type { VendorAvailabilityItem } from '@/features/vendors/queries';
import type {
  AvailabilityStatus,
  VerificationStatus,
} from '@/lib/supabase/database.types';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

interface VendorAvailabilityManagerProps {
  minDate: string;
  maxDate: string;
  initialItems: VendorAvailabilityItem[];
  verificationStatus: VerificationStatus;
}

export function VendorAvailabilityManager({
  minDate,
  maxDate,
  initialItems,
  verificationStatus,
}: VendorAvailabilityManagerProps) {
  const router = useRouter();
  const t = useTranslations('vendors.availabilityPage');
  const tCal = useTranslations('vendors.calendar');

  const [items, setItems] = useState<VendorAvailabilityItem[]>(initialItems);
  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [isPending, setIsPending] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const isSuspended = verificationStatus === 'suspended';

  const availabilityMap = useMemo(() => {
    const map = new Map<string, VendorAvailabilityItem>();
    for (const item of items) {
      map.set(item.availableDate, item);
    }
    return map;
  }, [items]);

  const notedEntries = useMemo(
    () =>
      items
        .filter((i) => i.status !== 'available' && i.availableDate >= minDate)
        .slice(0, 12),
    [items, minDate]
  );

  async function handleApplyStatus(
    nextStatus: Exclude<AvailabilityStatus, 'booked'>
  ) {
    if (selectedDates.length === 0 || isSuspended) {
      return;
    }

    setErrorBanner(null);
    const snapshot = items;
    const targetSet = new Set(selectedDates);
    const cleanNote = note.trim() || null;

    // Optimistic UI update
    const nextItems = items.filter((i) => !targetSet.has(i.availableDate));
    if (nextStatus !== 'available') {
      for (const d of selectedDates) {
        nextItems.push({
          availableDate: d,
          status: nextStatus,
          note: cleanNote,
        });
      }
      nextItems.sort((a, b) => a.availableDate.localeCompare(b.availableDate));
    }
    setItems(nextItems);
    setIsPending(true);

    try {
      const result = await setVendorAvailability({
        dates: selectedDates,
        status: nextStatus,
        note: nextStatus === 'available' ? null : cleanNote,
      });

      if (!result.success) {
        // Roll back optimistic state
        setItems(snapshot);
        setErrorBanner(result.error.message);
        toast.error(result.error.message);
        return;
      }

      setSelectedDates([]);
      setNote('');
      toast.success(t('updatedSuccessToast'));
      router.refresh();
    } catch {
      setItems(snapshot);
      setErrorBanner(t('unexpectedError'));
      toast.error(t('unexpectedError'));
    } finally {
      setIsPending(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          {t('title')}
        </h1>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      {errorBanner && (
        <Alert variant="destructive" data-testid="availability-error-alert">
          <AlertTriangleIcon className="size-4" />
          <AlertTitle>{t('errorTitle')}</AlertTitle>
          <AlertDescription>{errorBanner}</AlertDescription>
        </Alert>
      )}

      <VendorCalendarGrid
        minDate={minDate}
        maxDate={maxDate}
        availabilityMap={availabilityMap}
        selectedDates={selectedDates}
        onSelectedDatesChange={setSelectedDates}
        disabled={isPending || isSuspended}
      />

      <AvailabilityBulkBar
        selectedDates={selectedDates}
        note={note}
        onNoteChange={setNote}
        onApplyStatus={handleApplyStatus}
        onClearSelection={() => {
          setSelectedDates([]);
          setNote('');
        }}
        isPending={isPending || isSuspended}
      />

      <Card className="border-border bg-card shadow-xs">
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-bold">
            {t('upcomingMarksTitle')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {notedEntries.length === 0 ? (
            <p className="text-xs text-muted-foreground sm:text-sm">
              {t('upcomingMarksEmpty')}
            </p>
          ) : (
            <ul className="divide-y divide-border/70 text-xs sm:text-sm">
              {notedEntries.map((entry) => (
                <li
                  key={entry.availableDate}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-foreground">
                      {entry.availableDate}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-foreground">
                      {entry.status === 'booked' && (
                        <LockIcon className="size-3 text-sky-700" />
                      )}
                      <span>{tCal(`statuses.${entry.status}`)}</span>
                    </span>
                    {entry.status === 'booked' && entry.bookingId && (
                      <Link
                        href={`/vendor/bookings/${entry.bookingId}`}
                        data-testid={`booked-date-link-${entry.availableDate}`}
                        className="inline-flex min-h-8 items-center rounded-md border border-sky-600/35 bg-sky-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-sky-900 hover:bg-sky-100"
                      >
                        {entry.bookingReference ?? t('viewBookingLink')}
                      </Link>
                    )}
                  </div>
                  {entry.note && (
                    <span className="text-xs text-muted-foreground">
                      {entry.note}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
