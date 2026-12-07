import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  Database,
  Json,
  NotificationType,
} from '../../src/lib/supabase/database.types';
import type { SeedContext, SeedSliceModule } from './types';

async function ensureHostCompanyConversationAdmin(
  admin: SupabaseClient<Database>,
  params: {
    eventId: string;
    companyId: string;
    hostUserId: string;
    companyOwnerId: string;
    title: string;
  }
): Promise<string> {
  const { data: existing } = await admin
    .from('conversations')
    .select('id')
    .eq('type', 'host_company')
    .eq('event_id', params.eventId)
    .eq('company_id', params.companyId)
    .maybeSingle();

  let convoId = existing?.id;
  if (!convoId) {
    const { data: created, error } = await admin
      .from('conversations')
      .insert({
        type: 'host_company',
        event_id: params.eventId,
        company_id: params.companyId,
        title: params.title,
      })
      .select('id')
      .single();
    if (error || !created) {
      throw new Error(
        `Failed to seed host_company conversation: ${error?.message ?? 'no row'}`
      );
    }
    convoId = created.id;
  }

  await admin.from('conversation_participants').upsert(
    [
      { conversation_id: convoId, profile_id: params.hostUserId },
      { conversation_id: convoId, profile_id: params.companyOwnerId },
    ],
    { onConflict: 'conversation_id,profile_id' }
  );

  return convoId;
}

async function ensureCompanyVendorConversationAdmin(
  admin: SupabaseClient<Database>,
  params: {
    eventId: string;
    rfqId: string;
    bookingId: string | null;
    companyOwnerId: string;
    vendorOwnerId: string;
    title: string;
  }
): Promise<string> {
  const { data: existing } = await admin
    .from('conversations')
    .select('id, booking_id')
    .eq('type', 'company_vendor')
    .eq('rfq_id', params.rfqId)
    .maybeSingle();

  let convoId = existing?.id;
  if (!convoId) {
    const { data: created, error } = await admin
      .from('conversations')
      .insert({
        type: 'company_vendor',
        event_id: params.eventId,
        rfq_id: params.rfqId,
        booking_id: params.bookingId,
        title: params.title,
      })
      .select('id')
      .single();
    if (error || !created) {
      throw new Error(
        `Failed to seed company_vendor conversation: ${error?.message ?? 'no row'}`
      );
    }
    convoId = created.id;
  } else if (!existing?.booking_id && params.bookingId) {
    await admin
      .from('conversations')
      .update({ booking_id: params.bookingId })
      .eq('id', convoId);
  }

  await admin.from('conversation_participants').upsert(
    [
      { conversation_id: convoId, profile_id: params.companyOwnerId },
      { conversation_id: convoId, profile_id: params.vendorOwnerId },
    ],
    { onConflict: 'conversation_id,profile_id' }
  );

  return convoId;
}

const EVENT_2_TITLE = 'Gaye Holud Night — Banani, Dhaka';
const EVENT_3_TITLE = 'Corporate Annual Gala & Awards — Agrabad, Chattogram';

const SEEDED_ACCOUNTS = [
  'host.dhaka@plankori.test',
  'host.corp@plankori.test',
  'company.utsab@plankori.test',
  'company.shonar@plankori.test',
  'company.pending@plankori.test',
  'vendor.nawab@plankori.test',
  'vendor.chaya@plankori.test',
  'vendor.dhoni@plankori.test',
  'vendor.poribohon@plankori.test',
  'admin@plankori.test',
] as const;

/**
 * Seeds Slice S9 data idempotently via service-role writes:
 * 1. Event 2 (`host_company` with Utsab): 5 EN + BN messages including a pre-unlock
 *    contact redaction sample (`is_redacted = true`).
 * 2. Event 3 (`host_company` with Utsab, `in_progress` / unlocked): unredacted
 *    coordination message confirming venue & arrival schedule.
 * 3. 4 Event 2 `company_vendor` threads (Nawab, Chaya, Dhoni, Fleet) with realistic
 *    EN + BN messages.
 * 4. Read + unread in-app notifications for all 10 seeded `@plankori.test` accounts,
 *    with `email_sent = true` on historical critical notifications so dry-run/live
 *    email dispatchers do not spam seeded history.
 */
