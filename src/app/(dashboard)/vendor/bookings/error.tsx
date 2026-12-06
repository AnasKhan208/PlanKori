'use client';

import { BookingsRouteError } from '@/features/bookings/components/BookingsRouteError';

export default function VendorBookingsError({
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  return (
    <BookingsRouteError reset={reset} fallbackHref="/vendor/dashboard" />
  );
}
