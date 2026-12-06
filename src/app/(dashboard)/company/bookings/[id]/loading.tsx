import { Skeleton } from '@/components/ui/skeleton';

export default function CompanyBookingDetailLoading() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-11 w-36" />
      <Skeleton className="h-60 rounded-2xl" />
      <Skeleton className="h-44 rounded-2xl" />
      <Skeleton className="h-52 rounded-2xl" />
    </div>
  );
}
