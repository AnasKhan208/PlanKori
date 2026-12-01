import { cookies } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';
import { createServerSupabase } from '@/lib/supabase/server';
import {
  DEFAULT_LOCALE,
  isSupportedLocale,
  LOCALE_COOKIE_NAME,
  type AppLocale,
} from '@/lib/utils/auth-routing';

export default getRequestConfig(async () => {
  const cookieStore = await cookies();
  const cookieLocale = cookieStore.get(LOCALE_COOKIE_NAME)?.value;

  let locale: AppLocale = DEFAULT_LOCALE;

  if (isSupportedLocale(cookieLocale)) {
    locale = cookieLocale;
  } else {
    try {
      const supabase = await createServerSupabase();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (user) {
        const { data: profile } = await supabase
          .from('profiles')
          .select('preferred_locale')
          .eq('id', user.id)
          .maybeSingle();

        if (profile && isSupportedLocale(profile.preferred_locale)) {
          locale = profile.preferred_locale;
        }
      }
    } catch {
      locale = DEFAULT_LOCALE;
    }
  }

  const messages = (await import(`../../messages/${locale}.json`)).default;

  return {
    locale,
    messages,
    timeZone: 'Asia/Dhaka',
  };
});
