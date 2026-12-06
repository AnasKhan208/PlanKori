'use client';

import { BookingsRouteError } from '@/features/bookings/components/BookingsRouteError';

export default function VendorBookingDetailError({
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  return <BookingsRouteError reset={reset} fallbackHref="/vendor/bookings" />;
}
