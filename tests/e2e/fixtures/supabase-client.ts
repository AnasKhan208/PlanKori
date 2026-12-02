import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { loadSeedEnv } from '../../../scripts/seed/env';
import type { Database } from '../../../src/lib/supabase/database.types';

export interface PublicSupabaseTestConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
}

export function getPublicSupabaseTestConfig(): PublicSupabaseTestConfig {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  return {
    supabaseUrl: env.supabaseUrl,
    supabaseAnonKey: env.supabaseAnonKey,
  };
}

export function createAnonSupabaseTestClient(): SupabaseClient<Database> {
  const { supabaseUrl, supabaseAnonKey } = getPublicSupabaseTestConfig();
  return createClient<Database>(supabaseUrl, supabaseAnonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export interface AuthenticatedSupabaseTestSession {
  client: SupabaseClient<Database>;
  accessToken: string;
  userId: string;
}

/**
 * Creates an isolated, RLS-enforced Supabase client signed in as the given `@plankori.test` user.
 */
export async function createUserSupabaseTestClient(
  email: string,
  passwordOverride?: string
): Promise<AuthenticatedSupabaseTestSession> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const password = passwordOverride ?? env.seedUserPassword;

  const signInClient = createClient<Database>(
    env.supabaseUrl,
    env.supabaseAnonKey,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    }
  );

  const { data, error } = await signInClient.auth.signInWithPassword({
    email,
    password,
  });

  if (error || !data.session || !data.user) {
    throw new Error(
      `Failed to sign in test Supabase client for ${email}: ${error?.message ?? 'no session'}`
    );
  }

  const accessToken = data.session.access_token;
  const scopedClient = createClient<Database>(
    env.supabaseUrl,
    env.supabaseAnonKey,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
      global: {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      },
    }
  );

  return {
    client: scopedClient,
    accessToken,
    userId: data.user.id,
  };
}

export async function submitBidViaCompanyClient(
  client: SupabaseClient<Database>,
  params: {
    eventId: string;
    proposedAmount: number;
    coverLetter?: string;
    validUntilIso: string;
  }
) {
  return client.rpc('submit_bid', {
    p_event_id: params.eventId,
    p_proposed_amount: params.proposedAmount,
    p_cover_letter:
      params.coverLetter ??
      'Verified E2E company bid proposal covering full event planning, vendor staging, decor, and on-site hospitality logistics.',
    p_package_details: [
      {
        title: 'Core Event Production',
        description: 'Stage, decor, sound, lighting, and coordination',
        quantity: 1,
        unit_price: params.proposedAmount,
      },
    ],
    p_proposed_timeline: [
      {
        title: 'Pre-event Walkthrough',
        due_date: null,
        notes: 'On-site inspection with host',
      },
    ],
    p_valid_until: params.validUntilIso,
  });
}

export async function inviteCompanyViaHostClient(
  client: SupabaseClient<Database>,
  params: {
    eventId: string;
    companyId: string;
    message?: string | null;
  }
) {
  return client.rpc('invite_company_to_event', {
    p_event_id: params.eventId,
    p_company_id: params.companyId,
    p_message: params.message ?? null,
  });
}
