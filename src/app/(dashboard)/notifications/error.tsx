'use client';

import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

export default function NotificationsError({
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  const t = useTranslations('notifications.errorBoundary');
  const tCommon = useTranslations('common');

  return (
    <Card className="border-border bg-card shadow-xs">
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">{t('description')}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={reset} className="min-h-11">
            {t('retryButton')}
          </Button>
          <Link
            href="/"
            className={cn(
              buttonVariants({ variant: 'outline' }),
              'min-h-11'
            )}
          >
            {tCommon('backHome')}
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}
