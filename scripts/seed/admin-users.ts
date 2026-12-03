import { createHash } from 'node:crypto';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import type {
  CompanyRow,
  ProfileRow,
  VendorRow,
} from '../../src/features/profiles/queries';
import type {
  AvailabilityStatus,
  BidStatus,
  Database,
  DocumentType,
  EventStatus,
  PricingUnit,
  UserRole,
} from '../../src/lib/supabase/database.types';
import { createSeedAdminClient, loadSeedEnv } from './env';

export const PLANKORI_TEST_EMAIL_SUFFIX = '@plankori.test';

const S2_BUCKETS = ['avatars', 'portfolio-media', 'verification-docs'] as const;
const EVENT_ATTACHMENTS_BUCKET = 'event-attachments';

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
    let { data, error } = await admin.auth.admin.listUsers({
      page,
      perPage,
    });

    if (error) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const retry = await admin.auth.admin.listUsers({ page, perPage });
      data = retry.data;
      error = retry.error;
    }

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

  // Cleanup nested {userId}/{eventId}/{file} objects in event-attachments
  const { data: eventFolders } = await admin.storage
    .from(EVENT_ATTACHMENTS_BUCKET)
    .list(folder, { limit: 200 });

  if (eventFolders && eventFolders.length > 0) {
    const nestedPaths: string[] = [];
    for (const entry of eventFolders) {
      if (!entry.name || entry.name === '.emptyFolderPlaceholder') continue;
      if (entry.id === null) {
        const subFolder = `${folder}/${entry.name}`;
        const { data: subItems } = await admin.storage
          .from(EVENT_ATTACHMENTS_BUCKET)
          .list(subFolder, { limit: 200 });
        for (const sub of subItems ?? []) {
          if (sub.name && sub.name !== '.emptyFolderPlaceholder') {
            nestedPaths.push(`${subFolder}/${sub.name}`);
          }
        }
      } else {
        nestedPaths.push(`${folder}/${entry.name}`);
      }
    }
    if (nestedPaths.length > 0) {
      const { error: removeErr } = await admin.storage
        .from(EVENT_ATTACHMENTS_BUCKET)
        .remove(nestedPaths);
      if (!removeErr) {
        removedCount += nestedPaths.length;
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

  // Collect company/vendor entity IDs & host event IDs before deleting auth.users
  // (escrow_milestones uses ON DELETE RESTRICT on payer_id, payee_id, event_id, bid_id)
  const [compRes, vendRes, hostEventsRes] = await Promise.all([
    admin.from('companies').select('id').in('owner_id', userIds),
    admin.from('vendors').select('id').in('owner_id', userIds),
    admin.from('events').select('id').in('host_id', userIds),
  ]);

  const entityIds = [
    ...(compRes.data ?? []).map((c) => c.id),
    ...(vendRes.data ?? []).map((v) => v.id),
  ];
  const hostEventIds = (hostEventsRes.data ?? []).map((e) => e.id);

  await admin.from('escrow_milestones').delete().in('payer_id', userIds);
  await admin.from('escrow_milestones').delete().in('payee_id', userIds);
  if (hostEventIds.length > 0) {
    await admin.from('escrow_milestones').delete().in('event_id', hostEventIds);
  }

  if (entityIds.length > 0) {
    await admin.from('audit_logs').delete().in('entity_id', entityIds);
  }
  await admin.from('audit_logs').delete().in('actor_id', userIds);

  // Clean up per-user/email rate-limit buckets created by throwaway test accounts
  const rateLimitKeys: string[] = [];
  for (const u of toDelete) {
    rateLimitKeys.push(`upload:${u.id.toLowerCase()}`);
    rateLimitKeys.push(`upload:admin:${u.id.toLowerCase()}`);
    rateLimitKeys.push(`event-draft:${u.id.toLowerCase()}`);
    rateLimitKeys.push(`event-action:${u.id.toLowerCase()}`);
    rateLimitKeys.push(`bid-submit:${u.id.toLowerCase()}`);
    rateLimitKeys.push(`bid-manage:${u.id.toLowerCase()}`);
    rateLimitKeys.push(`event-invite:${u.id.toLowerCase()}`);
    rateLimitKeys.push(`invite-decline:${u.id.toLowerCase()}`);
    rateLimitKeys.push(`bid-decision:${u.id.toLowerCase()}`);
    rateLimitKeys.push(`bid-notes:${u.id.toLowerCase()}`);
    rateLimitKeys.push(`event-award:${u.id.toLowerCase()}`);
    rateLimitKeys.push(`vendor-service:${u.id.toLowerCase()}`);
    rateLimitKeys.push(`vendor-service-status:${u.id.toLowerCase()}`);
    rateLimitKeys.push(`vendor-availability:${u.id.toLowerCase()}`);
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

export type EventRowAdmin = Database['public']['Tables']['events']['Row'];

export async function getFirstActiveEventCategoryIdWithAdmin(): Promise<string> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin
    .from('event_categories')
    .select('id')
    .eq('is_active', true)
    .order('display_order', { ascending: true })
    .limit(1)
    .single();

  if (error || !data) {
    throw new Error(
      `Failed to load active event category: ${error?.message ?? 'none'}`
    );
  }
  return data.id;
}

export async function seedEventForTestUserWithAdmin(params: {
  hostId: string;
  categoryId?: string;
  title: string;
  description?: string;
  eventDate: string;
  biddingDeadline: string;
  division?: string;
  district?: string;
  guestCount?: number;
  budgetMin?: number;
  budgetMax?: number;
  status?: EventStatus;
  isInviteOnly?: boolean;
}): Promise<EventRowAdmin> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const categoryId =
    params.categoryId ?? (await getFirstActiveEventCategoryIdWithAdmin());

  const { data, error } = await admin
    .from('events')
    .insert({
      host_id: params.hostId,
      category_id: categoryId,
      title: params.title,
      description:
        params.description ??
        'Automated E2E event brief with full stage, lighting, and catering requirements.',
      event_date: params.eventDate,
      division: params.division ?? 'Dhaka',
      district: params.district ?? 'Dhaka',
      guest_count: params.guestCount ?? 200,
      budget_min: params.budgetMin ?? 150000,
      budget_max: params.budgetMax ?? 300000,
      bidding_deadline: params.biddingDeadline,
      status: params.status ?? 'draft',
      is_invite_only: params.isInviteOnly ?? false,
    })
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(
      `Failed to seed event for test user: ${error?.message ?? 'unknown'}`
    );
  }

  return data;
}

export async function seedEventAttachmentForTestUserWithAdmin(params: {
  hostId: string;
  eventId: string;
  fileName: string;
  content: Buffer;
  mimeType: 'image/webp' | 'image/png' | 'application/pdf';
}): Promise<{ attachmentId: string; filePath: string }> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const filePath = `${params.hostId.toLowerCase()}/${params.eventId.toLowerCase()}/${params.fileName}`;

  const { error: uploadErr } = await admin.storage
    .from(EVENT_ATTACHMENTS_BUCKET)
    .upload(filePath, params.content, {
      contentType: params.mimeType,
      upsert: false,
    });

  if (uploadErr) {
    throw new Error(
      `Failed to upload test event attachment: ${uploadErr.message}`
    );
  }

  const { data: inserted, error: insertErr } = await admin
    .from('event_attachments')
    .insert({
      event_id: params.eventId,
      uploaded_by: params.hostId,
      file_path: filePath,
      file_name: params.fileName,
      mime_type: params.mimeType,
      file_size_bytes: params.content.byteLength,
    })
    .select('id')
    .single();

  if (insertErr || !inserted) {
    throw new Error(
      `Failed to insert event_attachments row: ${insertErr?.message ?? 'unknown'}`
    );
  }

  return { attachmentId: inserted.id, filePath };
}

