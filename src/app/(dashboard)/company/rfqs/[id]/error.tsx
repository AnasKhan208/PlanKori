'use client';

import { RfqRouteError } from '@/features/rfq/components/RfqRouteError';

export default function CompanyRfqDetailError({
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  return <RfqRouteError reset={reset} fallbackHref="/company/rfqs" />;
}
