'use client';

import { BookingsRouteError } from '@/features/bookings/components/BookingsRouteError';

export default function CompanyBookingDetailError({
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  return (
    <BookingsRouteError reset={reset} fallbackHref="/company/bookings" />
  );
}