export const s09ChatSeed: SeedSliceModule = {
  id: 's09-chat',
  description:
    'Seed S9 conversations, EN/BN messages (with redacted & unlocked samples), and read/unread notifications',
  async run(ctx: SeedContext): Promise<void> {
    const { admin, accountsByEmail } = ctx;

    const hostDhaka = accountsByEmail.get('host.dhaka@plankori.test');
    const hostCorp = accountsByEmail.get('host.corp@plankori.test');
    const utsabAccount = accountsByEmail.get('company.utsab@plankori.test');
    const nawabAccount = accountsByEmail.get('vendor.nawab@plankori.test');
    const chayaAccount = accountsByEmail.get('vendor.chaya@plankori.test');
    const dhoniAccount = accountsByEmail.get('vendor.dhoni@plankori.test');
    const fleetAccount = accountsByEmail.get('vendor.poribohon@plankori.test');

    if (
      !hostDhaka ||
      !hostCorp ||
      !utsabAccount ||
      !nawabAccount ||
      !chayaAccount ||
      !dhoniAccount ||
      !fleetAccount
    ) {
      throw new Error('Missing seeded accounts required by s09-chat');
    }

    const [{ data: utsabComp }, { data: event2 }, { data: event3 }] =
      await Promise.all([
        admin
          .from('companies')
          .select('id')
          .eq('owner_id', utsabAccount.userId)
          .single(),
        admin
          .from('events')
          .select('id, title')
          .eq('host_id', hostDhaka.userId)
          .eq('title', EVENT_2_TITLE)
          .is('deleted_at', null)
          .single(),
        admin
          .from('events')
          .select('id, title')
          .eq('host_id', hostCorp.userId)
          .eq('title', EVENT_3_TITLE)
          .is('deleted_at', null)
          .single(),
      ]);

    if (!utsabComp || !event2 || !event3) {
      throw new Error('Missing Utsab / Event 2 / Event 3 required by s09-chat');
    }

    // 1. Ensure Event 2 & Event 3 host_company conversations + messages
    const [hcEvent2Id, hcEvent3Id] = await Promise.all([
      ensureHostCompanyConversationAdmin(admin, {
        eventId: event2.id,
        companyId: utsabComp.id,
        hostUserId: hostDhaka.userId,
        companyOwnerId: utsabAccount.userId,
        title: event2.title,
      }),
      ensureHostCompanyConversationAdmin(admin, {
        eventId: event3.id,
        companyId: utsabComp.id,
        hostUserId: hostCorp.userId,
        companyOwnerId: utsabAccount.userId,
        title: event3.title,
      }),
    ]);

    const { count: ev2MsgCount } = await admin
      .from('messages')
      .select('id', { count: 'exact', head: true })
      .eq('conversation_id', hcEvent2Id)
      .eq('is_system_message', false);

    if ((ev2MsgCount ?? 0) === 0) {
      const nowMs = Date.now();
      const ev2Messages = [
        {
          conversation_id: hcEvent2Id,
          sender_id: hostDhaka.userId,
          body: 'Assalamu alaikum! Thank you for the detailed Gaye Holud proposal. Can we prioritize yellow-marigold stage lighting?',
          is_system_message: false,
          is_redacted: false,
          created_at: new Date(nowMs - 5 * 3600_000).toISOString(),
        },
        {
          conversation_id: hcEvent2Id,
          sender_id: utsabAccount.userId,
          body: 'ওয়ালাইকুম আসসালাম! অবশ্যই, আমরা মূল স্টেজে গাঁদা ফুল ও ওয়ার্ম আম্বার লাইটিং ব্যবহার করব।',
          is_system_message: false,
          is_redacted: false,
          created_at: new Date(nowMs - 4 * 3600_000).toISOString(),
        },
        {
          conversation_id: hcEvent2Id,
          sender_id: hostDhaka.userId,
          body: 'Great! Would you like to visit Banani 11 this Friday? Reach me at [Contact shared automatically after booking/award] if needed.',
          is_system_message: false,
          is_redacted: true,
          created_at: new Date(nowMs - 3 * 3600_000).toISOString(),
        },
        {
          conversation_id: hcEvent2Id,
          sender_id: utsabAccount.userId,
          body: 'We will keep all coordination inside PlanKori until the advance milestone is funded. Sending mood-board notes tonight.',
          is_system_message: false,
          is_redacted: false,
          created_at: new Date(nowMs - 2 * 3600_000).toISOString(),
        },
        {
          conversation_id: hcEvent2Id,
          sender_id: hostDhaka.userId,
          body: 'ধন্যবাদ! ফাইনাল ফ্লোর প্ল্যানটা শেয়ার করলে ভালো হয়।',
          is_system_message: false,
          is_redacted: false,
          created_at: new Date(nowMs - 1 * 3600_000).toISOString(),
        },
      ];

      const { error: msgInsertErr } = await admin
        .from('messages')
        .insert(ev2Messages);
      if (msgInsertErr) {
        throw new Error(`Event 2 messages seed failed: ${msgInsertErr.message}`);
      }

      const lastCreated = ev2Messages[ev2Messages.length - 1]!.created_at;
      await admin
        .from('conversations')
        .update({ last_message_at: lastCreated })
        .eq('id', hcEvent2Id);
      await admin
        .from('conversation_participants')
        .update({ last_read_at: new Date(nowMs - 90 * 60_000).toISOString() })
        .eq('conversation_id', hcEvent2Id)
        .eq('profile_id', utsabAccount.userId);
      await admin
        .from('conversation_participants')
        .update({ last_read_at: lastCreated })
        .eq('conversation_id', hcEvent2Id)
        .eq('profile_id', hostDhaka.userId);
    }

    const { count: ev3MsgCount } = await admin
      .from('messages')
      .select('id', { count: 'exact', head: true })
      .eq('conversation_id', hcEvent3Id)
      .eq('is_system_message', false);

    if ((ev3MsgCount ?? 0) === 0) {
      const createdIso = new Date(Date.now() - 45 * 60_000).toISOString();
      await admin.from('messages').insert([
        {
          conversation_id: hcEvent3Id,
          sender_id: hostCorp.userId,
          body: 'Advance funded — contacts unlocked. Our Agrabad venue coordinator desk is +8801711009988 (desk@chittagongcorp.example.com).',
          is_system_message: false,
          is_redacted: false,
          created_at: createdIso,
        },
      ]);
      await admin
        .from('conversations')
        .update({ last_message_at: createdIso })
        .eq('id', hcEvent3Id);
    }

    // 2. Ensure 4 Event 2 company_vendor threads + realistic messages
    const { data: ev2Rfqs } = await admin
      .from('rfqs')
      .select('id, title, vendor_id, status')
      .eq('event_id', event2.id)
      .eq('company_id', utsabComp.id);

    const { data: ev2Bookings } = await admin
      .from('bookings')
      .select('id, rfq_id')
      .eq('event_id', event2.id)
      .eq('company_id', utsabComp.id);

    const bookingByRfq = new Map(
      (ev2Bookings ?? []).map((b) => [b.rfq_id, b.id])
    );

    const vendorOwnerRows = await admin
      .from('vendors')
      .select('id, owner_id, business_name')
      .in(
        'id',
        (ev2Rfqs ?? []).map((r) => r.vendor_id)
      );
    const vendorMap = new Map(
      (vendorOwnerRows.data ?? []).map((v) => [v.id, v])
    );

    for (const rfq of ev2Rfqs ?? []) {
      const bookingId = bookingByRfq.get(rfq.id) ?? null;
      const vendor = vendorMap.get(rfq.vendor_id);
      const vendorUserId = vendor?.owner_id ?? nawabAccount.userId;
      const convoId = await ensureCompanyVendorConversationAdmin(admin, {
        eventId: event2.id,
        rfqId: rfq.id,
        bookingId,
        companyOwnerId: utsabAccount.userId,
        vendorOwnerId: vendorUserId,
        title: rfq.title,
      });

      const { count } = await admin
        .from('messages')
        .select('id', { count: 'exact', head: true })
        .eq('conversation_id', convoId)
        .eq('is_system_message', false);

      if ((count ?? 0) === 0) {
        const ts1 = new Date(Date.now() - 3 * 3600_000).toISOString();
        const ts2 = new Date(Date.now() - 30 * 60_000).toISOString();
        await admin.from('messages').insert([
          {
            conversation_id: convoId,
            sender_id: utsabAccount.userId,
            body: `Hello ${vendor?.business_name ?? 'team'}, please confirm crew arrival window for Gaye Holud at Banani.`,
            is_system_message: false,
            is_redacted: false,
            created_at: ts1,
          },
          {
            conversation_id: convoId,
            sender_id: vendorUserId,
            body: 'অবশ্যই, আমরা নির্ধারিত সময়ের ১ ঘণ্টা আগেই সেটআপ টিম নিয়ে পৌঁছে যাব।',
            is_system_message: false,
            is_redacted: false,
            created_at: ts2,
          },
        ]);
        await admin
          .from('conversations')
          .update({ last_message_at: ts2 })
          .eq('id', convoId);
      }
    }

    // 3. Seed read + unread notifications for all 10 seeded accounts
    const nowIso = new Date().toISOString();
    const specs: Array<{
      email: string;
      read: {
        type: NotificationType;
        title: string;
        body: string;
        actionUrl: string;
        params: Record<string, Json>;
        emailRequired: boolean;
      };
      unread: {
        type: NotificationType;
        title: string;
        body: string;
        actionUrl: string;
        params: Record<string, Json>;
        emailRequired: boolean;
      };
    }> = [
      {
        email: 'host.dhaka@plankori.test',
        read: {
          type: 'bid_received',
          title: 'New bid received',
          body: 'Utsab Architects BD submitted a bid for Gaye Holud Night.',
          actionUrl: `/host/events/${event2.id}/bids`,
          params: {
            companyName: 'Utsab Architects BD',
            eventTitle: EVENT_2_TITLE,
          },
          emailRequired: false,
        },
        unread: {
          type: 'chat_message',
          title: 'New message',
          body: 'Utsab Architects BD sent a message about Gaye Holud Night.',
          actionUrl: `/messages/${hcEvent2Id}`,
          params: { conversationTitle: EVENT_2_TITLE },
          emailRequired: false,
        },
      },
      {
        email: 'host.corp@plankori.test',
        read: {
          type: 'milestone_funded',
          title: 'Escrow milestone funded',
          body: 'Advance milestone confirmed for Corporate Annual Gala.',
          actionUrl: `/host/events/${event3.id}`,
          params: { eventTitle: EVENT_3_TITLE },
          emailRequired: true,
        },
        unread: {
          type: 'chat_message',
          title: 'New message',
          body: 'New coordination update on Corporate Annual Gala.',
          actionUrl: `/messages/${hcEvent3Id}`,
          params: { conversationTitle: EVENT_3_TITLE },
          emailRequired: false,
        },
      },
      {
        email: 'company.utsab@plankori.test',
        read: {
          type: 'bid_accepted',
          title: 'Congratulations! Your bid was accepted',
          body: 'Your proposal for Gaye Holud Night was selected.',
          actionUrl: `/company/events/${event2.id}`,
          params: { eventTitle: EVENT_2_TITLE },
          emailRequired: true,
        },
        unread: {
          type: 'quotation_received',
          title: 'New vendor quotation received',
          body: 'Nawab Catering submitted a quotation for Gaye Holud Catering.',
          actionUrl: '/company/rfqs',
          params: { vendorName: 'Nawab Catering', rfqTitle: 'Gaye Holud Catering' },
          emailRequired: false,
        },
      },
      {
        email: 'company.shonar@plankori.test',
        read: {
          type: 'bid_rejected',
          title: 'Bid not selected',
          body: 'Gaye Holud Night was awarded to another event company.',
          actionUrl: '/company/bids',
          params: { eventTitle: EVENT_2_TITLE },
          emailRequired: false,
        },
        unread: {
          type: 'event_invited',
          title: 'Direct event invitation received',
          body: 'You were invited to submit a bid for Tea-Garden Executive Retreat.',
          actionUrl: '/company/jobs',
          params: { eventTitle: 'Tea-Garden Executive Retreat — Sreemangal, Sylhet' },
          emailRequired: true,
        },
      },
      {
        email: 'company.pending@plankori.test',
        read: {
          type: 'verification_updated',
          title: 'Verification status updated',
          body: 'Your KYC verification documents are currently under review.',
          actionUrl: '/company/profile',
          params: { entityName: 'Meghna Planners', status: 'under_review' },
          emailRequired: true,
        },
        unread: {
          type: 'subscription_expiring',
          title: 'Plan update reminder',
          body: 'Complete KYC verification to unlock higher monthly bidding quotas.',
          actionUrl: '/company/profile',
          params: {},
          emailRequired: true,
        },
      },
      {
        email: 'vendor.nawab@plankori.test',
        read: {
          type: 'rfq_received',
          title: 'New RFQ received',
          body: 'Utsab Architects BD sent a catering RFQ for Gaye Holud Night.',
          actionUrl: '/vendor/rfqs',
          params: { companyName: 'Utsab Architects BD', rfqTitle: 'Gaye Holud Catering' },
          emailRequired: false,
        },
        unread: {
          type: 'booking_confirmed',
          title: 'Booking confirmed',
          body: 'Event 3 catering booking is confirmed with advance funded.',
          actionUrl: '/vendor/bookings',
          params: { bookingReference: 'PK-BKG-2026-S8-01' },
          emailRequired: true,
        },
      },
      {
        email: 'vendor.chaya@plankori.test',
        read: {
          type: 'booking_completed',
          title: 'Booking completed',
          body: 'Final milestone completed for 1st Birthday Celebration.',
          actionUrl: '/vendor/bookings',
          params: { bookingReference: 'PK-BKG-2026-S8-03' },
          emailRequired: false,
        },
        unread: {
          type: 'quotation_updated',
          title: 'Quotation negotiation update',
          body: 'Your revised photography quotation is waiting for review.',
          actionUrl: '/vendor/rfqs',
          params: { rfqTitle: 'Holud Photography & Cinematography' },
          emailRequired: false,
        },
      },
      {
        email: 'vendor.dhoni@plankori.test',
        read: {
          type: 'booking_confirmed',
          title: 'Booking confirmed',
          body: 'Sound & LED booking confirmed for Corporate Annual Gala.',
          actionUrl: '/vendor/bookings',
          params: { bookingReference: 'PK-BKG-2026-S8-02' },
          emailRequired: true,
        },
        unread: {
          type: 'rfq_received',
          title: 'New RFQ received',
          body: 'Awaiting your quotation for Gaye Holud Stage Lighting & Sound.',
          actionUrl: '/vendor/rfqs',
          params: { companyName: 'Utsab Architects BD', rfqTitle: 'Stage Lighting & Sound' },
          emailRequired: false,
        },
      },
      {
        email: 'vendor.poribohon@plankori.test',
        read: {
          type: 'rfq_received',
          title: 'New RFQ received',
          body: 'Utsab Architects BD requested bridal & guest fleet pricing.',
          actionUrl: '/vendor/rfqs',
          params: { companyName: 'Utsab Architects BD', rfqTitle: 'Wedding Fleet' },
          emailRequired: false,
        },
        unread: {
          type: 'booking_created',
          title: 'Quotation accepted — Booking created',
          body: 'Royal Wedding Fleet BD quotation was accepted. Awaiting advance funding.',
          actionUrl: '/vendor/bookings',
          params: { bookingReference: 'PK-BKG-2026-0001' },
          emailRequired: false,
        },
      },
      {
        email: 'admin@plankori.test',
        read: {
          type: 'verification_updated',
          title: 'KYC review workflow active',
          body: 'Verification reviews are ready in the Admin KYC queue.',
          actionUrl: '/admin/verifications',
          params: { entityName: 'PlanKori Platform', status: 'verified' },
          emailRequired: true,
        },
        unread: {
          type: 'verification_updated',
          title: 'Pending KYC verification',
          body: 'Meghna Planners is awaiting administrator verification review.',
          actionUrl: '/admin/verifications',
          params: { entityName: 'Meghna Planners', status: 'pending' },
          emailRequired: true,
        },
      },
    ];

    for (const email of SEEDED_ACCOUNTS) {
      const account = accountsByEmail.get(email);
      const spec = specs.find((s) => s.email === email);
      if (!account || !spec) continue;

      const { count: existingCount } = await admin
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('recipient_id', account.userId);

      if ((existingCount ?? 0) === 0) {
        await admin.from('notifications').insert([
          {
            recipient_id: account.userId,
            type: spec.read.type,
            title: spec.read.title,
            body: spec.read.body,
            action_url: spec.read.actionUrl,
            params: spec.read.params,
            is_read: true,
            read_at: nowIso,
            email_required: spec.read.emailRequired,
            email_sent: spec.read.emailRequired,
            emailed_at: spec.read.emailRequired ? nowIso : null,
          },
          {
            recipient_id: account.userId,
            type: spec.unread.type,
            title: spec.unread.title,
            body: spec.unread.body,
            action_url: spec.unread.actionUrl,
            entity_type:
              spec.unread.type === 'chat_message' ? 'conversation' : null,
            entity_id:
              spec.unread.type === 'chat_message'
                ? spec.unread.actionUrl.split('/').pop() ?? null
                : null,
            params: spec.unread.params,
            is_read: false,
            read_at: null,
            email_required: spec.unread.emailRequired,
            email_sent: spec.unread.emailRequired,
            emailed_at: spec.unread.emailRequired ? nowIso : null,
          },
        ]);
      }
    }
  },
};
