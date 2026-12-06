'use client';

import { AlertTriangleIcon, RefreshCwIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface BookingsRouteErrorProps {
  reset: () => void;
  fallbackHref: string;
}

export function BookingsRouteError({
  reset,
  fallbackHref,
}: BookingsRouteErrorProps) {
  const t = useTranslations('bookings.errorBoundary');

  return (
    <div className="mx-auto max-w-xl py-8">
      <Card className="border-destructive/30 bg-card shadow-xs">
        <CardHeader>
          <div className="flex items-center gap-2 text-destructive">
            <AlertTriangleIcon className="size-5 shrink-0" />
            <CardTitle className="text-lg font-bold">{t('title')}</CardTitle>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">{t('description')}</p>
          <div className="flex flex-wrap gap-2.5">
            <Button
              type="button"
              onClick={reset}
              className="min-h-11 gap-1.5 px-4 font-semibold"
            >
              <RefreshCwIcon className="size-4" />
              <span>{t('retryButton')}</span>
            </Button>
            <Link
              href={fallbackHref}
              className={cn(
                buttonVariants({ variant: 'outline' }),
                'min-h-11 px-4 font-semibold'
              )}
            >
              {t('backButton')}
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
