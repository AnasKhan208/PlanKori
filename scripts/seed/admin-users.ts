import { createHash, randomBytes } from 'node:crypto';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import type {
  CompanyRow,
  ProfileRow,
  VendorRow,
} from '../../src/features/profiles/queries';
import type {
  AvailabilityStatus,
  BidStatus,
  BookingStatus,
  ConversationType,
  Database,
  DocumentType,
  EventStatus,
  Json,
  MilestoneStatus,
  NotificationType,
  PricingUnit,
  TaskStatus,
  UserRole,
} from '../../src/lib/supabase/database.types';
import {
  addDaysToDhakaDate,
  getCurrentMonthStartInDhaka,
  getTodayInDhaka,
} from '../../src/lib/utils/date';
import { createSeedAdminClient, loadSeedEnv } from './env';

export const PLANKORI_TEST_EMAIL_SUFFIX = '@plankori.test';

const S2_BUCKETS = ['avatars', 'portfolio-media', 'verification-docs'] as const;
const EVENT_ATTACHMENTS_BUCKET = 'event-attachments';
const CHAT_ATTACHMENTS_BUCKET = 'chat-attachments';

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

  const companyIds = (compRes.data ?? []).map((c) => c.id);
  const vendorIds = (vendRes.data ?? []).map((v) => v.id);
  const entityIds = [...companyIds, ...vendorIds];
  const hostEventIds = (hostEventsRes.data ?? []).map((e) => e.id);

  // Collect booking IDs before deletion so linked event_tasks & audit_logs also clean up
  const bookingIdSet = new Set<string>();
  if (companyIds.length > 0) {
    const { data: rows } = await admin
      .from('bookings')
      .select('id')
      .in('company_id', companyIds);
    for (const r of rows ?? []) bookingIdSet.add(r.id);
  }
  if (vendorIds.length > 0) {
    const { data: rows } = await admin
      .from('bookings')
      .select('id')
      .in('vendor_id', vendorIds);
    for (const r of rows ?? []) bookingIdSet.add(r.id);
  }
  if (hostEventIds.length > 0) {
    const { data: rows } = await admin
      .from('bookings')
      .select('id')
      .in('event_id', hostEventIds);
    for (const r of rows ?? []) bookingIdSet.add(r.id);
  }
  const bookingIds = Array.from(bookingIdSet);

  // Collect conversation IDs & remove S9 chat-attachments / messages / conversations / notifications
  const convoIdSet = new Set<string>();
  const { data: cpRows } = await admin
    .from('conversation_participants')
    .select('conversation_id')
    .in('profile_id', userIds);
  for (const r of cpRows ?? []) convoIdSet.add(r.conversation_id);

  if (companyIds.length > 0) {
    const { data: rows } = await admin
      .from('conversations')
      .select('id')
      .in('company_id', companyIds);
    for (const r of rows ?? []) convoIdSet.add(r.id);
  }
  if (hostEventIds.length > 0) {
    const { data: rows } = await admin
      .from('conversations')
      .select('id')
      .in('event_id', hostEventIds);
    for (const r of rows ?? []) convoIdSet.add(r.id);
  }
  if (bookingIds.length > 0) {
    const { data: rows } = await admin
      .from('conversations')
      .select('id')
      .in('booking_id', bookingIds);
    for (const r of rows ?? []) convoIdSet.add(r.id);
  }

  let removedChatAttachmentObjects = 0;
  const convoIds = Array.from(convoIdSet);
  for (const cid of convoIds) {
    const cidLower = cid.toLowerCase();
    const { data: senderFolders } = await admin.storage
      .from(CHAT_ATTACHMENTS_BUCKET)
      .list(cidLower, { limit: 200 });
    if (senderFolders && senderFolders.length > 0) {
      const chatObjPaths: string[] = [];
      for (const entry of senderFolders) {
        if (!entry.name || entry.name === '.emptyFolderPlaceholder') continue;
        if (entry.id === null) {
          const subFolder = `${cidLower}/${entry.name}`;
          const { data: subItems } = await admin.storage
            .from(CHAT_ATTACHMENTS_BUCKET)
            .list(subFolder, { limit: 200 });
          for (const sub of subItems ?? []) {
            if (sub.name && sub.name !== '.emptyFolderPlaceholder') {
              chatObjPaths.push(`${subFolder}/${sub.name}`);
            }
          }
        } else {
          chatObjPaths.push(`${cidLower}/${entry.name}`);
        }
      }
      if (chatObjPaths.length > 0) {
        const { error: rmErr } = await admin.storage
          .from(CHAT_ATTACHMENTS_BUCKET)
          .remove(chatObjPaths);
        if (!rmErr) {
          removedChatAttachmentObjects += chatObjPaths.length;
        }
      }
    }
  }

  if (convoIds.length > 0) {
    await admin.from('messages').delete().in('conversation_id', convoIds);
    await admin
      .from('conversation_participants')
      .delete()
      .in('conversation_id', convoIds);
    await admin.from('conversations').delete().in('id', convoIds);
  }
  await admin.from('notifications').delete().in('recipient_id', userIds);

  // event_tasks first (references events, companies, bookings, profiles)
  if (companyIds.length > 0) {
    await admin.from('event_tasks').delete().in('company_id', companyIds);
  }
  if (hostEventIds.length > 0) {
    await admin.from('event_tasks').delete().in('event_id', hostEventIds);
  }
  if (bookingIds.length > 0) {
    await admin.from('event_tasks').delete().in('booking_id', bookingIds);
  }

  // Clear funded_payment_id, payout_payment_id, release_requested_by, approved_by, and payments first (ON DELETE RESTRICT on payments & milestones)
  const milestoneIdSet = new Set<string>();
  const { data: msPayerRows, error: msPayerErr } = await admin
    .from('escrow_milestones')
    .select('id')
    .in('payer_id', userIds);
  if (msPayerErr) {
    throw new Error(`Failed querying escrow_milestones by payer_id: ${msPayerErr.message}`);
  }
  for (const r of msPayerRows ?? []) milestoneIdSet.add(r.id);

  const { data: msPayeeRows, error: msPayeeErr } = await admin
    .from('escrow_milestones')
    .select('id')
    .in('payee_id', userIds);
  if (msPayeeErr) {
    throw new Error(`Failed querying escrow_milestones by payee_id: ${msPayeeErr.message}`);
  }
  for (const r of msPayeeRows ?? []) milestoneIdSet.add(r.id);

  const { data: msReqRows, error: msReqErr } = await admin
    .from('escrow_milestones')
    .select('id')
    .in('release_requested_by', userIds);
  if (!msReqErr) {
    for (const r of msReqRows ?? []) milestoneIdSet.add(r.id);
  } else if (!msReqErr.message.includes('release_requested_by')) {
    throw new Error(
      `Failed querying escrow_milestones by release_requested_by: ${msReqErr.message}`
    );
  }

  const { data: msAppRows, error: msAppErr } = await admin
    .from('escrow_milestones')
    .select('id')
    .in('approved_by', userIds);
  if (!msAppErr) {
    for (const r of msAppRows ?? []) milestoneIdSet.add(r.id);
  } else if (!msAppErr.message.includes('approved_by')) {
    throw new Error(
      `Failed querying escrow_milestones by approved_by: ${msAppErr.message}`
    );
  }

  if (hostEventIds.length > 0) {
    const { data: msEvtRows, error: msEvtErr } = await admin
      .from('escrow_milestones')
      .select('id')
      .in('event_id', hostEventIds);
    if (msEvtErr) {
      throw new Error(`Failed querying escrow_milestones by event_id: ${msEvtErr.message}`);
    }
    for (const r of msEvtRows ?? []) milestoneIdSet.add(r.id);
  }
  if (bookingIds.length > 0) {
    const { data: msBkgRows, error: msBkgErr } = await admin
      .from('escrow_milestones')
      .select('id')
      .in('booking_id', bookingIds);
    if (msBkgErr) {
      throw new Error(`Failed querying escrow_milestones by booking_id: ${msBkgErr.message}`);
    }
    for (const r of msBkgRows ?? []) milestoneIdSet.add(r.id);
  }

  const { data: subRows, error: subErr } = await admin
    .from('subscriptions')
    .select('id')
    .in('subscriber_id', userIds);
  if (subErr) {
    throw new Error(`Failed querying subscriptions by subscriber_id: ${subErr.message}`);
  }
  const subscriptionIds = (subRows ?? []).map((s) => s.id);

  // Collect all payment IDs (including purpose = 'payout' where payer_id is beneficiary)
  // and any linked milestone_ids BEFORE nulling/deleting.
  const paymentIdSet = new Set<string>();
  const recordPayments = (rows: Array<{ id: string; milestone_id: string | null }> | null) => {
    for (const r of rows ?? []) {
      paymentIdSet.add(r.id);
      if (r.milestone_id) milestoneIdSet.add(r.milestone_id);
    }
  };

  const { data: payPayerRows, error: payPayerErr } = await admin
    .from('payments')
    .select('id, milestone_id')
    .in('payer_id', userIds);
  if (payPayerErr) {
    throw new Error(`Failed querying payments by payer_id: ${payPayerErr.message}`);
  }
  recordPayments(payPayerRows);

  const { data: payPayeeRows, error: payPayeeErr } = await admin
    .from('payments')
    .select('id, milestone_id')
    .in('payee_id', userIds);
  if (payPayeeErr) {
    throw new Error(`Failed querying payments by payee_id: ${payPayeeErr.message}`);
  }
  recordPayments(payPayeeRows);

  const preMilestoneIds = Array.from(milestoneIdSet);
  if (preMilestoneIds.length > 0) {
    const { data: payMsRows, error: payMsErr } = await admin
      .from('payments')
      .select('id, milestone_id')
      .in('milestone_id', preMilestoneIds);
    if (payMsErr) {
      throw new Error(`Failed querying payments by milestone_id: ${payMsErr.message}`);
    }
    recordPayments(payMsRows);
  }

  if (subscriptionIds.length > 0) {
    const { data: paySubRows, error: paySubErr } = await admin
      .from('payments')
      .select('id, milestone_id')
      .in('subscription_id', subscriptionIds);
    if (paySubErr) {
      throw new Error(`Failed querying payments by subscription_id: ${paySubErr.message}`);
    }
    recordPayments(paySubRows);
  }

  const milestoneIds = Array.from(milestoneIdSet);
  const paymentIds = Array.from(paymentIdSet);

  // Null out S11a/S11b FK references on escrow_milestones so payments and auth.users can be deleted cleanly
  if (milestoneIds.length > 0) {
    const { error: clearPayErr } = await admin
      .from('escrow_milestones')
      .update({
        funded_payment_id: null,
        payout_payment_id: null,
        release_requested_by: null,
        approved_by: null,
      })
      .in('id', milestoneIds);
    if (clearPayErr) {
      if (clearPayErr.message.includes('payout_payment_id')) {
        const { error: fallbackErr } = await admin
          .from('escrow_milestones')
          .update({ funded_payment_id: null })
          .in('id', milestoneIds);
        if (fallbackErr) {
          throw new Error(
            `Failed clearing escrow_milestones.funded_payment_id: ${fallbackErr.message}`
          );
        }
      } else {
        throw new Error(
          `Failed clearing escrow_milestones FK columns: ${clearPayErr.message}`
        );
      }
    }
  }

  if (paymentIds.length > 0) {
    const { error: clearByFundedErr } = await admin
      .from('escrow_milestones')
      .update({ funded_payment_id: null })
      .in('funded_payment_id', paymentIds);
    if (clearByFundedErr) {
      throw new Error(
        `Failed clearing escrow_milestones by funded_payment_id: ${clearByFundedErr.message}`
      );
    }

    const { error: clearByPayoutErr } = await admin
      .from('escrow_milestones')
      .update({ payout_payment_id: null })
      .in('payout_payment_id', paymentIds);
    if (clearByPayoutErr && !clearByPayoutErr.message.includes('payout_payment_id')) {
      throw new Error(
        `Failed clearing escrow_milestones by payout_payment_id: ${clearByPayoutErr.message}`
      );
    }
  }

  const { error: clearReqUserErr } = await admin
    .from('escrow_milestones')
    .update({ release_requested_by: null })
    .in('release_requested_by', userIds);
  if (clearReqUserErr && !clearReqUserErr.message.includes('release_requested_by')) {
    throw new Error(
      `Failed clearing escrow_milestones.release_requested_by: ${clearReqUserErr.message}`
    );
  }

  const { error: clearAppUserErr } = await admin
    .from('escrow_milestones')
    .update({ approved_by: null })
    .in('approved_by', userIds);
  if (clearAppUserErr && !clearAppUserErr.message.includes('approved_by')) {
    throw new Error(
      `Failed clearing escrow_milestones.approved_by: ${clearAppUserErr.message}`
    );
  }

  if (paymentIds.length > 0) {
    const { error: delPayIdErr } = await admin
      .from('payments')
      .delete()
      .in('id', paymentIds);
    if (delPayIdErr) {
      throw new Error(`Failed deleting payments by id: ${delPayIdErr.message}`);
    }
  }
  const { error: delPayPayerErr } = await admin
    .from('payments')
    .delete()
    .in('payer_id', userIds);
  if (delPayPayerErr) {
    throw new Error(`Failed deleting payments by payer_id: ${delPayPayerErr.message}`);
  }
  const { error: delPayPayeeErr } = await admin
    .from('payments')
    .delete()
    .in('payee_id', userIds);
  if (delPayPayeeErr) {
    throw new Error(`Failed deleting payments by payee_id: ${delPayPayeeErr.message}`);
  }
  if (milestoneIds.length > 0) {
    const { error: delPayMsErr } = await admin
      .from('payments')
      .delete()
      .in('milestone_id', milestoneIds);
    if (delPayMsErr) {
      throw new Error(`Failed deleting payments by milestone_id: ${delPayMsErr.message}`);
    }
  }
  if (subscriptionIds.length > 0) {
    const { error: delPaySubErr } = await admin
      .from('payments')
      .delete()
      .in('subscription_id', subscriptionIds);
    if (delPaySubErr) {
      throw new Error(`Failed deleting payments by subscription_id: ${delPaySubErr.message}`);
    }
  }

  if (milestoneIds.length > 0) {
    const { error: delMsIdErr } = await admin
      .from('escrow_milestones')
      .delete()
      .in('id', milestoneIds);
    if (delMsIdErr) {
      throw new Error(`Failed deleting escrow_milestones by id: ${delMsIdErr.message}`);
    }
  }
  const { error: delMsPayerErr } = await admin
    .from('escrow_milestones')
    .delete()
    .in('payer_id', userIds);
  if (delMsPayerErr) {
    throw new Error(`Failed deleting escrow_milestones by payer_id: ${delMsPayerErr.message}`);
  }
  const { error: delMsPayeeErr } = await admin
    .from('escrow_milestones')
    .delete()
    .in('payee_id', userIds);
  if (delMsPayeeErr) {
    throw new Error(`Failed deleting escrow_milestones by payee_id: ${delMsPayeeErr.message}`);
  }
  if (hostEventIds.length > 0) {
    const { error: delMsEvtErr } = await admin
      .from('escrow_milestones')
      .delete()
      .in('event_id', hostEventIds);
    if (delMsEvtErr) {
      throw new Error(`Failed deleting escrow_milestones by event_id: ${delMsEvtErr.message}`);
    }
  }
  if (bookingIds.length > 0) {
    const { error: delMsBkgErr } = await admin
      .from('escrow_milestones')
      .delete()
      .in('booking_id', bookingIds);
    if (delMsBkgErr) {
      throw new Error(`Failed deleting escrow_milestones by booking_id: ${delMsBkgErr.message}`);
    }
  }

  // Delete provider_strikes referencing test owners, events, or bookings (S11c; tolerate missing table pre-0013)
  const { error: delStrikesOwnerErr } = await admin
    .from('provider_strikes')
    .delete()
    .in('owner_profile_id', userIds);
  if (
    delStrikesOwnerErr &&
    !delStrikesOwnerErr.message.includes('provider_strikes')
  ) {
    throw new Error(
      `Failed deleting provider_strikes by owner_profile_id: ${delStrikesOwnerErr.message}`
    );
  }
  if (hostEventIds.length > 0) {
    const { error: delStrikesEvtErr } = await admin
      .from('provider_strikes')
      .delete()
      .in('event_id', hostEventIds);
    if (
      delStrikesEvtErr &&
      !delStrikesEvtErr.message.includes('provider_strikes')
    ) {
      throw new Error(
        `Failed deleting provider_strikes by event_id: ${delStrikesEvtErr.message}`
      );
    }
  }
  if (bookingIds.length > 0) {
    const { error: delStrikesBkgErr } = await admin
      .from('provider_strikes')
      .delete()
      .in('booking_id', bookingIds);
    if (
      delStrikesBkgErr &&
      !delStrikesBkgErr.message.includes('provider_strikes')
    ) {
      throw new Error(
        `Failed deleting provider_strikes by booking_id: ${delStrikesBkgErr.message}`
      );
    }
  }

  // bookings uses ON DELETE RESTRICT on event_id, company_id, vendor_id, rfq_id, quotation_id
  if (bookingIds.length > 0) {
    const { error: delBkgErr } = await admin
      .from('bookings')
      .delete()
      .in('id', bookingIds);
    if (delBkgErr) {
      throw new Error(`Failed deleting bookings: ${delBkgErr.message}`);
    }
  }

  if (companyIds.length > 0) {
    const { error: delRfqCompErr } = await admin
      .from('rfqs')
      .delete()
      .in('company_id', companyIds);
    if (delRfqCompErr) {
      throw new Error(`Failed deleting rfqs by company_id: ${delRfqCompErr.message}`);
    }
  }
  if (vendorIds.length > 0) {
    const { error: delRfqVendErr } = await admin
      .from('rfqs')
      .delete()
      .in('vendor_id', vendorIds);
    if (delRfqVendErr) {
      throw new Error(`Failed deleting rfqs by vendor_id: ${delRfqVendErr.message}`);
    }
  }
  if (hostEventIds.length > 0) {
    const { error: delRfqEvtErr } = await admin
      .from('rfqs')
      .delete()
      .in('event_id', hostEventIds);
    if (delRfqEvtErr) {
      throw new Error(`Failed deleting rfqs by event_id: ${delRfqEvtErr.message}`);
    }
    const { error: clrEvtWinErr } = await admin
      .from('events')
      .update({ winning_bid_id: null, awarded_company_id: null })
      .in('id', hostEventIds);
    if (clrEvtWinErr) {
      throw new Error(`Failed clearing events award refs: ${clrEvtWinErr.message}`);
    }
    const { error: delBidEvtErr } = await admin
      .from('bids')
      .delete()
      .in('event_id', hostEventIds);
    if (delBidEvtErr) {
      throw new Error(`Failed deleting bids by event_id: ${delBidEvtErr.message}`);
    }
  }
  if (companyIds.length > 0) {
    const { error: clrEvtCompErr } = await admin
      .from('events')
      .update({ winning_bid_id: null, awarded_company_id: null })
      .in('awarded_company_id', companyIds);
    if (clrEvtCompErr) {
      throw new Error(`Failed clearing events by awarded_company_id: ${clrEvtCompErr.message}`);
    }
    const { error: delBidCompErr } = await admin
      .from('bids')
      .delete()
      .in('company_id', companyIds);
    if (delBidCompErr) {
      throw new Error(`Failed deleting bids by company_id: ${delBidCompErr.message}`);
    }
  }
  if (hostEventIds.length > 0) {
    const { error: delEvtErr } = await admin
      .from('events')
      .delete()
      .in('id', hostEventIds);
    if (delEvtErr) {
      throw new Error(`Failed deleting events: ${delEvtErr.message}`);
    }
  }

  const auditEntityIds = [...entityIds, ...bookingIds, ...hostEventIds];
  if (auditEntityIds.length > 0) {
    await admin.from('audit_logs').delete().in('entity_id', auditEntityIds);
  }
  await admin.from('audit_logs').delete().in('actor_id', userIds);

  // Clean up per-user/email rate-limit buckets created by throwaway test accounts
  const rateLimitKeys: string[] = [];
  for (const u of toDelete) {
    const uid = u.id.toLowerCase();
    rateLimitKeys.push(`upload:${uid}`);
    rateLimitKeys.push(`upload:admin:${uid}`);
    rateLimitKeys.push(`event-draft:${uid}`);
    rateLimitKeys.push(`event-action:${uid}`);
    rateLimitKeys.push(`bid-submit:${uid}`);
    rateLimitKeys.push(`bid-manage:${uid}`);
    rateLimitKeys.push(`event-invite:${uid}`);
    rateLimitKeys.push(`invite-decline:${uid}`);
    rateLimitKeys.push(`bid-decision:${uid}`);
    rateLimitKeys.push(`bid-notes:${uid}`);
    rateLimitKeys.push(`event-award:${uid}`);
    rateLimitKeys.push(`vendor-service:${uid}`);
    rateLimitKeys.push(`vendor-service-status:${uid}`);
    rateLimitKeys.push(`vendor-availability:${uid}`);
    rateLimitKeys.push(`rfq:${uid}`);
    rateLimitKeys.push(`rfq-manage:${uid}`);
    rateLimitKeys.push(`quotation-submit:${uid}`);
    rateLimitKeys.push(`quotation-negotiate:${uid}`);
    rateLimitKeys.push(`quotation-accept:${uid}`);
    rateLimitKeys.push(`booking-action:${uid}`);
    rateLimitKeys.push(`task-write:${uid}`);
    rateLimitKeys.push(`task-reorder:${uid}`);
    rateLimitKeys.push(`event-complete:${uid}`);
    rateLimitKeys.push(`pay:${uid}`);
    rateLimitKeys.push(`pay-reconcile:${uid}`);
    rateLimitKeys.push(`pay-status:${uid}`);
    rateLimitKeys.push(`release-request:${uid}`);
    rateLimitKeys.push(`release-approve:${uid}`);
    rateLimitKeys.push(`cancel-preview:${uid}`);
    rateLimitKeys.push(`cancel-action:${uid}`);
    rateLimitKeys.push(`msg:${uid}`);
    rateLimitKeys.push(`msg-action:${uid}`);
    rateLimitKeys.push(`mark-read:${uid}`);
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

  let removedStorageObjects = removedChatAttachmentObjects;
  const deletedEmails: string[] = [];

  for (const u of toDelete) {
    const safeEmail = assertPlankoriTestEmail(u.email ?? '');
    removedStorageObjects += await cleanupUserStorageObjects(admin, u.id);
    let lastErrMessage: string | null = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const { error } = await admin.auth.admin.deleteUser(u.id);
        if (!error) {
          lastErrMessage = null;
          break;
        }
        lastErrMessage = error.message;
        const isTransient =
          /fetch failed|econnreset|etimedout|und_err_/i.test(error.message);
        if (!isTransient || attempt === 2) break;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        lastErrMessage = msg;
        const isTransient = /fetch failed|econnreset|etimedout|und_err_/i.test(msg);
        if (!isTransient || attempt === 2) break;
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (lastErrMessage) {
      throw new Error(`Failed to delete test user ${safeEmail}: ${lastErrMessage}`);
    }
    deletedEmails.push(safeEmail);
    SCOPED_CLIENT_CACHE.delete(safeEmail.trim().toLowerCase());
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
      published_at:
        params.status && params.status !== 'draft'
          ? new Date().toISOString()
          : null,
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
      published_at: new Date().toISOString(),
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

export type RfqRowAdmin = Database['public']['Tables']['rfqs']['Row'];
export type QuotationRowAdmin =
  Database['public']['Tables']['quotations']['Row'];
export type BookingRowAdmin = Database['public']['Tables']['bookings']['Row'];

const SCOPED_CLIENT_CACHE = new Map<
  string,
  { client: SupabaseClient<Database>; expiresAt: number }
>();
const SCOPED_CLIENT_CACHE_TTL_MS = 10 * 60 * 1000;

async function createScopedUserClientForSeedHelper(
  email: string,
  password: string
): Promise<SupabaseClient<Database>> {
  const normalizedEmail = email.trim().toLowerCase();
  const cached = SCOPED_CLIENT_CACHE.get(normalizedEmail);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.client;
  }

  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const signInClient = createClient<Database>(
    env.supabaseUrl,
    env.supabaseAnonKey,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );

  const retryDelaysMs = [4_000, 10_000, 20_000];
  let lastErrorMessage = 'no session';
  let accessToken: string | null = null;

  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    const { data, error } = await signInClient.auth.signInWithPassword({
      email: normalizedEmail,
      password,
    });
    if (!error && data.session) {
      accessToken = data.session.access_token;
      break;
    }
    lastErrorMessage = error?.message ?? 'no session';
    const isRateLimit = /rate limit/i.test(lastErrorMessage);
    if (!isRateLimit || attempt === retryDelaysMs.length) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, retryDelaysMs[attempt]));
  }

  if (!accessToken) {
    throw new Error(
      `Failed sign-in for seed/E2E helper (${email}): ${lastErrorMessage}`
    );
  }

  const scoped = createClient<Database>(env.supabaseUrl, env.supabaseAnonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  });
  SCOPED_CLIENT_CACHE.set(normalizedEmail, {
    client: scoped,
    expiresAt: Date.now() + SCOPED_CLIENT_CACHE_TTL_MS,
  });
  return scoped;
}

