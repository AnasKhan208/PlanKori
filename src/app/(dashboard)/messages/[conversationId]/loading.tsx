import { Skeleton } from '@/components/ui/skeleton';

export default function MessageThreadLoading() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-20 rounded-2xl" />
      <Skeleton className="h-80 rounded-2xl" />
      <Skeleton className="h-28 rounded-2xl" />
    </div>
  );
}
