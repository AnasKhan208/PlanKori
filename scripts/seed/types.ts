import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, UserRole } from '../../src/lib/supabase/database.types';
import type { SeedEnv } from './env';

export interface SeededAccountRecord {
  userId: string;
  email: string;
  role: UserRole;
  fullName: string;
  planCode: string | null;
}

export interface SeedContext {
  admin: SupabaseClient<Database>;
  env: SeedEnv;
  accountsByEmail: Map<string, SeededAccountRecord>;
}

export interface SeedSliceModule {
  id: string;
  description: string;
  run: (ctx: SeedContext) => Promise<void>;
}
