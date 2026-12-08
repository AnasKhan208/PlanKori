'use client';

import { MessageSquareIcon, UnlockIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { cn } from '@/lib/utils';

interface ContactsUnlockedNoticeProps {
  track: 'host_to_company' | 'company_to_vendor';
  conversationId?: string | null;
  className?: string;
}

export function ContactsUnlockedNotice({
  track,
  conversationId,
  className,
}: ContactsUnlockedNoticeProps) {
  const t = useTranslations('payments.contactsUnlocked');

  return (
    <Alert
      data-testid="contacts-unlocked-notice"
      className={cn(
        'border-emerald-600/35 bg-emerald-50/60 text-foreground',
        className
      )}
    >
      <UnlockIcon className="size-4 text-emerald-700" />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <AlertTitle className="text-xs font-bold text-emerald-900 sm:text-sm">
            {t('title')}
          </AlertTitle>
          <AlertDescription className="text-xs text-emerald-800/90">
            {track === 'host_to_company'
              ? t('hostCompanyBody')
              : t('companyVendorBody')}
          </AlertDescription>
        </div>

        {conversationId && (
          <Link
            href={`/messages/${conversationId}`}
            data-testid="contacts-unlocked-chat-link"
            className={cn(
              buttonVariants({ variant: 'outline', size: 'sm' }),
              'min-h-11 shrink-0 gap-1.5 border-emerald-600/40 bg-white px-3 text-xs font-semibold text-emerald-900 hover:bg-emerald-100/60'
            )}
          >
            <MessageSquareIcon className="size-3.5" />
            <span>{t('openChat')}</span>
          </Link>
        )}
      </div>
    </Alert>
  );
}