export async function readEventByIdWithAdmin(
  eventId: string
): Promise<EventRowAdmin | null> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('events')
    .select('*')
    .eq('id', eventId)
    .maybeSingle();
  return data;
}

export async function readSubscriptionUsageWithAdmin(
  subscriberId: string,
  periodMonth: string
): Promise<Database['public']['Tables']['subscription_usage']['Row'] | null> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('subscription_usage')
    .select('*')
    .eq('subscriber_id', subscriberId)
    .eq('period_month', periodMonth)
    .maybeSingle();
  return data;
}

export async function listEventsForHostWithAdmin(
  hostId: string
): Promise<EventRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('events')
    .select('*')
    .eq('host_id', hostId)
    .order('created_at', { ascending: false });
  return data ?? [];
}

export interface ThrowawayVerifiedCompany extends ThrowawayTestUser {
  companyId: string;
}

/**
 * Creates a throwaway verified company user via Admin API and sets
 * `verification_status = 'verified'` with the service role (scripts/tests only).
 */
export async function createThrowawayVerifiedCompany(
  input: Omit<CreateThrowawayTestUserInput, 'role'>
): Promise<ThrowawayVerifiedCompany> {
  const user = await createThrowawayTestUser({
    ...input,
    role: 'company',
  });
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);

  const { data: comp, error } = await admin
    .from('companies')
    .update({
      verification_status: 'verified',
      verified_at: new Date().toISOString(),
    })
    .eq('owner_id', user.userId)
    .select('id')
    .single();

  if (error || !comp) {
    throw new Error(
      `Failed to verify throwaway company ${user.email}: ${error?.message ?? 'unknown'}`
    );
  }

  return {
    ...user,
    companyId: comp.id,
  };
}

