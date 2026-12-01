'use client';

import { useTransition } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { updateLocalePreference } from '@/features/auth/actions';
import { useRouter } from '@/i18n/navigation';
import type { AppLocale } from '@/lib/utils/auth-routing';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

export function LanguageSelectField() {
  const locale = useLocale() as AppLocale;
  const t = useTranslations('settings');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function handleChange(nextValue: string | null) {
    if (!nextValue || (nextValue !== 'en' && nextValue !== 'bn')) {
      return;
    }
    if (nextValue === locale) {
      return;
    }

    startTransition(async () => {
      const result = await updateLocalePreference({ locale: nextValue });
      if (!result.success) {
        toast.error(result.error.message);
        return;
      }

      toast.success(t('languageUpdatedToast'));
      router.refresh();
    });
  }

  return (
    <div className="max-w-xs space-y-2">
      <Label htmlFor="settings-language-select">{t('languageLabel')}</Label>
      <Select
        value={locale}
        disabled={isPending}
        onValueChange={handleChange}
      >
        <SelectTrigger
          id="settings-language-select"
          className="min-h-11 w-full bg-card"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="en" className="min-h-10">
            {t('languageEnglishOption')}
          </SelectItem>
          <SelectItem value="bn" className="min-h-10">
            {t('languageBanglaOption')}
          </SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}
