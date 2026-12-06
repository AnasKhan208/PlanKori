'use client';

import { BookingsRouteError } from '@/features/bookings/components/BookingsRouteError';

export default function CompanyBookingsError({
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  return (
    <BookingsRouteError reset={reset} fallbackHref="/company/dashboard" />
  );
}
