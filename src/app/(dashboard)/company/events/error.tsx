'use client';

import { RfqRouteError } from '@/features/rfq/components/RfqRouteError';

export default function CompanyEventsError({
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  return <RfqRouteError reset={reset} fallbackHref="/company/dashboard" />;
}
