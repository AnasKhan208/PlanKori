import { createHash } from 'node:crypto';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import type {
  CompanyRow,
  ProfileRow,
  VendorRow,
} from '../../src/features/profiles/queries';
import type {
  Database,
  DocumentType,
  UserRole,
} from '../../src/lib/supabase/database.types';
import { createSeedAdminClient, loadSeedEnv } from './env';

export const PLANKORI_TEST_EMAIL_SUFFIX = '@plankori.test';

const S2_BUCKETS = ['avatars', 'portfolio-media', 'verification-docs'] as const;

export function assertPlankoriTestEmail(rawEmail: string): string {
  const normalized = rawEmail.trim().toLowerCase();
  const atIndex = normalized.lastIndexOf('@');
  if (
    atIndex <= 0 ||
    !normalized.endsWith(PLANKORI_TEST_EMAIL_SUFFIX) ||
    normalized.slice(atIndex) !== PLANKORI_TEST_EMAIL_SUFFIX
  ) {
    throw new Error(
      `Safety guard blocked non-test email "${rawEmail}". Only *${PLANKORI_TEST_EMAIL_SUFFIX} accounts may be created or deleted by seed/test helpers.`
    );
  }
  return normalized;
}

function hashEmailForRateLimit(email: string): string {
  return createHash('sha256')
    .update(email.trim().toLowerCase())
    .digest('hex')
    .slice(0, 24);
}

export async function listAllPlankoriTestUsers(
  admin: SupabaseClient<Database>
): Promise<User[]> {
  const matched: User[] = [];
  const perPage = 200;
  let page = 1;

  while (true) {
    const { data, error } = await admin.auth.admin.listUsers({
      page,
      perPage,
    });

    if (error) {
      throw new Error(`Failed to list auth users: ${error.message}`);
    }

    const users = data.users ?? [];
    for (const u of users) {
      if (u.email && u.email.trim().toLowerCase().endsWith(PLANKORI_TEST_EMAIL_SUFFIX)) {
        matched.push(u);
      }
    }

    if (users.length < perPage) {
      break;
    }
    page += 1;
  }

  return matched;
}

export async function cleanupUserStorageObjects(
  admin: SupabaseClient<Database>,
  userId: string
): Promise<number> {
  const folder = userId.trim().toLowerCase();
  let removedCount = 0;

  for (const bucket of S2_BUCKETS) {
    const { data: items, error: listErr } = await admin.storage
      .from(bucket)
      .list(folder, { limit: 200 });

    if (listErr || !items || items.length === 0) {
      continue;
    }

    const paths = items
      .filter((item) => Boolean(item.name) && item.name !== '.emptyFolderPlaceholder')
      .map((item) => `${folder}/${item.name}`);

    if (paths.length > 0) {
      const { error: removeErr } = await admin.storage.from(bucket).remove(paths);
      if (!removeErr) {
        removedCount += paths.length;
      }
    }
  }

  return removedCount;
}

export async function deletePlankoriTestUsers(
  admin: SupabaseClient<Database>,
  targets: {
    userIds?: readonly string[];
    emails?: readonly string[];
  }
): Promise<{ deletedEmails: string[]; removedStorageObjects: number }> {
  const targetIdSet = new Set(
    (targets.userIds ?? []).map((id) => id.trim().toLowerCase()).filter(Boolean)
  );
  const targetEmailSet = new Set(
    (targets.emails ?? []).map((email) => assertPlankoriTestEmail(email))
  );

  if (targetIdSet.size === 0 && targetEmailSet.size === 0) {
    return { deletedEmails: [], removedStorageObjects: 0 };
  }

  const allTestUsers = await listAllPlankoriTestUsers(admin);
  const toDelete = allTestUsers.filter((u) => {
    const uid = u.id.toLowerCase();
    const email = (u.email ?? '').trim().toLowerCase();
    return targetIdSet.has(uid) || (email !== '' && targetEmailSet.has(email));
  });

  if (toDelete.length === 0) {
    return { deletedEmails: [], removedStorageObjects: 0 };
  }

  const userIds = toDelete.map((u) => u.id);

  // Collect company/vendor entity IDs so test audit_logs rows can also be cleaned up
  const [compRes, vendRes] = await Promise.all([
    admin.from('companies').select('id').in('owner_id', userIds),
    admin.from('vendors').select('id').in('owner_id', userIds),
  ]);

  const entityIds = [
    ...(compRes.data ?? []).map((c) => c.id),
    ...(vendRes.data ?? []).map((v) => v.id),
  ];

  if (entityIds.length > 0) {
    await admin.from('audit_logs').delete().in('entity_id', entityIds);
  }
  await admin.from('audit_logs').delete().in('actor_id', userIds);

  // Clean up per-user/email rate-limit buckets created by throwaway test accounts
  const rateLimitKeys: string[] = [];
  for (const u of toDelete) {
    rateLimitKeys.push(`upload:${u.id.toLowerCase()}`);
    rateLimitKeys.push(`upload:admin:${u.id.toLowerCase()}`);
    if (u.email) {
      const h = hashEmailForRateLimit(u.email);
      rateLimitKeys.push(`auth:register:email:${h}`);
      rateLimitKeys.push(`auth:login:email:${h}`);
      rateLimitKeys.push(`auth:forgot-password:email:${h}`);
      rateLimitKeys.push(`auth:resend-verification:email:${h}`);
      rateLimitKeys.push(`auth:reset-password:email:${h}`);
    }
  }
  if (rateLimitKeys.length > 0) {
    await admin.from('rate_limit_buckets').delete().in('key', rateLimitKeys);
  }

  let removedStorageObjects = 0;
  const deletedEmails: string[] = [];

  for (const u of toDelete) {
    const safeEmail = assertPlankoriTestEmail(u.email ?? '');
    removedStorageObjects += await cleanupUserStorageObjects(admin, u.id);
    const { error } = await admin.auth.admin.deleteUser(u.id);
    if (error) {
      throw new Error(`Failed to delete test user ${safeEmail}: ${error.message}`);
    }
    deletedEmails.push(safeEmail);
  }

  return { deletedEmails, removedStorageObjects };
}

