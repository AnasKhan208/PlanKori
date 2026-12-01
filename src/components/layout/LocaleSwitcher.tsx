'use client';

import { useTransition } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { updateLocalePreference } from '@/features/auth/actions';
import { useRouter } from '@/i18n/navigation';
import {
  LOCALE_COOKIE_NAME,
  type AppLocale,
} from '@/lib/utils/auth-routing';
import { cn } from '@/lib/utils';

interface LocaleSwitcherProps {
  isAuthenticated: boolean;
  className?: string;
}

function setVisitorLocaleCookie(locale: AppLocale) {
  document.cookie = `${LOCALE_COOKIE_NAME}=${locale}; path=/; max-age=31536000; samesite=lax`;
}

export function LocaleSwitcher({
  isAuthenticated,
  className,
}: LocaleSwitcherProps) {
  const locale = useLocale() as AppLocale;
  const t = useTranslations('common');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function handleSelectLocale(nextLocale: AppLocale) {
    if (nextLocale === locale || isPending) {
      return;
    }

    startTransition(async () => {
      if (isAuthenticated) {
        const result = await updateLocalePreference({ locale: nextLocale });
        if (!result.success) {
          toast.error(result.error.message);
          return;
        }
      } else {
        setVisitorLocaleCookie(nextLocale);
      }

      router.refresh();
    });
  }

  return (
    <div
      role="group"
      data-testid="locale-switcher"
      aria-label={t('switchLanguageLabel')}
      className={cn(
        'inline-flex min-h-11 items-center rounded-lg border border-border bg-muted/60 p-1',
        className
      )}
    >
      <button
        type="button"
        disabled={isPending}
        onClick={() => handleSelectLocale('en')}
        aria-pressed={locale === 'en'}
        className={cn(
          'min-h-9 min-w-11 rounded-md px-2.5 text-xs font-semibold transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
          locale === 'en'
            ? 'bg-primary text-primary-foreground shadow-xs'
            : 'text-muted-foreground hover:text-foreground'
        )}
      >
        {t('english')}
      </button>
      <button
        type="button"
        disabled={isPending}
        onClick={() => handleSelectLocale('bn')}
        aria-pressed={locale === 'bn'}
        className={cn(
          'min-h-9 min-w-11 rounded-md px-2.5 text-xs font-semibold transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
          locale === 'bn'
            ? 'bg-primary text-primary-foreground shadow-xs'
            : 'text-muted-foreground hover:text-foreground'
        )}
      >
        {t('bangla')}
      </button>
    </div>
  );
}