/**
 * Publishes an event for a throwaway host directly with the service role
 * (without touching monthly event quota) so E2E tests can create many events cheaply.
 */
export async function publishEventForTestHostWithAdmin(params: {
  hostId: string;
  categoryId?: string;
  title: string;
  description?: string;
  eventDate: string;
  biddingDeadline: string;
  division?: string;
  district?: string;
  venueName?: string;
  addressLine?: string;
  guestCount?: number;
  budgetMin?: number;
  budgetMax?: number;
  isInviteOnly?: boolean;
}): Promise<EventRowAdmin> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const categoryId =
    params.categoryId ?? (await getFirstActiveEventCategoryIdWithAdmin());

  const { data, error } = await admin
    .from('events')
    .insert({
      host_id: params.hostId,
      category_id: categoryId,
      title: params.title,
      description:
        params.description ??
        'Published E2E event brief for company job board and bidding tests.',
      event_date: params.eventDate,
      division: params.division ?? 'Dhaka',
      district: params.district ?? 'Dhaka',
      venue_name: params.venueName ?? 'Sena Malancha Hall',
      address_line: params.addressLine ?? null,
      guest_count: params.guestCount ?? 300,
      budget_min: params.budgetMin ?? 300000,
      budget_max: params.budgetMax ?? 700000,
      bidding_deadline: params.biddingDeadline,
      status: 'published',
      is_invite_only: params.isInviteOnly ?? false,
    })
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(
      `Failed to publish test event with admin: ${error?.message ?? 'unknown'}`
    );
  }

  return data;
}

export type BidRowAdmin = Database['public']['Tables']['bids']['Row'];

export async function readBidByIdWithAdmin(
  bidId: string
): Promise<BidRowAdmin | null> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('bids')
    .select('*')
    .eq('id', bidId)
    .maybeSingle();
  return data;
}

export async function updateBidStatusWithAdmin(
  bidId: string,
  status: BidStatus
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { error } = await admin
    .from('bids')
    .update({ status })
    .eq('id', bidId);

  if (error) {
    throw new Error(`Failed updating bid status: ${error.message}`);
  }
}

