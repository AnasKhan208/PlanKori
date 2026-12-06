'use client';

import { useState } from 'react';
import { SearchIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ParsedCompanyBookingsSearchParams } from '@/features/bookings/schemas';
import { useRouter } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface CompanyBookingsFilterBarProps {
  filters: ParsedCompanyBookingsSearchParams;
  eventOptions: Array<{ id: string; title: string }>;
  vendorOptions: Array<{ id: string; businessName: string }>;
}

export function CompanyBookingsFilterBar({
  filters,
  eventOptions,
  vendorOptions,
}: CompanyBookingsFilterBarProps) {
  const router = useRouter();
  const t = useTranslations('bookings.companyList.filters');

  const [q, setQ] = useState(filters.q);
  const [eventId, setEventId] = useState(filters.eventId);
  const [vendorId, setVendorId] = useState(filters.vendorId);
  const [date, setDate] = useState(filters.date);

  function applyFilters(e: React.FormEvent) {
    e.preventDefault();
    const sp = new URLSearchParams();
    if (filters.status !== 'all') sp.set('status', filters.status);
    if (q.trim()) sp.set('q', q.trim());
    if (eventId) sp.set('eventId', eventId);
    if (vendorId) sp.set('vendorId', vendorId);
    if (date) sp.set('date', date);
    const qs = sp.toString();
    router.push(qs ? `/company/bookings?${qs}` : '/company/bookings');
  }

  function resetFilters() {
    setQ('');
    setEventId('');
    setVendorId('');
    setDate('');
    router.push(
      filters.status !== 'all'
        ? `/company/bookings?status=${filters.status}`
        : '/company/bookings'
    );
  }

  return (
    <form
      onSubmit={applyFilters}
      data-testid="company-bookings-filter-form"
      className="grid gap-3 rounded-2xl border border-border bg-card p-4 shadow-xs sm:grid-cols-2 lg:grid-cols-5"
    >
      <div className="space-y-1">
        <Label htmlFor="bkg-filter-q" className="text-xs">
          {t('searchLabel')}
        </Label>
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="bkg-filter-q"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('searchPlaceholder')}
            className="pl-9"
          />
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor="bkg-filter-event" className="text-xs">
          {t('eventLabel')}
        </Label>
        <select
          id="bkg-filter-event"
          value={eventId}
          onChange={(e) => setEventId(e.target.value)}
          className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <option value="">{t('allEventsOption')}</option>
          {eventOptions.map((evt) => (
            <option key={evt.id} value={evt.id}>
              {evt.title}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1">
        <Label htmlFor="bkg-filter-vendor" className="text-xs">
          {t('vendorLabel')}
        </Label>
        <select
          id="bkg-filter-vendor"
          value={vendorId}
          onChange={(e) => setVendorId(e.target.value)}
          className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <option value="">{t('allVendorsOption')}</option>
          {vendorOptions.map((v) => (
            <option key={v.id} value={v.id}>
              {v.businessName}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1">
        <Label htmlFor="bkg-filter-date" className="text-xs">
          {t('dateLabel')}
        </Label>
        <Input
          id="bkg-filter-date"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
      </div>

      <div className="flex items-end gap-2">
        <Button type="submit" className="min-h-11 flex-1 font-semibold">
          {t('applyButton')}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={resetFilters}
          className="min-h-11"
        >
          {t('resetButton')}
        </Button>
      </div>
    </form>
  );
}
