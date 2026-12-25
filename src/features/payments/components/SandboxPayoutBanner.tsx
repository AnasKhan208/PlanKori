'use client';

import { FlaskConicalIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { cn } from '@/lib/utils';

interface SandboxPayoutBannerProps {
  className?: string;
}

export function SandboxPayoutBanner({ className }: SandboxPayoutBannerProps) {
  const t = useTranslations('payments');

  return (
    <Alert
      data-testid="sandbox-payout-banner"
      className={cn(
        'border-amber-500/40 bg-amber-50/75 text-amber-950',
        className
      )}
    >
      <FlaskConicalIcon className="size-4 shrink-0 text-amber-700" />
      <AlertDescription className="text-xs font-medium sm:text-sm">
        {t('sandboxBanner')}
      </AlertDescription>
    </Alert>
  );
}
