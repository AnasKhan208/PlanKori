'use client';

import { VendorRouteError } from '@/features/vendors/components/VendorRouteError';

export default function PublicVendorDetailError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <VendorRouteError {...props} backHref="/vendors" />;
}
