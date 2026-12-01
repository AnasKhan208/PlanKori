import { createBrowserClient as createSupabaseBrowserClient } from '@supabase/ssr';
import { getPublicEnv } from '@/env';
import type { Database } from '@/lib/supabase/database.types';

export function createBrowserClient() {
  const env = getPublicEnv();
  return createSupabaseBrowserClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}