export async function setUserPlanWithAdmin(
  subscriberId: string,
  planCode: string,
  status: Database['public']['Enums']['subscription_status'] = 'active'
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data: plan, error: planErr } = await admin
    .from('subscription_plans')
    .select('id')
    .eq('code', planCode)
    .single();
  if (planErr || !plan) {
    throw new Error(
      `Failed finding subscription plan "${planCode}": ${planErr?.message ?? 'none'}`
    );
  }

  const now = new Date();
  const in30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const { error } = await admin
    .from('subscriptions')
    .update({
      plan_id: plan.id,
      status,
      current_period_start: now.toISOString(),
      current_period_end: in30Days.toISOString(),
      grace_period_end: status === 'past_due' ? in30Days.toISOString() : null,
    })
    .eq('subscriber_id', subscriberId);

  if (error) {
    throw new Error(`Failed setting user plan ${planCode}: ${error.message}`);
  }
}

export async function setSubscriptionUsageWithAdmin(
  subscriberId: string,
  counts: {
    events_posted_count?: number;
    bids_submitted_count?: number;
    rfqs_sent_count?: number;
    quotations_submitted_count?: number;
  },
  periodMonth: string = getCurrentMonthStartInDhaka()
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { error } = await admin.from('subscription_usage').upsert(
    {
      subscriber_id: subscriberId,
      period_month: periodMonth,
      ...counts,
    },
    { onConflict: 'subscriber_id,period_month' }
  );
  if (error) {
    throw new Error(
      `Failed setting subscription_usage for ${subscriberId}: ${error.message}`
    );
  }
}

