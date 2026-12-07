import 'server-only';
import { CHAT_PAGE_SIZE } from '@/features/chat/schemas';
import type {
  ConversationType,
  Json,
  UserRole,
} from '@/lib/supabase/database.types';
import { createServerSupabase } from '@/lib/supabase/server';

export interface MyConversationItem {
  id: string;
  type: ConversationType;
  title: string | null;
  counterpartLabel: string;
  counterpartLogoUrl: string | null;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  unreadCount: number;
  isLocked: boolean;
  contactsUnlocked: boolean;
  eventId: string | null;
  rfqId: string | null;
  bookingId: string | null;
}

export interface ChatMessageItem {
  id: string;
  conversationId: string;
  senderId: string | null;
  body: string;
  attachmentPath: string | null;
  attachmentName: string | null;
  isSystemMessage: boolean;
  isRedacted: boolean;
  systemKey: string | null;
  systemParams: Record<string, unknown> | null;
  createdAt: string;
}

export interface ConversationThreadHeader extends MyConversationItem {
  contextHref: string | null;
  contextType: 'event' | 'rfq' | 'booking' | null;
}

function mapConversationRow(row: {
  id: string;
  type: ConversationType;
  title: string | null;
  counterpart_label: string;
  counterpart_logo_url: string | null;
  last_message_at: string | null;
  last_message_preview: string | null;
  unread_count: number;
  is_locked: boolean;
  contacts_unlocked: boolean;
  event_id: string | null;
  rfq_id: string | null;
  booking_id: string | null;
}): MyConversationItem {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    counterpartLabel: row.counterpart_label,
    counterpartLogoUrl: row.counterpart_logo_url,
    lastMessageAt: row.last_message_at,
    lastMessagePreview: row.last_message_preview,
    unreadCount: row.unread_count,
    isLocked: row.is_locked,
    contactsUnlocked: row.contacts_unlocked,
    eventId: row.event_id,
    rfqId: row.rfq_id,
    bookingId: row.booking_id,
  };
}

function parseSystemParams(raw: Json | null): Record<string, unknown> | null {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return null;
}

const MY_CONVERSATIONS_COLS =
  'id, type, title, counterpart_label, counterpart_logo_url, last_message_at, last_message_preview, unread_count, is_locked, contacts_unlocked, event_id, rfq_id, booking_id';

const MESSAGES_COLS =
  'id, conversation_id, sender_id, body, attachment_path, attachment_name, is_system_message, is_redacted, system_key, system_params, created_at';

export async function getMyConversations(): Promise<MyConversationItem[]> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase
    .from('my_conversations')
    .select(MY_CONVERSATIONS_COLS)
    .order('last_message_at', { ascending: false, nullsFirst: false });

  if (error || !data) {
    return [];
  }

  return data.map(mapConversationRow);
}

export async function getTotalUnreadMessagesCount(): Promise<number> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase
    .from('my_conversations')
    .select('unread_count');

  if (error || !data) {
    return 0;
  }

  return data.reduce((sum, row) => sum + (row.unread_count ?? 0), 0);
}

export function resolveConversationContextLink(
  convo: Pick<MyConversationItem, 'type' | 'eventId' | 'rfqId' | 'bookingId'>,
  role: UserRole
): { contextHref: string | null; contextType: 'event' | 'rfq' | 'booking' | null } {
  if (convo.type === 'host_company' && convo.eventId) {
    if (role === 'host') {
      return { contextHref: `/host/events/${convo.eventId}`, contextType: 'event' };
    }
    if (role === 'company') {
      return { contextHref: `/company/jobs/${convo.eventId}`, contextType: 'event' };
    }
  }

  if (convo.type === 'company_vendor') {
    if (convo.bookingId) {
      if (role === 'company') {
        return {
          contextHref: `/company/bookings/${convo.bookingId}`,
          contextType: 'booking',
        };
      }
      if (role === 'vendor') {
        return {
          contextHref: `/vendor/bookings/${convo.bookingId}`,
          contextType: 'booking',
        };
      }
    }
    if (convo.rfqId) {
      if (role === 'company') {
        return { contextHref: `/company/rfqs/${convo.rfqId}`, contextType: 'rfq' };
      }
      if (role === 'vendor') {
        return { contextHref: `/vendor/rfqs/${convo.rfqId}`, contextType: 'rfq' };
      }
    }
  }

  return { contextHref: null, contextType: null };
}

