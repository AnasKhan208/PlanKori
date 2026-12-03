'use client';

import { AlertTriangleIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

export function VendorRouteError({
  reset,
  backHref = '/vendor/dashboard',
}: {
  error: Error & { digest?: string };
  reset: () => void;
  backHref?: '/vendor/dashboard' | '/vendors';
}) {
  const tSystem = useTranslations('system');
  const tCommon = useTranslations('common');

  return (
    <div className="flex min-h-[50vh] items-center justify-center py-8">
      <Card className="w-full max-w-md border-border text-center shadow-xs">
        <CardHeader className="items-center space-y-2">
          <div className="flex size-11 items-center justify-center rounded-full bg-destructive/10 text-destructive">
            <AlertTriangleIcon className="size-5" />
          </div>
          <CardTitle>{tSystem('errorTitle')}</CardTitle>
          <CardDescription>{tSystem('errorBody')}</CardDescription>
        </CardHeader>
        <CardContent />
        <CardFooter className="flex flex-col gap-2 sm:flex-row sm:justify-center">
          <Button
            type="button"
            onClick={reset}
            className="min-h-11 w-full sm:w-auto"
          >
            {tCommon('retry')}
          </Button>
          <Link
            href={backHref}
            className={cn(
              buttonVariants({ variant: 'outline' }),
              'min-h-11 w-full sm:w-auto'
            )}
          >
            {backHref === '/vendors'
              ? tCommon('vendorsDirectory')
              : tCommon('goToDashboard')}
          </Link>
        </CardFooter>
      </Card>
    </div>
  );
}
