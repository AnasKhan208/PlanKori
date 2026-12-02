import { Skeleton } from '@/components/ui/skeleton';

export default function HostEventBidsLoading() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-11 w-36" />
      <Skeleton className="h-32 rounded-2xl" />
      <Skeleton className="h-16 rounded-xl" />
      <Skeleton className="h-96 rounded-2xl" />
    </div>
  );
}
