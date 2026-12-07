import 'server-only';
import type { Json, NotificationType } from '@/lib/supabase/database.types';
import { createServerSupabase } from '@/lib/supabase/server';

export interface NotificationItemData {
  id: string;
  recipientId: string;
  type: NotificationType;
  title: string;
  body: string;
  params: Record<string, unknown>;
  actionUrl: string | null;
  entityType: string | null;
  entityId: string | null;
  isRead: boolean;
  readAt: string | null;
  emailRequired: boolean;
  emailSent: boolean;
  createdAt: string;
}

// Explicit non-internal column list (D6: omits email_attempts, email_last_error, emailed_at)
const NOTIFICATION_SELECT_COLS =
  'id, recipient_id, type, title, body, params, action_url, entity_type, entity_id, is_read, read_at, email_required, email_sent, created_at';

function parseParams(raw: Json | null): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}

function mapNotificationRow(row: {
  id: string;
  recipient_id: string;
  type: NotificationType;
  title: string;
  body: string;
  params: Json;
  action_url: string | null;
  entity_type: string | null;
  entity_id: string | null;
  is_read: boolean;
  read_at: string | null;
  email_required: boolean;
  email_sent: boolean;
  created_at: string;
}): NotificationItemData {
  return {
    id: row.id,
    recipientId: row.recipient_id,
    type: row.type,
    title: row.title,
    body: row.body,
    params: parseParams(row.params),
    actionUrl: row.action_url,
    entityType: row.entity_type,
    entityId: row.entity_id,
    isRead: row.is_read,
    readAt: row.read_at,
    emailRequired: row.email_required,
    emailSent: row.email_sent,
    createdAt: row.created_at,
  };
}

export async function getUnreadNotificationCount(
  userId: string
): Promise<number> {
  const supabase = await createServerSupabase();
  const { count, error } = await supabase
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('recipient_id', userId)
    .eq('is_read', false);

  if (error) {
    return 0;
  }
  return count ?? 0;
}

export async function getRecentNotifications(
  userId: string,
  limit = 5
): Promise<NotificationItemData[]> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase
    .from('notifications')
    .select(NOTIFICATION_SELECT_COLS)
    .eq('recipient_id', userId)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error || !data) {
    return [];
  }

  return data.map(mapNotificationRow);
}

export async function getNotificationsList(
  userId: string,
  options: { filter?: string; page?: string | number } = {}
): Promise<{
  items: NotificationItemData[];
  totalCount: number;
  unreadCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  filter: 'all' | 'unread';
}> {
  const filter: 'all' | 'unread' =
    options.filter === 'unread' ? 'unread' : 'all';
  const rawPage =
    typeof options.page === 'number'
      ? options.page
      : Number.parseInt(options.page ?? '1', 10);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
  const pageSize = 20;
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  const supabase = await createServerSupabase();

  let listQuery = supabase
    .from('notifications')
    .select(NOTIFICATION_SELECT_COLS, { count: 'exact' })
    .eq('recipient_id', userId)
    .order('created_at', { ascending: false })
    .range(from, to);

  if (filter === 'unread') {
    listQuery = listQuery.eq('is_read', false);
  }

  const [{ data, count }, unreadCount] = await Promise.all([
    listQuery,
    getUnreadNotificationCount(userId),
  ]);

  const totalCount = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  return {
    items: (data ?? []).map(mapNotificationRow),
    totalCount,
    unreadCount,
    page: Math.min(page, totalPages),
    pageSize,
    totalPages,
    filter,
  };
}
