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

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const tSystem = useTranslations('system');
  const tCommon = useTranslations('common');

  return (
    <main className="flex min-h-[80vh] items-center justify-center px-4 py-12">
      <Card className="w-full max-w-md border-border text-center shadow-sm">
        <CardHeader className="items-center space-y-3">
          <div className="flex size-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
            <AlertTriangleIcon className="size-6" />
          </div>
          <CardTitle className="text-xl font-bold">
            {tSystem('errorTitle')}
          </CardTitle>
          <CardDescription className="text-sm leading-relaxed">
            {tSystem('errorBody')}
          </CardDescription>
        </CardHeader>
        <CardContent />
        <CardFooter className="flex flex-col gap-2.5 sm:flex-row sm:justify-center">
          <Button
            type="button"
            onClick={reset}
            className="min-h-11 w-full sm:w-auto"
          >
            {tCommon('retry')}
          </Button>
          <Link
            href="/"
            className={cn(
              buttonVariants({ variant: 'outline' }),
              'min-h-11 w-full sm:w-auto'
            )}
          >
            {tCommon('backHome')}
          </Link>
        </CardFooter>
      </Card>
    </main>
  );
}