export interface CreateThrowawayTestUserInput {
  email: string;
  role: 'host' | 'company' | 'vendor';
  fullName: string;
  businessName?: string;
  preferredLocale?: 'en' | 'bn';
  planCode?: string;
}

export interface ThrowawayTestUser {
  userId: string;
  email: string;
  role: UserRole;
  fullName: string;
}

/**
 * Service-role helper used by Playwright fixtures (strictly inside `scripts/` per D2).
 * Refuses unless `ALLOW_DEV_SEED=true` and email ends with `@plankori.test`.
 */
export async function createThrowawayTestUser(
  input: CreateThrowawayTestUserInput
): Promise<ThrowawayTestUser> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const safeEmail = assertPlankoriTestEmail(input.email);
  const admin = createSeedAdminClient(env);

  const metadata: Record<string, string> = {
    role: input.role,
    full_name: input.fullName,
    preferred_locale: input.preferredLocale ?? 'en',
  };
  if (input.businessName) {
    metadata.business_name = input.businessName;
  }

  const { data, error } = await admin.auth.admin.createUser({
    email: safeEmail,
    password: env.seedUserPassword,
    email_confirm: true,
    user_metadata: metadata,
  });

  if (error || !data.user) {
    throw new Error(
      `Failed to create throwaway user ${safeEmail}: ${error?.message ?? 'unknown error'}`
    );
  }

  if (input.planCode) {
    const { data: plan } = await admin
      .from('subscription_plans')
      .select('id')
      .eq('code', input.planCode)
      .eq('is_active', true)
      .single();

    if (plan) {
      await admin
        .from('subscriptions')
        .update({ plan_id: plan.id })
        .eq('subscriber_id', data.user.id)
        .in('status', ['trialing', 'active', 'past_due']);
    }
  }

  return {
    userId: data.user.id,
    email: safeEmail,
    role: input.role,
    fullName: input.fullName,
  };
}

export async function deleteThrowawayTestUsers(targets: {
  userIds?: readonly string[];
  emails?: readonly string[];
}): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  await deletePlankoriTestUsers(admin, targets);
}

export async function cleanupSingleUserMedia(userId: string): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  await cleanupUserStorageObjects(admin, userId);
}

export async function readProfileByEmailWithAdmin(
  email: string
): Promise<ProfileRow | null> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const safeEmail = assertPlankoriTestEmail(email);
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('profiles')
    .select('*')
    .eq('email', safeEmail)
    .maybeSingle();
  return data;
}

export async function readProfileByIdWithAdmin(
  userId: string
): Promise<ProfileRow | null> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();
  return data;
}

export async function readCompanyByOwnerWithAdmin(
  ownerId: string
): Promise<CompanyRow | null> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('companies')
    .select('*')
    .eq('owner_id', ownerId)
    .maybeSingle();
  return data;
}

export async function readVendorByOwnerWithAdmin(
  ownerId: string
): Promise<VendorRow | null> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('vendors')
    .select('*')
    .eq('owner_id', ownerId)
    .maybeSingle();
  return data;
}

export async function seedCompanyVerificationDocWithAdmin(params: {
  ownerId: string;
  companyId: string;
  docType: DocumentType;
  fileName: string;
  content: Buffer;
  mimeType: 'image/png' | 'application/pdf';
}): Promise<{ docId: string; filePath: string }> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const filePath = `${params.ownerId.toLowerCase()}/${params.fileName}`;

  const { error: uploadErr } = await admin.storage
    .from('verification-docs')
    .upload(filePath, params.content, {
      contentType: params.mimeType,
      upsert: true,
    });

  if (uploadErr) {
    throw new Error(`Failed to upload test verification doc: ${uploadErr.message}`);
  }

  const { data: inserted, error: insertErr } = await admin
    .from('verification_documents')
    .insert({
      owner_id: params.ownerId,
      company_id: params.companyId,
      doc_type: params.docType,
      file_path: filePath,
      file_name: params.fileName,
      mime_type: params.mimeType,
      file_size_bytes: params.content.byteLength,
      status: 'pending',
    })
    .select('id')
    .single();

  if (insertErr || !inserted) {
    throw new Error(
      `Failed to insert verification_documents row: ${insertErr?.message ?? 'unknown'}`
    );
  }

  return { docId: inserted.id, filePath };
}