export interface ThrowawayAwardedCompanySetup {
  host: ThrowawayTestUser;
  company: ThrowawayVerifiedCompany;
  event: EventRowAdmin;
  bidId: string;
}

/**
 * Creates a throwaway host + published event + throwaway verified company,
 * submits a real bid and awards it via real RPCs so Track 1 milestones exist
 * cleanly before running S7 RFQ tests.
 */
export async function createThrowawayAwardedCompanySetup(params: {
  runId: string;
  labelPrefix?: string;
  eventTitle?: string;
  eventDate: string;
  eventEndDate?: string | null;
  awardAmount?: number;
  companyPlanCode?: 'company_free' | 'company_pro';
  addressLine?: string;
}): Promise<ThrowawayAwardedCompanySetup> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const prefix = params.labelPrefix ?? 's7';
  const hostEmail = `e2e.${prefix}.host.${params.runId}${PLANKORI_TEST_EMAIL_SUFFIX}`;
  const compEmail = `e2e.${prefix}.comp.${params.runId}${PLANKORI_TEST_EMAIL_SUFFIX}`;

  const host = await createThrowawayTestUser({
    email: hostEmail,
    role: 'host',
    fullName: `S7 Host ${params.runId}`,
  });
  await setUserPhoneWithAdmin(host.userId, '+8801711900001');

  const company = await createThrowawayVerifiedCompany({
    email: compEmail,
    fullName: `S7 Company Lead ${params.runId}`,
    businessName: `S7 Events Ltd ${params.runId}`,
  });
  await setUserPhoneWithAdmin(company.userId, '+8801711900002');
  // Company must hold company_pro during submit_bid under S10 gating; apply any requested post-award plan afterward.
  await setUserPlanWithAdmin(company.userId, 'company_pro');

  const biddingDeadline = new Date(
    Date.now() + 2 * 24 * 60 * 60 * 1000
  ).toISOString();
  const validUntil = new Date(
    Date.now() + 9 * 24 * 60 * 60 * 1000
  ).toISOString();
  const awardAmount = params.awardAmount ?? 500_000;

  const publishedEvent = await publishEventForTestHostWithAdmin({
    hostId: host.userId,
    title: params.eventTitle ?? `S7 Wedding Celebration ${params.runId}`,
    eventDate: params.eventDate,
    biddingDeadline,
    division: 'Dhaka',
    district: 'Dhaka',
    venueName: 'Sena Malancha Hall',
    addressLine:
      params.addressLine ?? 'House 45, Road 7, Cantonment, Dhaka 1206',
    guestCount: 300,
    budgetMin: Math.round(awardAmount * 0.8),
    budgetMax: Math.round(awardAmount * 1.4),
  });

  if (params.eventEndDate) {
    await setEventDateWithAdmin(
      publishedEvent.id,
      params.eventDate,
      params.eventEndDate
    );
  }

  const [hostClient, compClient] = await Promise.all([
    createScopedUserClientForSeedHelper(host.email, env.seedUserPassword),
    createScopedUserClientForSeedHelper(company.email, env.seedUserPassword),
  ]);

  const { data: bidId, error: bidErr } = await compClient.rpc('submit_bid', {
    p_event_id: publishedEvent.id,
    p_proposed_amount: awardAmount,
    p_cover_letter:
      'Complete turnkey event production covering floral stage, royal catering, sound, and photography.',
    p_package_details: [
      {
        title: 'Turnkey Event Management',
        description: 'Stage, catering supervision, AV & logistics',
        quantity: 1,
        unit_price: awardAmount,
      },
    ],
    p_proposed_timeline: [
      { title: 'Vendor Sourcing', due_date: null, notes: 'S7 setup' },
    ],
    p_valid_until: validUntil,
  });
  if (bidErr || !bidId) {
    throw new Error(`Helper submit_bid failed: ${bidErr?.message ?? 'none'}`);
  }

  const { error: awardErr } = await hostClient.rpc('award_event_to_bid', {
    p_event_id: publishedEvent.id,
    p_bid_id: bidId,
  });
  if (awardErr) {
    throw new Error(`Helper award_event_to_bid failed: ${awardErr.message}`);
  }

  if (params.companyPlanCode && params.companyPlanCode !== 'company_pro') {
    await setUserPlanWithAdmin(company.userId, params.companyPlanCode);
  }

  const { data: awardedEvent, error: reloadErr } = await admin
    .from('events')
    .select('*')
    .eq('id', publishedEvent.id)
    .single();
  if (reloadErr || !awardedEvent) {
    throw new Error(
      `Failed reloading awarded event ${publishedEvent.id}: ${reloadErr?.message ?? 'none'}`
    );
  }

  return {
    host,
    company,
    event: awardedEvent,
    bidId,
  };
}

