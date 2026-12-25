'use client';

import { useEffect } from 'react';
import { AlertCircleIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

export default function CompanyPaymentsError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations('payments.ledger');

  useEffect(() => {
    console.error('[company:payments:error]', {
      digest: error.digest ?? 'none',
    });
  }, [error.digest]);

  return (
    <div className="py-6">
      <Card className="mx-auto max-w-lg border-destructive/40 bg-card shadow-xs">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base font-bold text-destructive sm:text-lg">
            <AlertCircleIcon className="size-5" />
            <span>{t('errorBoundaryTitle')}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-xs text-muted-foreground sm:text-sm">
            {t('errorBoundaryBody')}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={reset}
              className="min-h-11 font-semibold"
            >
              {t('errorRetryButton')}
            </Button>
            <Link
              href="/company/dashboard"
              className={cn(
                buttonVariants({ variant: 'outline' }),
                'min-h-11 font-semibold'
              )}
            >
              {t('backToDashboard')}
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