export async function getConversationHeader(
  conversationId: string,
  viewerRole: UserRole
): Promise<ConversationThreadHeader | null> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase
    .from('my_conversations')
    .select(MY_CONVERSATIONS_COLS)
    .eq('id', conversationId)
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  const mapped = mapConversationRow(data);

  // If company has won the event, prefer /company/events/[id] when awarded+
  const resolvedContext = resolveConversationContextLink(mapped, viewerRole);
  let contextHref = resolvedContext.contextHref;
  const contextType = resolvedContext.contextType;
  if (
    mapped.type === 'host_company' &&
    mapped.eventId &&
    viewerRole === 'company'
  ) {
    const { data: awardedRow } = await supabase
      .from('company_awarded_events')
      .select('id')
      .eq('id', mapped.eventId)
      .maybeSingle();
    if (awardedRow) {
      contextHref = `/company/events/${mapped.eventId}`;
    }
  }

  return {
    ...mapped,
    contextHref,
    contextType,
  };
}

export async function getConversationMessages(
  conversationId: string,
  options: { beforeCreatedAt?: string; limit?: number } = {}
): Promise<{
  messages: ChatMessageItem[];
  hasMore: boolean;
  oldestCursor: string | null;
}> {
  const limit = Math.min(50, Math.max(1, options.limit ?? CHAT_PAGE_SIZE));
  const supabase = await createServerSupabase();

  let query = supabase
    .from('messages')
    .select(MESSAGES_COLS)
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(limit + 1);

  if (options.beforeCreatedAt) {
    query = query.lt('created_at', options.beforeCreatedAt);
  }

  const { data, error } = await query;

  if (error || !data) {
    return { messages: [], hasMore: false, oldestCursor: null };
  }

  const hasMore = data.length > limit;
  const pageRows = hasMore ? data.slice(0, limit) : data;
  const chronological = [...pageRows].reverse().map((row) => ({
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    body: row.body,
    attachmentPath: row.attachment_path,
    attachmentName: row.attachment_name,
    isSystemMessage: row.is_system_message,
    isRedacted: row.is_redacted,
    systemKey: row.system_key,
    systemParams: parseSystemParams(row.system_params),
    createdAt: row.created_at,
  }));

  return {
    messages: chronological,
    hasMore,
    oldestCursor: chronological[0]?.createdAt ?? null,
  };
}

/**
 * Host entry-point lookup: maps `company_id -> conversation_id` for a host's event.
 */
export async function getHostEventConversationMap(
  eventId: string
): Promise<Record<string, string>> {
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from('conversations')
    .select('id, company_id')
    .eq('type', 'host_company')
    .eq('event_id', eventId);

  const map: Record<string, string> = {};
  for (const row of data ?? []) {
    if (row.company_id) {
      map[row.company_id] = row.id;
    }
  }
  return map;
}

/**
 * Company bid tracker entry-point lookup: maps `event_id -> conversation_id`.
 */
export async function getCompanyEventConversationMap(
  eventIds: string[]
): Promise<Record<string, string>> {
  if (eventIds.length === 0) {
    return {};
  }
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from('conversations')
    .select('id, event_id')
    .eq('type', 'host_company')
    .in('event_id', eventIds);

  const map: Record<string, string> = {};
  for (const row of data ?? []) {
    if (row.event_id) {
      map[row.event_id] = row.id;
    }
  }
  return map;
}

export async function getConversationIdByRfqId(
  rfqId: string
): Promise<string | null> {
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from('conversations')
    .select('id')
    .eq('type', 'company_vendor')
    .eq('rfq_id', rfqId)
    .maybeSingle();

  return data?.id ?? null;
}

export async function getConversationIdByBookingOrRfq(
  bookingId: string,
  rfqId?: string | null
): Promise<string | null> {
  const supabase = await createServerSupabase();
  const { data: byBooking } = await supabase
    .from('conversations')
    .select('id')
    .eq('type', 'company_vendor')
    .eq('booking_id', bookingId)
    .maybeSingle();

  if (byBooking?.id) {
    return byBooking.id;
  }

  if (rfqId) {
    return getConversationIdByRfqId(rfqId);
  }
  return null;
}