export async function setEventBiddingDeadlineWithAdmin(
  eventId: string,
  biddingDeadlineIso: string
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { error } = await admin
    .from('events')
    .update({ bidding_deadline: biddingDeadlineIso })
    .eq('id', eventId);

  if (error) {
    throw new Error(`Failed updating event bidding_deadline: ${error.message}`);
  }
}

export async function createThrowawayVerifiedCompanies(
  inputs: ReadonlyArray<Omit<CreateThrowawayTestUserInput, 'role'>>
): Promise<ThrowawayVerifiedCompany[]> {
  return Promise.all(inputs.map((inp) => createThrowawayVerifiedCompany(inp)));
}

export async function setUserPhoneWithAdmin(
  userId: string,
  phone: string | null
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { error } = await admin
    .from('profiles')
    .update({ phone })
    .eq('id', userId);

  if (error) {
    throw new Error(`Failed updating user phone: ${error.message}`);
  }
}

export async function setCompanyVerificationStatusWithAdmin(
  companyId: string,
  status: Database['public']['Enums']['verification_status']
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { error } = await admin
    .from('companies')
    .update({
      verification_status: status,
      verified_at: status === 'verified' ? new Date().toISOString() : null,
    })
    .eq('id', companyId);

  if (error) {
    throw new Error(`Failed updating company verification_status: ${error.message}`);
  }
}

export async function setEventDateWithAdmin(
  eventId: string,
  eventDate: string,
  eventEndDate?: string | null
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { error } = await admin
    .from('events')
    .update({
      event_date: eventDate,
      ...(eventEndDate !== undefined ? { event_end_date: eventEndDate } : {}),
    })
    .eq('id', eventId);

  if (error) {
    throw new Error(`Failed updating event_date: ${error.message}`);
  }
}

export type EscrowMilestoneRowAdmin =
  Database['public']['Tables']['escrow_milestones']['Row'];
export type EventInvitationRowAdmin =
  Database['public']['Tables']['event_invitations']['Row'];

export async function readMilestonesForEventWithAdmin(
  eventId: string
): Promise<EscrowMilestoneRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('escrow_milestones')
    .select('*')
    .eq('event_id', eventId)
    .order('sequence_order', { ascending: true });
  return data ?? [];
}

export async function readInvitationsForEventWithAdmin(
  eventId: string
): Promise<EventInvitationRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('event_invitations')
    .select('*')
    .eq('event_id', eventId)
    .order('created_at', { ascending: true });
  return data ?? [];
}

export type VendorServiceRowAdmin =
  Database['public']['Tables']['vendor_services']['Row'];
export type VendorAvailabilityRowAdmin =
  Database['public']['Tables']['vendor_availability']['Row'];

export interface ThrowawayVerifiedVendor extends ThrowawayTestUser {
  vendorId: string;
  slug: string;
}

export async function getVendorCategoryIdBySlugWithAdmin(
  slug: string
): Promise<string> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin
    .from('vendor_categories')
    .select('id')
    .eq('slug', slug)
    .eq('is_active', true)
    .single();

  if (error || !data) {
    throw new Error(
      `Failed to load vendor category "${slug}": ${error?.message ?? 'none'}`
    );
  }
  return data.id;
}