export async function seedBookingWithAdmin(params: {
  eventId: string;
  companyId: string;
  vendorId: string;
  vendorServiceId?: string | null;
  categoryId: string;
  serviceDate: string;
  serviceEndDate?: string | null;
  agreedAmount: number;
  commissionRatePct?: number;
  deliveryAddress?: string;
  status?: BookingStatus;
  bookingReference?: string;
}): Promise<{ rfqId: string; quotationId: string; booking: BookingRowAdmin }> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const deadlineIso = new Date(
    Date.now() + 72 * 60 * 60 * 1000
  ).toISOString();
  const validUntilIso = new Date(
    Date.now() + 7 * 24 * 60 * 60 * 1000
  ).toISOString();

  const { data: rfq, error: rfqErr } = await admin
    .from('rfqs')
    .insert({
      event_id: params.eventId,
      company_id: params.companyId,
      vendor_id: params.vendorId,
      vendor_service_id: params.vendorServiceId ?? null,
      category_id: params.categoryId,
      title: `Seeded Booking Conflict Check (${params.status ?? 'confirmed'})`,
      requirements_description:
        'Automated booking seed for S7 conflict and concurrency verification.',
      service_date: params.serviceDate,
      guest_or_unit_count: 100,
      delivery_location: 'Dhaka Convention Hall',
      response_deadline: deadlineIso,
      status: 'accepted',
    })
    .select('id')
    .single();

  if (rfqErr || !rfq) {
    throw new Error(
      `seedBookingWithAdmin rfq insert failed: ${rfqErr?.message ?? 'unknown'}`
    );
  }

  const { data: quote, error: qErr } = await admin
    .from('quotations')
    .insert({
      rfq_id: rfq.id,
      vendor_id: params.vendorId,
      quoted_amount: params.agreedAmount,
      line_items: [
        {
          title: 'Seeded Package',
          description: '',
          quantity: 1,
          unit_price: params.agreedAmount,
        },
      ],
      revision_number: 1,
      negotiation_history: [
        {
          seq: 1,
          actor: 'vendor',
          action: 'quote',
          amount: params.agreedAmount,
          note: null,
          at: new Date().toISOString(),
        },
      ],
      valid_until: validUntilIso,
      status: 'accepted',
      accepted_at: new Date().toISOString(),
    })
    .select('id')
    .single();

  if (qErr || !quote) {
    throw new Error(
      `seedBookingWithAdmin quote insert failed: ${qErr?.message ?? 'unknown'}`
    );
  }

  const status = params.status ?? 'confirmed';
  const ref =
    params.bookingReference ??
    `BK-TEST-${Math.floor(10000 + Math.random() * 89999)}`;

  const { data: booking, error: bkgErr } = await admin
    .from('bookings')
    .insert({
      booking_reference: ref,
      event_id: params.eventId,
      company_id: params.companyId,
      vendor_id: params.vendorId,
      rfq_id: rfq.id,
      quotation_id: quote.id,
      vendor_service_id: params.vendorServiceId ?? null,
      service_date: params.serviceDate,
      service_end_date: params.serviceEndDate ?? null,
      agreed_amount: params.agreedAmount,
      commission_rate_pct: params.commissionRatePct ?? 3,
      delivery_address:
        params.deliveryAddress ?? 'Banani Road 11, Dhaka 1213',
      status,
      confirmed_at: status === 'confirmed' ? new Date().toISOString() : null,
    })
    .select('*')
    .single();

  if (bkgErr || !booking) {
    throw new Error(
      `seedBookingWithAdmin booking insert failed: ${bkgErr?.message ?? 'unknown'}`
    );
  }

  return { rfqId: rfq.id, quotationId: quote.id, booking };
}

export async function updateRfqDeadlineWithAdmin(
  rfqId: string,
  responseDeadlineIso: string
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { error } = await admin
    .from('rfqs')
    .update({ response_deadline: responseDeadlineIso })
    .eq('id', rfqId);
  if (error) {
    throw new Error(`Failed updating rfq deadline: ${error.message}`);
  }
}

export async function updateQuotationValidUntilWithAdmin(
  quotationId: string,
  validUntilIso: string
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { error } = await admin
    .from('quotations')
    .update({ valid_until: validUntilIso })
    .eq('id', quotationId);
  if (error) {
    throw new Error(`Failed updating quotation valid_until: ${error.message}`);
  }
}

export async function readRfqByIdWithAdmin(
  rfqId: string
): Promise<RfqRowAdmin | null> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('rfqs')
    .select('*')
    .eq('id', rfqId)
    .maybeSingle();
  return data;
}

export async function readQuotationByIdWithAdmin(
  quotationId: string
): Promise<QuotationRowAdmin | null> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('quotations')
    .select('*')
    .eq('id', quotationId)
    .maybeSingle();
  return data;
}

export async function readBookingByRfqIdWithAdmin(
  rfqId: string
): Promise<BookingRowAdmin | null> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('bookings')
    .select('*')
    .eq('rfq_id', rfqId)
    .maybeSingle();
  return data;
}

export async function readTrack2MilestonesForBookingWithAdmin(
  bookingId: string
): Promise<EscrowMilestoneRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('escrow_milestones')
    .select('*')
    .eq('booking_id', bookingId)
    .eq('track', 'company_to_vendor')
    .order('sequence_order', { ascending: true });
  return data ?? [];
}

export async function listRfqsForCompanyWithAdmin(
  companyId: string
): Promise<RfqRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('rfqs')
    .select('*')
    .eq('company_id', companyId)
    .order('created_at', { ascending: false });
  return data ?? [];
}

export async function listRfqsForVendorWithAdmin(
  vendorId: string
): Promise<RfqRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('rfqs')
    .select('*')
    .eq('vendor_id', vendorId)
    .order('created_at', { ascending: false });
  return data ?? [];
}

export type EventTaskRowAdmin =
  Database['public']['Tables']['event_tasks']['Row'];
export type AuditLogRowAdmin =
  Database['public']['Tables']['audit_logs']['Row'];

export interface ThrowawayPendingBookingSetup extends ThrowawayAwardedCompanySetup {
  vendor: ThrowawayVerifiedVendor;
  categoryId: string;
  rfqId: string;
  quotationId: string;
  booking: BookingRowAdmin;
}

/**
 * Creates an awarded event + verified vendor + accepted quotation -> real pending_advance booking
 * with Track 2 milestones via production RPCs (send_rfq, submit_quotation, accept_quotation).
 */
