import { createServerClient } from '@supabase/ssr';
import type { BrowserContext } from '@playwright/test';
import { loadSeedEnv } from '../../../scripts/seed/env';
import type { Database } from '../../../src/lib/supabase/database.types';

/**
 * Signs in a throwaway `@plankori.test` user directly against Supabase Auth and
 * injects the resulting `@supabase/ssr` cookies into a Playwright BrowserContext.
 *
 * Used strictly for per-test throwaway accounts (e.g. KYC scenarios, locale persistence)
 * so we preserve the 10-per-15-min IP rate limit on `/login` (`Decision D3`).
 */
export async function attachThrowawaySessionCookies(
  context: BrowserContext,
  email: string,
  locale: 'en' | 'bn' = 'en'
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const cookieJar = new Map<string, string>();

  const supabase = createServerClient<Database>(
    env.supabaseUrl,
    env.supabaseAnonKey,
    {
      cookies: {
        getAll() {
          return Array.from(cookieJar.entries()).map(([name, value]) => ({
            name,
            value,
          }));
        },
        setAll(cookiesToSet) {
          for (const item of cookiesToSet) {
            if (item.value) {
              cookieJar.set(item.name, item.value);
            } else {
              cookieJar.delete(item.name);
            }
          }
        },
      },
    }
  );

  const { error } = await supabase.auth.signInWithPassword({
    email,
    password: env.seedUserPassword,
  });

  if (error) {
    throw new Error(
      `Failed to establish browser session for ${email}: ${error.message}`
    );
  }

  const baseUrl = env.appUrl || 'http://localhost:3000';
  const playwrightCookies = [
    ...Array.from(cookieJar.entries()).map(([name, value]) => ({
      name,
      value,
      url: baseUrl,
      sameSite: 'Lax' as const,
    })),
    {
      name: 'NEXT_LOCALE',
      value: locale,
      url: baseUrl,
      sameSite: 'Lax' as const,
    },
  ];

  await context.addCookies(playwrightCookies);
}
