import { createBrowserClient as createSupabaseBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getPublicEnv } from '@/env';
import type { Database } from '@/lib/supabase/database.types';

let browserClient: SupabaseClient<Database> | null = null;

export function createBrowserClient(): SupabaseClient<Database> {
  if (typeof window !== 'undefined' && browserClient) {
    return browserClient;
  }

  const env = getPublicEnv();
  const client = createSupabaseBrowserClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );

  if (typeof window !== 'undefined') {
    browserClient = client;
  }

  return client;
}

/**
 * Returns the active Supabase Realtime channel count without instantiating
 * a client or opening a socket when none exists.
 */
export function getRealtimeChannelCount(): number {
  return browserClient ? browserClient.getChannels().length : 0;
}