export async function createThrowawayPendingBookingSetup(params: {
  runId: string;
  labelPrefix?: string;
  eventTitle?: string;
  eventDate: string;
  serviceDate?: string;
  serviceEndDate?: string | null;
  categorySlug?: string;
  agreedAmount?: number;
  vendorPlanCode?: 'vendor_free' | 'vendor_pro';
  companyPlanCode?: 'company_free' | 'company_pro';
}): Promise<ThrowawayPendingBookingSetup> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const prefix = params.labelPrefix ?? 's8';
  const categorySlug = params.categorySlug ?? 'catering';
  const agreedAmount = params.agreedAmount ?? 120_000;
  const serviceDate = params.serviceDate ?? params.eventDate;

  const awarded = await createThrowawayAwardedCompanySetup({
    runId: params.runId,
    labelPrefix: prefix,
    eventTitle: params.eventTitle ?? `S8 Event ${params.runId}`,
    eventDate: params.eventDate,
    eventEndDate: params.serviceEndDate ?? null,
    awardAmount: Math.max(agreedAmount * 2, 400_000),
    companyPlanCode: 'company_pro',
  });

  const vendEmail = `e2e.${prefix}.vend.${params.runId}${PLANKORI_TEST_EMAIL_SUFFIX}`;
  const vendor = await createThrowawayVerifiedVendor({
    email: vendEmail,
    fullName: `S8 Vendor Owner ${params.runId}`,
    businessName: `S8 Catering Studio ${params.runId}`,
    primaryCategorySlug: categorySlug,
  });
  await setUserPhoneWithAdmin(vendor.userId, '+8801711900003');
  // Vendor must hold vendor_pro during send_rfq / submit_quotation under S10 gating; apply requested plan afterward.
  await setUserPlanWithAdmin(vendor.userId, 'vendor_pro');

  const categoryId = await getVendorCategoryIdBySlugWithAdmin(categorySlug);
  const service = await seedVendorServiceWithAdmin({
    vendorId: vendor.vendorId,
    categoryId,
    title: `S8 Package ${params.runId}`,
    basePrice: agreedAmount,
    isActive: true,
  });

  const [compClient, vendClient] = await Promise.all([
    createScopedUserClientForSeedHelper(awarded.company.email, env.seedUserPassword),
    createScopedUserClientForSeedHelper(vendor.email, env.seedUserPassword),
  ]);

  const deadlineIso = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
  const validUntilIso = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  const { data: rfqId, error: rfqErr } = await compClient.rpc('send_rfq', {
    p_event_id: awarded.event.id,
    p_vendor_id: vendor.vendorId,
    p_category_id: categoryId,
    p_vendor_service_id: service.id,
    p_title: `S8 RFQ ${params.runId}`,
    p_requirements:
      'Turnkey service delivery with punctual gate arrival and setup handover.',
    p_service_date: serviceDate,
    p_guest_or_unit_count: 150,
    p_target_budget: agreedAmount,
    p_delivery_location: 'Gulshan 2, Dhaka',
    p_response_deadline: deadlineIso,
  });
  if (rfqErr || !rfqId) {
    throw new Error(`Helper send_rfq failed: ${rfqErr?.message ?? 'none'}`);
  }

  const { data: quoteId, error: qErr } = await vendClient.rpc('submit_quotation', {
    p_rfq_id: rfqId,
    p_quoted_amount: agreedAmount,
    p_line_items: [
      {
        title: 'S8 Service Package',
        description: 'Setup, crew and service',
        quantity: 1,
        unit_price: agreedAmount,
      },
    ],
    p_inclusions: 'Setup and full event service crew included.',
    p_exclusions: 'External generator rental.',
    p_terms: 'Balance settled on milestone schedule.',
    p_valid_until: validUntilIso,
  });
  if (qErr || !quoteId) {
    throw new Error(`Helper submit_quotation failed: ${qErr?.message ?? 'none'}`);
  }

  const { data: acceptData, error: accErr } = await compClient.rpc('accept_quotation', {
    p_quotation_id: quoteId,
  });
  const acceptObj =
    typeof acceptData === 'object' &&
    acceptData !== null &&
    !Array.isArray(acceptData)
      ? (acceptData as Record<string, unknown>)
      : null;
  const bookingId =
    typeof acceptObj?.booking_id === 'string' ? acceptObj.booking_id : null;

  if (accErr || !bookingId) {
    throw new Error(`Helper accept_quotation failed: ${accErr?.message ?? 'none'}`);
  }

  if (params.companyPlanCode && params.companyPlanCode !== 'company_pro') {
    await setUserPlanWithAdmin(awarded.company.userId, params.companyPlanCode);
  }
  if (params.vendorPlanCode && params.vendorPlanCode !== 'vendor_pro') {
    await setUserPlanWithAdmin(vendor.userId, params.vendorPlanCode);
  }

  if (params.serviceEndDate !== undefined) {
    const { error: endDateErr } = await admin
      .from('bookings')
      .update({ service_end_date: params.serviceEndDate })
      .eq('id', bookingId);
    if (endDateErr) {
      throw new Error(`Helper set booking service_end_date failed: ${endDateErr.message}`);
    }
  }

  const { data: booking, error: bkgErr } = await admin
    .from('bookings')
    .select('*')
    .eq('id', bookingId)
    .single();
  if (bkgErr || !booking) {
    throw new Error(`Helper reload booking failed: ${bkgErr?.message ?? 'none'}`);
  }

  return {
    ...awarded,
    vendor,
    categoryId,
    rfqId,
    quotationId: quoteId,
    booking,
  };
}

export async function confirmBookingWithAdmin(
  bookingId: string
): Promise<BookingStatus> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin.rpc('confirm_booking', {
    p_booking_id: bookingId,
  });
  if (error || !data) {
    throw new Error(`confirm_booking failed: ${error?.message ?? 'none'}`);
  }
  return data;
}

export async function releaseBookingDatesWithAdmin(
  bookingId: string
): Promise<number> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin.rpc('release_booking_dates', {
    p_booking_id: bookingId,
  });
  if (error || data === null) {
    throw new Error(`release_booking_dates failed: ${error?.message ?? 'none'}`);
  }
  return data;
}

/**
 * S8 T1 helper simulating S11 verified payment funding of Track 1 advance:
 * kept as the fast service-role shortcut for S8/S9 non-payment specs.
 * S11a payment specs use live mock-gateway checkout or fundMilestoneViaMockCompleteWithAdmin.
 */
export async function simulateAdvanceFunded(eventId: string): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);

  const { error: msErr } = await admin
    .from('escrow_milestones')
    .update({ status: 'funded', funded_at: new Date().toISOString() })
    .eq('event_id', eventId)
    .eq('track', 'host_to_company')
    .eq('milestone_type', 'advance');
  if (msErr) {
    throw new Error(`simulateAdvanceFunded milestone update failed: ${msErr.message}`);
  }

  const { error: evtErr } = await admin
    .from('events')
    .update({ status: 'in_progress' })
    .eq('id', eventId);
  if (evtErr) {
    throw new Error(`simulateAdvanceFunded event update failed: ${evtErr.message}`);
  }

  const { data: pendingBookings, error: bkgListErr } = await admin
    .from('bookings')
    .select('id')
    .eq('event_id', eventId)
    .eq('status', 'pending_advance');
  if (bkgListErr) {
    throw new Error(`simulateAdvanceFunded booking list failed: ${bkgListErr.message}`);
  }

  for (const row of pendingBookings ?? []) {
    await confirmBookingWithAdmin(row.id);
    const { error: t2AdvErr } = await admin
      .from('escrow_milestones')
      .update({ status: 'funded', funded_at: new Date().toISOString() })
      .eq('booking_id', row.id)
      .eq('track', 'company_to_vendor')
      .eq('milestone_type', 'advance')
      .eq('status', 'pending');
    if (t2AdvErr) {
      throw new Error(`simulateAdvanceFunded Track 2 advance update failed: ${t2AdvErr.message}`);
    }
  }
}

export async function shiftBookingServiceDateWithAdmin(
  bookingId: string,
  serviceDate: string,
  serviceEndDate?: string | null
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { error } = await admin
    .from('bookings')
    .update({
      service_date: serviceDate,
      ...(serviceEndDate !== undefined
        ? { service_end_date: serviceEndDate }
        : {}),
    })
    .eq('id', bookingId);
  if (error) {
    throw new Error(`shiftBookingServiceDateWithAdmin failed: ${error.message}`);
  }
}

export async function setEventStatusWithAdmin(
  eventId: string,
  status: EventStatus,
  extra?: {
    ready_for_completion_at?: string | null;
    completed_at?: string | null;
  }
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { error } = await admin
    .from('events')
    .update({
      status,
      ...(extra ?? {}),
    })
    .eq('id', eventId);
  if (error) {
    throw new Error(`setEventStatusWithAdmin failed: ${error.message}`);
  }
}

export async function readBookingByIdWithAdmin(
  bookingId: string
): Promise<BookingRowAdmin | null> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('bookings')
    .select('*')
    .eq('id', bookingId)
    .maybeSingle();
  return data;
}

export async function listBookingsForCompanyWithAdmin(
  companyId: string
): Promise<BookingRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('bookings')
    .select('*')
    .eq('company_id', companyId)
    .order('created_at', { ascending: false });
  return data ?? [];
}

export async function listBookingsForVendorWithAdmin(
  vendorId: string
): Promise<BookingRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('bookings')
    .select('*')
    .eq('vendor_id', vendorId)
    .order('created_at', { ascending: false });
  return data ?? [];
}

export async function listEventTasksForEventWithAdmin(
  eventId: string
): Promise<EventTaskRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('event_tasks')
    .select('*')
    .eq('event_id', eventId)
    .order('display_order', { ascending: true });
  return data ?? [];
}

export async function setMilestoneStatusWithAdmin(
  milestoneId: string,
  status: MilestoneStatus
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { error } = await admin
    .from('escrow_milestones')
    .update({ status })
    .eq('id', milestoneId);
  if (error) {
    throw new Error(`setMilestoneStatusWithAdmin failed: ${error.message}`);
  }
}

export async function listAuditLogsForEntityWithAdmin(
  entityId: string
): Promise<AuditLogRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('audit_logs')
    .select('*')
    .eq('entity_id', entityId)
    .order('created_at', { ascending: false });
  return data ?? [];
}

