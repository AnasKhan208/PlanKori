import { Skeleton } from '@/components/ui/skeleton';

export default function PublicVendorProfileLoading() {
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 sm:py-10">
      <Skeleton className="h-11 w-40 rounded-lg" />
      <Skeleton className="h-80 w-full rounded-2xl" />
      <div className="grid gap-6 lg:grid-cols-12">
        <Skeleton className="h-44 rounded-2xl lg:col-span-8" />
        <Skeleton className="h-44 rounded-2xl lg:col-span-4" />
      </div>
      <Skeleton className="h-72 w-full rounded-2xl" />
      <Skeleton className="h-80 w-full rounded-2xl" />
    </div>
  );
}
