import { Skeleton } from '@/components/ui/skeleton';

export default function VendorRfqDetailLoading() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-10 w-36" />
      <Skeleton className="h-24 rounded-xl" />
      <Skeleton className="h-48 rounded-2xl" />
      <Skeleton className="h-64 rounded-2xl" />
    </div>
  );
}