export async function readCompanyByIdWithAdmin(
  companyId: string
): Promise<CompanyRow | null> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('companies')
    .select('*')
    .eq('id', companyId)
    .maybeSingle();
  return data;
}

export async function readVendorByIdWithAdmin(
  vendorId: string
): Promise<VendorRow | null> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('vendors')
    .select('*')
    .eq('id', vendorId)
    .maybeSingle();
  return data;
}

export type { TaskStatus };

// ---------------------------------------------------------------------------
// S9 E2E Admin Helpers (Chat, Notifications & Email Dispatch Verification)
// ---------------------------------------------------------------------------

export type ConversationRowAdmin =
  Database['public']['Tables']['conversations']['Row'];
export type MessageRowAdmin = Database['public']['Tables']['messages']['Row'];
export type NotificationRowAdmin =
  Database['public']['Tables']['notifications']['Row'];

export async function simulateEventInProgressWithAdmin(
  eventId: string
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { error } = await admin
    .from('events')
    .update({ status: 'in_progress' })
    .eq('id', eventId);
  if (error) {
    throw new Error(`simulateEventInProgressWithAdmin failed: ${error.message}`);
  }
}

export async function listConversationsForUserWithAdmin(
  userId: string
): Promise<ConversationRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data: partRows } = await admin
    .from('conversation_participants')
    .select('conversation_id')
    .eq('profile_id', userId);
  const ids = (partRows ?? []).map((r) => r.conversation_id);
  if (ids.length === 0) return [];
  const { data } = await admin
    .from('conversations')
    .select('*')
    .in('id', ids)
    .order('last_message_at', { ascending: false, nullsFirst: false });
  return data ?? [];
}

export async function findConversationByEventAndCompanyWithAdmin(
  eventId: string,
  companyId: string
): Promise<ConversationRowAdmin | null> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('conversations')
    .select('*')
    .eq('type', 'host_company' satisfies ConversationType)
    .eq('event_id', eventId)
    .eq('company_id', companyId)
    .maybeSingle();
  return data;
}

export async function findConversationByRfqWithAdmin(
  rfqId: string
): Promise<ConversationRowAdmin | null> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('conversations')
    .select('*')
    .eq('type', 'company_vendor' satisfies ConversationType)
    .eq('rfq_id', rfqId)
    .maybeSingle();
  return data;
}

export async function listMessagesForConversationWithAdmin(
  conversationId: string
): Promise<MessageRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true });
  return data ?? [];
}

export async function seedBulkMessagesWithAdmin(input: {
  conversationId: string;
  senderId: string;
  count: number;
  prefix?: string;
}): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const prefix = input.prefix ?? 'Archive msg';
  const baseMs = Date.now() - input.count * 60_000;
  const rows: Database['public']['Tables']['messages']['Insert'][] = [];

  for (let i = 0; i < input.count; i += 1) {
    rows.push({
      conversation_id: input.conversationId,
      sender_id: input.senderId,
      body: `${prefix} #${String(i + 1).padStart(2, '0')}`,
      is_system_message: false,
      is_redacted: false,
      created_at: new Date(baseMs + i * 1000).toISOString(),
    });
  }

  const { error } = await admin.from('messages').insert(rows);
  if (error) {
    throw new Error(`seedBulkMessagesWithAdmin failed: ${error.message}`);
  }
}

export async function listNotificationsForUserWithAdmin(
  userId: string
): Promise<NotificationRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('notifications')
    .select('*')
    .eq('recipient_id', userId)
    .order('created_at', { ascending: false });
  return data ?? [];
}

export async function getNotificationByIdWithAdmin(
  notificationId: string
): Promise<NotificationRowAdmin | null> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('notifications')
    .select('*')
    .eq('id', notificationId)
    .maybeSingle();
  return data;
}

export async function seedNotificationWithAdmin(input: {
  recipientId: string;
  type: NotificationType;
  title: string;
  body: string;
  actionUrl?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  params?: Record<string, Json>;
  isRead?: boolean;
  emailRequired?: boolean;
  emailSent?: boolean;
}): Promise<NotificationRowAdmin> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin
    .from('notifications')
    .insert({
      recipient_id: input.recipientId,
      type: input.type,
      title: input.title,
      body: input.body,
      action_url: input.actionUrl ?? null,
      entity_type: input.entityType ?? null,
      entity_id: input.entityId ?? null,
      params: (input.params ?? {}) as Json,
      is_read: input.isRead ?? false,
      read_at: input.isRead ? new Date().toISOString() : null,
      email_required: input.emailRequired ?? false,
      email_sent: input.emailSent ?? false,
      emailed_at: input.emailSent ? new Date().toISOString() : null,
    })
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(
      `seedNotificationWithAdmin failed: ${error?.message ?? 'no row'}`
    );
  }
  return data;
}

export async function resetUserChatRateLimitsWithAdmin(
  userId: string
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const uid = userId.trim().toLowerCase();
  await admin
    .from('rate_limit_buckets')
    .delete()
    .in('key', [`msg:${uid}`, `msg-action:${uid}`, `mark-read:${uid}`, `upload:${uid}`]);
}

export async function deleteRateLimitKeysWithAdmin(
  keys: readonly string[]
): Promise<void> {
  if (keys.length === 0) return;
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  await admin.from('rate_limit_buckets').delete().in('key', [...keys]);
}

export async function getPlatformCommissionRateWithAdmin(
  party: 'company' | 'vendor'
): Promise<number> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const key =
    party === 'company' ? 'commission_company_pct' : 'commission_vendor_pct';
  const { data, error } = await admin
    .from('platform_settings')
    .select('value_numeric')
    .eq('key', key)
    .single();
  if (error || !data) {
    throw new Error(`Failed reading ${key}: ${error?.message ?? 'missing'}`);
  }
  return Number(data.value_numeric);
}

export async function setPlatformCommissionRateWithAdmin(
  party: 'company' | 'vendor',
  pct: number
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const key =
    party === 'company' ? 'commission_company_pct' : 'commission_vendor_pct';
  const { error } = await admin
    .from('platform_settings')
    .upsert({ key, value_numeric: pct }, { onConflict: 'key' });
  if (error) {
    throw new Error(`Failed setting ${key}=${pct}: ${error.message}`);
  }
}

export async function activateSubscriptionWithAdmin(params: {
  userId: string;
  planCode: 'host_monthly' | 'company_pro' | 'vendor_pro';
  billingCycle: 'monthly' | 'annual';
  periodStart?: string;
}): Promise<unknown> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin.rpc('activate_subscription', {
    p_user_id: params.userId,
    p_plan_code: params.planCode,
    p_billing_cycle: params.billingCycle,
    ...(params.periodStart ? { p_period_start: params.periodStart } : {}),
  });
  if (error) {
    throw new Error(`activate_subscription failed: ${error.message}`);
  }
  return data;
}

export async function processSubscriptionExpiriesWithAdmin(): Promise<unknown> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin.rpc('process_subscription_expiries');
  if (error) {
    throw new Error(`process_subscription_expiries failed: ${error.message}`);
  }
  return data;
}

export async function readUserSubscriptionRowWithAdmin(subscriberId: string) {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('subscriptions')
    .select(
      '*, subscription_plans!subscriptions_plan_id_fkey(code, tier, can_transact, max_events_lifetime, max_active_services)'
    )
    .eq('subscriber_id', subscriberId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data;
}

export async function setUserSubscriptionPeriodWithAdmin(params: {
  subscriberId: string;
  planCode: string;
  status: Database['public']['Enums']['subscription_status'];
  currentPeriodStart: string;
  currentPeriodEnd: string;
  gracePeriodEnd?: string | null;
  cancelAtPeriodEnd?: boolean;
}): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data: plan, error: planErr } = await admin
    .from('subscription_plans')
    .select('id')
    .eq('code', params.planCode)
    .single();
  if (planErr || !plan) {
    throw new Error(`Plan "${params.planCode}" not found: ${planErr?.message ?? 'missing'}`);
  }

  await admin.from('subscriptions').delete().eq('subscriber_id', params.subscriberId);

  const { error } = await admin.from('subscriptions').insert({
    subscriber_id: params.subscriberId,
    plan_id: plan.id,
    billing_cycle: 'monthly',
    status: params.status,
    current_period_start: params.currentPeriodStart,
    current_period_end: params.currentPeriodEnd,
    grace_period_end: params.gracePeriodEnd ?? null,
    cancel_at_period_end: params.cancelAtPeriodEnd ?? false,
  });
  if (error) {
    throw new Error(`Failed setting subscription dates: ${error.message}`);
  }
}

export async function listSubscriptionReminderLogsWithAdmin(
  subscriberId: string
) {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data } = await admin
    .from('notifications')
    .select('id, type, params, email_required, created_at')
    .eq('recipient_id', subscriberId)
    .eq('type', 'subscription_expiring')
    .order('created_at', { ascending: false });
  return data ?? [];
}

export async function seedEventInvitationWithAdmin(params: {
  eventId: string;
  companyId: string;
  hostId: string;
  status?: Database['public']['Enums']['invitation_status'];
  message?: string | null;
}): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { error } = await admin.from('event_invitations').insert({
    event_id: params.eventId,
    company_id: params.companyId,
    invited_by: params.hostId,
    status: params.status ?? 'pending',
    message: params.message ?? null,
  });
  if (error) {
    throw new Error(`seedEventInvitationWithAdmin failed: ${error.message}`);
  }
}

export type PaymentRowAdmin = Database['public']['Tables']['payments']['Row'];

