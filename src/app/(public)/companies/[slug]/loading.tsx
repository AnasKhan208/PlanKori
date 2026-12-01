import { Skeleton } from '@/components/ui/skeleton';

export default function PublicCompanyProfileLoading() {
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 sm:py-10">
      <Skeleton className="h-10 w-40" />
      <Skeleton className="h-96 w-full rounded-2xl" />
      <div className="grid gap-6 lg:grid-cols-12">
        <Skeleton className="h-56 rounded-2xl lg:col-span-8" />
        <Skeleton className="h-56 rounded-2xl lg:col-span-4" />
      </div>
      <Skeleton className="h-64 w-full rounded-2xl" />
    </div>
  );
}
