import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { passwordSchema } from '../../src/features/auth/schemas';
import type { Database } from '../../src/lib/supabase/database.types';

export interface SeedEnv {
  appUrl: string;
  supabaseUrl: string;
  supabaseHost: string;
  supabaseAnonKey: string;
  supabaseServiceRoleKey: string;
  seedUserPassword: string;
  allowDevSeed: boolean;
}

let envLoadedFromDotEnv = false;

/**
 * Loads `.env.local` into `process.env` without overwriting variables already
 * present in the process environment. Never prints or logs any variable values.
 */
export function loadDotEnvLocal(workspaceRoot = process.cwd()): void {
  if (envLoadedFromDotEnv) {
    return;
  }
  envLoadedFromDotEnv = true;

  const envPath = path.resolve(workspaceRoot, '.env.local');
  if (!fs.existsSync(envPath)) {
    return;
  }

  const raw = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }

    const key = trimmed.slice(0, eqIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      continue;
    }

    if (process.env[key] !== undefined) {
      continue;
    }

    let value = trimmed.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    process.env[key] = value;
  }
}

const seedEnvSchema = z.object({
  NEXT_PUBLIC_APP_URL: z
    .string()
    .url('NEXT_PUBLIC_APP_URL must be a valid URL')
    .default('http://localhost:3000'),
  NEXT_PUBLIC_SUPABASE_URL: z
    .string()
    .url('NEXT_PUBLIC_SUPABASE_URL must be a valid URL'),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z
    .string()
    .min(1, 'NEXT_PUBLIC_SUPABASE_ANON_KEY is required'),
  SUPABASE_SERVICE_ROLE_KEY: z
    .string()
    .min(1, 'SUPABASE_SERVICE_ROLE_KEY is required'),
  SEED_USER_PASSWORD: passwordSchema,
});

export function loadSeedEnv(options?: {
  requireAllowDevSeed?: boolean;
}): SeedEnv {
  loadDotEnvLocal();

  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  let supabaseHost = '(unconfigured)';
  try {
    if (rawUrl) {
      supabaseHost = new URL(rawUrl).host;
    }
  } catch {
    supabaseHost = '(invalid-url)';
  }

  const allowDevSeed = process.env.ALLOW_DEV_SEED === 'true';
  if (options?.requireAllowDevSeed !== false && !allowDevSeed) {
    throw new Error(
      `Refusing to run against Supabase host "${supabaseHost}": ALLOW_DEV_SEED=true is required in the environment.`
    );
  }

  const parsed = seedEnvSchema.safeParse({
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    SEED_USER_PASSWORD: process.env.SEED_USER_PASSWORD,
  });

  if (!parsed.success) {
    const invalidKeys = Array.from(
      new Set(parsed.error.issues.map((issue) => issue.path.join('.') || 'env'))
    );
    throw new Error(
      `Missing or invalid seed/E2E environment variables (${invalidKeys.join(', ')}). Check .env.local against docs/setup/T1-SETUP.md.`
    );
  }

  return {
    appUrl: parsed.data.NEXT_PUBLIC_APP_URL,
    supabaseUrl: parsed.data.NEXT_PUBLIC_SUPABASE_URL,
    supabaseHost: new URL(parsed.data.NEXT_PUBLIC_SUPABASE_URL).host,
    supabaseAnonKey: parsed.data.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    supabaseServiceRoleKey: parsed.data.SUPABASE_SERVICE_ROLE_KEY,
    seedUserPassword: parsed.data.SEED_USER_PASSWORD,
    allowDevSeed,
  };
}

/**
 * Enforces D2 CLI safety guards:
 * 1. Always prints target Supabase project URL host.
 * 2. Requires `ALLOW_DEV_SEED=true` in environment.
 * 3. Requires `--yes` flag on CLI invocation.
 */
export function assertCliSeedExecutionAllowed(argv: readonly string[]): SeedEnv {
  loadDotEnvLocal();

  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  let targetHost = '(missing NEXT_PUBLIC_SUPABASE_URL)';
  try {
    if (rawUrl) {
      targetHost = new URL(rawUrl).host;
    }
  } catch {
    targetHost = '(invalid NEXT_PUBLIC_SUPABASE_URL)';
  }

  console.log(`Target Supabase host: ${targetHost}`);

  if (process.env.ALLOW_DEV_SEED !== 'true') {
    throw new Error(
      'Refusing to run: ALLOW_DEV_SEED=true must be set in the environment.'
    );
  }

  if (!argv.includes('--yes')) {
    throw new Error(
      'Refusing to run without confirmation: pass the --yes flag (e.g. pnpm seed:dev -- --yes).'
    );
  }

  return loadSeedEnv({ requireAllowDevSeed: true });
}

export function createSeedAdminClient(
  env: Pick<SeedEnv, 'supabaseUrl' | 'supabaseServiceRoleKey'>
): SupabaseClient<Database> {
  return createClient<Database>(env.supabaseUrl, env.supabaseServiceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}