export async function readPaymentsForMilestoneWithAdmin(
  milestoneId: string
): Promise<PaymentRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin
    .from('payments')
    .select('*')
    .eq('milestone_id', milestoneId)
    .order('created_at', { ascending: false });
  if (error) {
    throw new Error(`readPaymentsForMilestoneWithAdmin failed: ${error.message}`);
  }
  return data ?? [];
}

export async function readPaymentsForUserWithAdmin(
  userId: string
): Promise<PaymentRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin
    .from('payments')
    .select('*')
    .or(`payer_id.eq.${userId},payee_id.eq.${userId}`)
    .order('created_at', { ascending: false });
  if (error) {
    throw new Error(`readPaymentsForUserWithAdmin failed: ${error.message}`);
  }
  return data ?? [];
}

export async function readPaymentByReferenceWithAdmin(
  paymentReference: string
): Promise<PaymentRowAdmin | null> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin
    .from('payments')
    .select('*')
    .eq('payment_reference', paymentReference)
    .maybeSingle();
  if (error) {
    throw new Error(`readPaymentByReferenceWithAdmin failed: ${error.message}`);
  }
  return data;
}

export async function readRefundObligationsForMilestoneWithAdmin(
  milestoneId: string
): Promise<PaymentRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin
    .from('payments')
    .select('*')
    .eq('milestone_id', milestoneId)
    .eq('purpose', 'refund')
    .order('created_at', { ascending: false });
  if (error) {
    throw new Error(`readRefundObligationsForMilestoneWithAdmin failed: ${error.message}`);
  }
  return data ?? [];
}

export async function fundMilestoneViaMockCompleteWithAdmin(params: {
  milestoneId: string;
  payerEmail: string;
  gateway?: Database['public']['Enums']['payment_gateway'];
  trxId?: string;
}): Promise<Record<string, unknown>> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const gateway = params.gateway ?? 'sslcommerz';

  const userClient = await createScopedUserClientForSeedHelper(
    params.payerEmail,
    env.seedUserPassword
  );

  const { data: sessionData, error: sessErr } = await userClient.rpc(
    'create_payment_session',
    {
      p_milestone_id: params.milestoneId,
      p_gateway: gateway,
    }
  );
  const sessObj =
    typeof sessionData === 'object' &&
    sessionData !== null &&
    !Array.isArray(sessionData)
      ? (sessionData as Record<string, unknown>)
      : null;
  const paymentRef =
    typeof sessObj?.payment_reference === 'string'
      ? sessObj.payment_reference
      : null;
  const rawAmount = sessObj?.amount ?? sessObj?.gross_amount;
  const grossAmount =
    typeof rawAmount === 'number' ? rawAmount : Number(rawAmount ?? 0);

  if (sessErr) {
    throw new Error(
      `fundMilestoneViaMockCompleteWithAdmin session failed: ${sessErr.message}`
    );
  }
  if (!paymentRef) {
    throw new Error(
      'fundMilestoneViaMockCompleteWithAdmin session failed: missing payment_reference'
    );
  }
  if (!Number.isFinite(grossAmount) || grossAmount <= 0) {
    throw new Error(
      `fundMilestoneViaMockCompleteWithAdmin session failed: invalid amount (${String(rawAmount)})`
    );
  }

  const suffix = randomBytes(4).toString('hex').toUpperCase();
  const trxId =
    params.trxId ??
    (gateway === 'sslcommerz' ? `MOCK-SSLC-${suffix}` : `MOCK-BKASH-${suffix}`);

  const { data: completeData, error: compErr } = await admin.rpc(
    'complete_payment',
    {
      p_payment_reference: paymentRef,
      p_gateway: gateway,
      p_verified: {
        gateway_trx_id: trxId,
        gateway_val_id: gateway === 'sslcommerz' ? `VAL-${suffix}` : null,
        amount: grossAmount.toFixed(2),
        currency: 'BDT',
        raw_payload:
          gateway === 'sslcommerz'
            ? {
                tran_id: paymentRef,
                val_id: `VAL-${suffix}`,
                status: 'VALID',
                amount: grossAmount.toFixed(2),
                currency: 'BDT',
                bank_tran_id: trxId,
              }
            : {
                paymentID: `PAY-${suffix}`,
                trxID: trxId,
                transactionStatus: 'Completed',
                amount: grossAmount.toFixed(2),
                currency: 'BDT',
                merchantInvoiceNumber: paymentRef,
              },
      },
    }
  );

  if (compErr) {
    throw new Error(
      `fundMilestoneViaMockCompleteWithAdmin complete failed: ${compErr.message}`
    );
  }

  return (
    (typeof completeData === 'object' && completeData !== null && !Array.isArray(completeData)
      ? (completeData as Record<string, unknown>)
      : {})
  );
}

export async function createScopedClientForTestUserWithAdmin(email: string) {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  return createScopedUserClientForSeedHelper(email, env.seedUserPassword);
}

// ---------------------------------------------------------------------------
// S11b E2E Admin Helpers (Release, Auto-Approval, Settlement & Ledger)
// ---------------------------------------------------------------------------

export async function setPayoutModeWithAdmin(
  mode: 'sandbox_auto' | 'admin_manual'
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const backoffsMs = [500, 1000];
  let lastErrorMessage = 'unknown error';

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const { error } = await admin.from('platform_settings').upsert(
        {
          key: 'payout_mode',
          value_numeric: null,
          value_text: mode,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      );
      if (!error) {
        return;
      }
      lastErrorMessage = error.message;
      const isTransient = /fetch failed|econnreset|etimedout|und_err_/i.test(
        error.message
      );
      if (!isTransient || attempt === 3) {
        break;
      }
    } catch (err) {
      lastErrorMessage = err instanceof Error ? err.message : String(err);
      const isTransient = /fetch failed|econnreset|etimedout|und_err_/i.test(
        lastErrorMessage
      );
      if (!isTransient || attempt === 3) {
        break;
      }
    }
    await new Promise((resolve) =>
      setTimeout(resolve, backoffsMs[attempt - 1] ?? 1000)
    );
  }

  throw new Error(`setPayoutModeWithAdmin failed: ${lastErrorMessage}`);
}

export async function readPayoutModeWithAdmin(): Promise<'sandbox_auto' | 'admin_manual'> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin
    .from('platform_settings')
    .select('value_text')
    .eq('key', 'payout_mode')
    .maybeSingle();
  if (error) {
    throw new Error(`readPayoutModeWithAdmin failed: ${error.message}`);
  }
  return data?.value_text === 'admin_manual' ? 'admin_manual' : 'sandbox_auto';
}

export async function runProcessAutoApprovalsWithAdmin(): Promise<number> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin.rpc('process_auto_approvals');
  if (error) {
    throw new Error(`runProcessAutoApprovalsWithAdmin failed: ${error.message}`);
  }
  return Number(data ?? 0);
}

export async function setMilestoneAutoApproveAfterWithAdmin(
  milestoneId: string,
  iso: string | null
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { error } = await admin
    .from('escrow_milestones')
    .update({ auto_approve_after: iso })
    .eq('id', milestoneId);
  if (error) {
    throw new Error(`setMilestoneAutoApproveAfterWithAdmin failed: ${error.message}`);
  }
}

export async function readEscrowMilestoneByIdWithAdmin(
  milestoneId: string
): Promise<EscrowMilestoneRowAdmin | null> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin
    .from('escrow_milestones')
    .select('*')
    .eq('id', milestoneId)
    .maybeSingle();
  if (error) {
    throw new Error(`readEscrowMilestoneByIdWithAdmin failed: ${error.message}`);
  }
  return data;
}

export async function readPayoutPaymentsForMilestoneWithAdmin(
  milestoneId: string
): Promise<PaymentRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin
    .from('payments')
    .select('*')
    .eq('milestone_id', milestoneId)
    .eq('purpose', 'payout')
    .order('created_at', { ascending: false });
  if (error) {
    throw new Error(`readPayoutPaymentsForMilestoneWithAdmin failed: ${error.message}`);
  }
  return data ?? [];
}

export async function readAuditLogsForEntityWithAdmin(
  entityType: string,
  entityId: string
): Promise<AuditLogRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin
    .from('audit_logs')
    .select('*')
    .eq('entity_type', entityType)
    .eq('entity_id', entityId)
    .order('created_at', { ascending: false });
  if (error) {
    throw new Error(`readAuditLogsForEntityWithAdmin failed: ${error.message}`);
  }
  return data ?? [];
}

export async function fundAllRemainingMilestonesWithAdmin(params: {
  track: 'host_to_company' | 'company_to_vendor';
  contractId: string;
  payerEmail: string;
  gateway?: Database['public']['Enums']['payment_gateway'];
}): Promise<EscrowMilestoneRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const query = admin
    .from('escrow_milestones')
    .select('*')
    .eq('track', params.track)
    .order('sequence_order', { ascending: true });

  const { data, error } =
    params.track === 'host_to_company'
      ? await query.eq('event_id', params.contractId)
      : await query.eq('booking_id', params.contractId);

  if (error) {
    throw new Error(`fundAllRemainingMilestonesWithAdmin list failed: ${error.message}`);
  }

  for (const ms of data ?? []) {
    if (ms.status === 'pending') {
      await fundMilestoneViaMockCompleteWithAdmin({
        milestoneId: ms.id,
        payerEmail: params.payerEmail,
        gateway: params.gateway,
      });
    }
  }

  const refreshed = admin
    .from('escrow_milestones')
    .select('*')
    .eq('track', params.track)
    .order('sequence_order', { ascending: true });

  const { data: afterData, error: afterErr } =
    params.track === 'host_to_company'
      ? await refreshed.eq('event_id', params.contractId)
      : await refreshed.eq('booking_id', params.contractId);

  if (afterErr) {
    throw new Error(`fundAllRemainingMilestonesWithAdmin refresh failed: ${afterErr.message}`);
  }
  return afterData ?? [];
}

