import { getTranslations } from 'next-intl/server';
import { Skeleton } from '@/components/ui/skeleton';

export default async function GlobalLoading() {
  const t = await getTranslations('common');

  return (
    <div
      role="status"
      aria-label={t('loading')}
      className="mx-auto flex min-h-[70vh] w-full max-w-5xl flex-col gap-6 px-4 py-10 sm:px-6"
    >
      <div className="flex items-center justify-between gap-4">
        <Skeleton className="h-9 w-40 rounded-lg" />
        <Skeleton className="h-10 w-28 rounded-lg" />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Skeleton className="h-28 rounded-xl" />
        <Skeleton className="h-28 rounded-xl" />
        <Skeleton className="h-28 rounded-xl" />
      </div>
      <Skeleton className="h-56 w-full rounded-xl" />
    </div>
  );
}
