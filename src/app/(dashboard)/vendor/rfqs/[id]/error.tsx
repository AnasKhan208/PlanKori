'use client';

import { RfqRouteError } from '@/features/rfq/components/RfqRouteError';

export default function VendorRfqDetailError({
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  return <RfqRouteError reset={reset} fallbackHref="/vendor/rfqs" />;
}