export async function deliverBookingWithAdmin(
  bookingId: string,
  vendorEmail: string,
  note = 'Delivered verified goods and setup on site.'
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const vendorClient = await createScopedUserClientForSeedHelper(
    vendorEmail,
    env.seedUserPassword
  );
  const current = await readBookingByIdWithAdmin(bookingId);
  if (!current) {
    throw new Error(`deliverBookingWithAdmin: booking ${bookingId} not found`);
  }
  if (current.status === 'confirmed') {
    const { error: startErr } = await vendorClient.rpc('start_delivery', {
      p_booking_id: bookingId,
    });
    if (startErr) {
      throw new Error(`deliverBookingWithAdmin start_delivery failed: ${startErr.message}`);
    }
  }
  if (current.status === 'confirmed' || current.status === 'in_delivery') {
    const { error: delErr } = await vendorClient.rpc('mark_delivered', {
      p_booking_id: bookingId,
      p_note: note,
    });
    if (delErr) {
      throw new Error(`deliverBookingWithAdmin mark_delivered failed: ${delErr.message}`);
    }
  }
}

export async function markEventReadyWithAdmin(
  eventId: string,
  companyEmail: string
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const companyClient = await createScopedUserClientForSeedHelper(
    companyEmail,
    env.seedUserPassword
  );
  const { error } = await companyClient.rpc('mark_event_ready', {
    p_event_id: eventId,
  });
  if (error) {
    throw new Error(`markEventReadyWithAdmin failed: ${error.message}`);
  }
}

export async function setRefundModeWithAdmin(
  mode: 'sandbox_auto' | 'admin_manual'
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { error } = await admin.from('platform_settings').upsert(
    {
      key: 'refund_mode',
      value_numeric: null,
      value_text: mode,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'key' }
  );
  if (error) {
    throw new Error(`setRefundModeWithAdmin failed: ${error.message}`);
  }
}

export async function readRefundModeWithAdmin(): Promise<
  'sandbox_auto' | 'admin_manual'
> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin
    .from('platform_settings')
    .select('value_text')
    .eq('key', 'refund_mode')
    .maybeSingle();
  if (error) {
    throw new Error(`readRefundModeWithAdmin failed: ${error.message}`);
  }
  return data?.value_text === 'admin_manual' ? 'admin_manual' : 'sandbox_auto';
}

export async function readRefundPaymentsForMilestoneWithAdmin(
  milestoneId: string
): Promise<PaymentRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin
    .from('payments')
    .select('*')
    .eq('milestone_id', milestoneId)
    .eq('purpose', 'refund')
    .order('created_at', { ascending: true });
  if (error) {
    throw new Error(
      `readRefundPaymentsForMilestoneWithAdmin failed: ${error.message}`
    );
  }
  return data ?? [];
}

export async function readRefundPaymentsForUserWithAdmin(
  userId: string
): Promise<PaymentRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin
    .from('payments')
    .select('*')
    .eq('payer_id', userId)
    .eq('purpose', 'refund')
    .order('created_at', { ascending: false });
  if (error) {
    throw new Error(
      `readRefundPaymentsForUserWithAdmin failed: ${error.message}`
    );
  }
  return data ?? [];
}

export type ProviderStrikeRowAdmin =
  Database['public']['Tables']['provider_strikes']['Row'];

export async function readProviderStrikesWithAdmin(
  ownerProfileId: string
): Promise<ProviderStrikeRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin
    .from('provider_strikes')
    .select('*')
    .eq('owner_profile_id', ownerProfileId)
    .order('created_at', { ascending: false });
  if (error) {
    throw new Error(`readProviderStrikesWithAdmin failed: ${error.message}`);
  }
  return data ?? [];
}

export type AdminStrikeReviewRowAdmin =
  Database['public']['Views']['admin_strike_review']['Row'];

export async function readAdminStrikeReviewWithAdmin(
  adminEmail: string
): Promise<AdminStrikeReviewRowAdmin[]> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const adminClient = await createScopedUserClientForSeedHelper(
    adminEmail,
    env.seedUserPassword
  );
  const { data, error } = await adminClient
    .from('admin_strike_review')
    .select('*');
  if (error) {
    throw new Error(`readAdminStrikeReviewWithAdmin failed: ${error.message}`);
  }
  return data ?? [];
}

export async function runSettlePendingRefundsWithAdmin(
  limit = 50
): Promise<number> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const admin = createSeedAdminClient(env);
  const { data, error } = await admin.rpc('settle_pending_refunds', {
    p_limit: limit,
  });
  if (error) {
    throw new Error(`runSettlePendingRefundsWithAdmin failed: ${error.message}`);
  }
  return Number(data ?? 0);
}

export async function adminLogRefundWithAdmin(
  adminEmail: string,
  params: { paymentId: string; reference: string; note?: string | null }
): Promise<void> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const adminClient = await createScopedUserClientForSeedHelper(
    adminEmail,
    env.seedUserPassword
  );
  const { error } = await adminClient.rpc('admin_log_refund', {
    p_payment_id: params.paymentId,
    p_reference: params.reference,
    p_note: params.note ?? null,
  });
  if (error) {
    throw new Error(`adminLogRefundWithAdmin failed: ${error.message}`);
  }
}

export async function shiftEventDateWithAdmin(
  eventId: string,
  newEventDate: string
): Promise<void> {
  return setEventDateWithAdmin(eventId, newEventDate);
}

export async function createFundedTrack1AndTrack2ChainWithAdmin(params: {
  runId: string;
  labelPrefix?: string;
  eventTitle?: string;
  eventDate: string;
  serviceDate?: string;
  categorySlug?: string;
  agreedAmount?: number;
  fundTrack1Mid?: boolean;
  fundTrack2Mid?: boolean;
}): Promise<
  ThrowawayPendingBookingSetup & {
    track1Milestones: EscrowMilestoneRowAdmin[];
    track2Milestones: EscrowMilestoneRowAdmin[];
  }
> {
  const targetEventDate = params.eventDate;
  const targetServiceDate = params.serviceDate ?? params.eventDate;
  const todayDhaka = getTodayInDhaka();
  const minSafeDate = addDaysToDhakaDate(todayDhaka, 12);
  const needsShift =
    targetEventDate < minSafeDate || targetServiceDate < minSafeDate;
  const setupDate = needsShift
    ? addDaysToDhakaDate(todayDhaka, 30)
    : targetEventDate;
  const setupServiceDate = needsShift ? setupDate : targetServiceDate;

  const setup = await createThrowawayPendingBookingSetup({
    runId: params.runId,
    labelPrefix: params.labelPrefix ?? 's11c',
    eventTitle: params.eventTitle ?? `S11c Event ${params.runId}`,
    eventDate: setupDate,
    serviceDate: setupServiceDate,
    categorySlug: params.categorySlug ?? 'catering',
    agreedAmount: params.agreedAmount ?? 100_000,
    companyPlanCode: 'company_pro',
    vendorPlanCode: 'vendor_pro',
  });

  const t1 = (await readMilestonesForEventWithAdmin(setup.event.id)).filter(
    (m) => m.track === 'host_to_company'
  );
  const t1Ms1 = t1.find((m) => m.sequence_order === 1);
  if (!t1Ms1) {
    throw new Error('Missing Track 1 advance milestone');
  }
  await fundMilestoneViaMockCompleteWithAdmin({
    milestoneId: t1Ms1.id,
    payerEmail: setup.host.email,
    gateway: 'sslcommerz',
  });
  if (params.fundTrack1Mid) {
    const t1Ms2 = t1.find((m) => m.sequence_order === 2);
    if (t1Ms2) {
      await fundMilestoneViaMockCompleteWithAdmin({
        milestoneId: t1Ms2.id,
        payerEmail: setup.host.email,
        gateway: 'bkash',
      });
    }
  }

  const t2 = await readTrack2MilestonesForBookingWithAdmin(setup.booking.id);
  const t2Ms1 = t2.find((m) => m.sequence_order === 1);
  if (!t2Ms1) {
    throw new Error('Missing Track 2 advance milestone');
  }
  await fundMilestoneViaMockCompleteWithAdmin({
    milestoneId: t2Ms1.id,
    payerEmail: setup.company.email,
    gateway: 'sslcommerz',
  });
  if (params.fundTrack2Mid) {
    const t2Ms2 = t2.find((m) => m.sequence_order === 2);
    if (t2Ms2) {
      await fundMilestoneViaMockCompleteWithAdmin({
        milestoneId: t2Ms2.id,
        payerEmail: setup.company.email,
        gateway: 'bkash',
      });
    }
  }

  if (needsShift) {
    if (targetEventDate !== setupDate) {
      await shiftEventDateWithAdmin(setup.event.id, targetEventDate);
    }
    if (targetServiceDate !== setupServiceDate) {
      await shiftBookingServiceDateWithAdmin(
        setup.booking.id,
        targetServiceDate
      );
    }
  }

  const [allEventMilestones, track2Milestones, finalEvent, finalBooking] =
    await Promise.all([
      readMilestonesForEventWithAdmin(setup.event.id),
      readTrack2MilestonesForBookingWithAdmin(setup.booking.id),
      needsShift ? readEventByIdWithAdmin(setup.event.id) : Promise.resolve(setup.event),
      needsShift ? readBookingByIdWithAdmin(setup.booking.id) : Promise.resolve(setup.booking),
    ]);
  const track1Milestones = allEventMilestones.filter(
    (m) => m.track === 'host_to_company'
  );

  return {
    ...setup,
    event: finalEvent ?? setup.event,
    booking: finalBooking ?? setup.booking,
    track1Milestones,
    track2Milestones,
  };
}