export async function createThrowawayVerifiedVendor(
  input: Omit<CreateThrowawayTestUserInput, 'role'> & {
    primaryCategorySlug?: string;
    division?: string;
    district?: string;
    isFeatured?: boolean;
    avgRating?: number;
    reviewCount?: number;
  }
): Promise<ThrowawayVerifiedVendor> {
  const user = await createThrowawayTestUser({
    ...input,
    role: 'vendor',
  });
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);

  const categoryId = await getVendorCategoryIdBySlugWithAdmin(
    input.primaryCategorySlug ?? 'catering'
  );

  const { data: vend, error } = await admin
    .from('vendors')
    .update({
      primary_category_id: categoryId,
      division: input.division ?? 'Dhaka',
      district: input.district ?? 'Dhaka',
      service_areas: [input.division ?? 'Dhaka'],
      verification_status: 'verified',
      verified_at: new Date().toISOString(),
      is_featured: input.isFeatured ?? false,
      avg_rating: input.avgRating ?? 0,
      review_count: input.reviewCount ?? 0,
    })
    .eq('owner_id', user.userId)
    .select('id, slug')
    .single();

  if (error || !vend) {
    throw new Error(
      `Failed to verify throwaway vendor ${user.email}: ${error?.message ?? 'unknown'}`
    );
  }

  return {
    ...user,
    vendorId: vend.id,
    slug: vend.slug,
  };
}

export async function setVendorVerificationStatusWithAdmin(
  vendorId: string,
  status: Database['public']['Enums']['verification_status']
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { error } = await admin
    .from('vendors')
    .update({
      verification_status: status,
      verified_at: status === 'verified' ? new Date().toISOString() : null,
    })
    .eq('id', vendorId);

  if (error) {
    throw new Error(
      `Failed updating vendor verification_status: ${error.message}`
    );
  }
}

export async function seedVendorServiceWithAdmin(params: {
  vendorId: string;
  categoryId?: string;
  categorySlug?: string;
  title: string;
  description?: string;
  pricingUnit?: PricingUnit;
  basePrice?: number;
  minOrderQty?: number;
  maxCapacity?: number | null;
  inclusions?: string[];
  portfolioImages?: string[];
  isActive?: boolean;
}): Promise<VendorServiceRowAdmin> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const categoryId =
    params.categoryId ??
    (await getVendorCategoryIdBySlugWithAdmin(params.categorySlug ?? 'catering'));

  const { data, error } = await admin
    .from('vendor_services')
    .insert({
      vendor_id: params.vendorId,
      category_id: categoryId,
      title: params.title,
      description:
        params.description ??
        'Automated E2E vendor service package with Bangladeshi event delivery.',
      pricing_unit: params.pricingUnit ?? 'per_event',
      base_price: params.basePrice ?? 25000,
      min_order_qty: params.minOrderQty ?? 1,
      max_capacity: params.maxCapacity ?? null,
      inclusions: params.inclusions ?? ['Full crew setup'],
      portfolio_images: params.portfolioImages ?? [],
      is_active: params.isActive ?? false,
    })
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(
      `Failed seeding vendor_services row: ${error?.message ?? 'unknown'}`
    );
  }

  return data;
}

export async function seedVendorAvailabilityWithAdmin(params: {
  vendorId: string;
  availableDate: string;
  status: AvailabilityStatus;
  note?: string | null;
  bookingId?: string | null;
}): Promise<VendorAvailabilityRowAdmin> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin
    .from('vendor_availability')
    .upsert(
      {
        vendor_id: params.vendorId,
        available_date: params.availableDate,
        status: params.status,
        note: params.note ?? null,
        booking_id: params.bookingId ?? null,
      },
      { onConflict: 'vendor_id,available_date' }
    )
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(
      `Failed seeding vendor_availability row: ${error?.message ?? 'unknown'}`
    );
  }

  return data;
}

export async function listVendorServicesWithAdmin(
  vendorId: string
): Promise<VendorServiceRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('vendor_services')
    .select('*')
    .eq('vendor_id', vendorId)
    .is('deleted_at', null)
    .order('created_at', { ascending: true });
  return data ?? [];
}

export async function listVendorAvailabilityWithAdmin(
  vendorId: string
): Promise<VendorAvailabilityRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('vendor_availability')
    .select('*')
    .eq('vendor_id', vendorId)
    .order('available_date', { ascending: true });
  return data ?? [];
}
