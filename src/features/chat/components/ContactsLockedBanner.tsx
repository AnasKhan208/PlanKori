'use client';

import { ShieldAlertIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

export function ContactsLockedBanner() {
  const t = useTranslations('chat.thread');

  return (
    <Alert
      data-testid="contacts-locked-banner"
      className="border-amber-300 bg-amber-50/90 text-amber-950"
    >
      <ShieldAlertIcon className="size-4 text-amber-700" />
      <AlertTitle className="text-xs font-bold sm:text-sm">
        {t('contactsLockedTitle')}
      </AlertTitle>
      <AlertDescription className="text-xs text-amber-900/90">
        {t('contactsLockedBody')}
      </AlertDescription>
    </Alert>
  );
}
