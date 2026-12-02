import { Skeleton } from '@/components/ui/skeleton';

export default function CompanyJobDetailLoading() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-11 w-36" />
      <Skeleton className="h-32 rounded-2xl" />
      <Skeleton className="h-72 rounded-xl" />
      <Skeleton className="h-96 rounded-xl" />
    </div>
  );
}
