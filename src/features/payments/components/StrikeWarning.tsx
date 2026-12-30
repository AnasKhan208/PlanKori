'use client';

import { ShieldAlertIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { cn } from '@/lib/utils';

interface StrikeWarningProps {
  className?: string;
}

export function StrikeWarning({ className }: StrikeWarningProps) {
  const t = useTranslations('cancellation.strikeWarning');

  return (
    <Alert
      variant="destructive"
      data-testid="strike-warning-banner"
      className={cn('border-destructive/50 bg-destructive/10', className)}
    >
      <ShieldAlertIcon className="size-4 shrink-0" />
      <AlertTitle className="text-xs font-bold sm:text-sm">
        {t('title')}
      </AlertTitle>
      <AlertDescription className="text-xs leading-relaxed">
        {t('body')}
      </AlertDescription>
    </Alert>
  );
}
