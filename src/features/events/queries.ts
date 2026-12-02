import 'server-only';
import type { Database, EventStatus, PlanTier } from '@/lib/supabase/database.types';
import { createServerSupabase } from '@/lib/supabase/server';
import {
  ACTIVE_EVENT_STATUSES,
  isActiveBidStatus,
  isActiveEventStatus,
} from '@/lib/constants/state-transitions';
import {
  getCurrentMonthStartInDhaka,
  getDaysUntilDateInDhaka,
  getTodayInDhaka,
} from '@/lib/utils/date';

export type EventCategoryRow =
  Database['public']['Tables']['event_categories']['Row'];
export type EventRow = Database['public']['Tables']['events']['Row'];
export type EventAttachmentRow =
  Database['public']['Tables']['event_attachments']['Row'];

export type HostEventStatusFilter =
  | 'all'
  | 'draft'
  | 'published'
  | 'bidding_closed'
  | 'awarded_group'
  | 'cancelled';

export interface HostPlanSummary {
  code: string;
  tier: PlanTier;
  nameEn: string;
  nameBn: string;
  priceMonthlyBdt: number;
  priceAnnualBdt: number;
  maxEventsPerMonth: number | null;
}

export interface HostQuotaSummary {
  periodMonth: string;
  eventsPostedCount: number;
  activePlan: HostPlanSummary;
  allHostPlans: HostPlanSummary[];
  canUseInviteOnly: boolean;
}

export interface EventListItem {
  id: string;
  title: string;
  status: EventStatus;
  isInviteOnly: boolean;
  eventDate: string;
  eventEndDate: string | null;
  startTime: string | null;
  biddingDeadline: string;
  division: string;
  district: string;
  venueName: string | null;
  guestCount: number;
  budgetMin: number;
  budgetMax: number;
  bidsCount: number;
  activeBidsCount: number;
  createdAt: string;
  updatedAt: string;
  category: {
    id: string;
    slug: string;
    nameEn: string;
    nameBn: string;
  } | null;
}

export interface EventAttachmentWithSignedUrl {
  id: string;
  eventId: string;
  filePath: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  createdAt: string;
  signedUrl: string | null;
}

export interface HostEventDetail extends EventListItem {
  description: string;
  addressLine: string | null;
  cancellationReason: string | null;
  cancelledAt: string | null;
  attachments: EventAttachmentWithSignedUrl[];
}

export interface HostEventsListResult {
  items: EventListItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  statusFilter: HostEventStatusFilter;
  counts: Record<HostEventStatusFilter, number>;
}

export interface HostDashboardData {
  activeEventsCount: number;
  bidsAwaitingReviewCount: number;
  escrowProtectedBdt: number;
  upcomingEvent: {
    id: string;
    title: string;
    eventDate: string;
    daysUntil: number;
    status: EventStatus;
  } | null;
  quota: HostQuotaSummary;
  recentEvents: EventListItem[];
}

const PAGE_SIZE = 10;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FALLBACK_HOST_FREE_PLAN: HostPlanSummary = {
  code: 'host_free',
  tier: 'free',
  nameEn: 'Host Free',
  nameBn: 'হোস্ট ফ্রি',
  priceMonthlyBdt: 0,
  priceAnnualBdt: 0,
  maxEventsPerMonth: 2,
};

function mapCategoryRelation(
  raw:
    | { id: string; slug: string; name_en: string; name_bn: string }
    | Array<{ id: string; slug: string; name_en: string; name_bn: string }>
    | null
): EventListItem['category'] {
  const cat = Array.isArray(raw) ? raw[0] : raw;
  if (!cat) return null;
  return {
    id: cat.id,
    slug: cat.slug,
    nameEn: cat.name_en,
    nameBn: cat.name_bn,
  };
}

function mapEventRowToListItem(
  row: EventRow & {
    event_categories?:
      | { id: string; slug: string; name_en: string; name_bn: string }
      | Array<{ id: string; slug: string; name_en: string; name_bn: string }>
      | null;
  },
  counts?: { total: number; active: number }
): EventListItem {
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    isInviteOnly: row.is_invite_only,
    eventDate: row.event_date,
    eventEndDate: row.event_end_date,
    startTime: row.start_time,
    biddingDeadline: row.bidding_deadline,
    division: row.division,
    district: row.district,
    venueName: row.venue_name,
    guestCount: row.guest_count,
    budgetMin: Number(row.budget_min),
    budgetMax: Number(row.budget_max),
    bidsCount: counts?.total ?? 0,
    activeBidsCount: counts?.active ?? 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    category: mapCategoryRelation(row.event_categories ?? null),
  };
}

export function normalizeHostEventStatusFilter(
  raw: string | undefined
): HostEventStatusFilter {
  switch (raw) {
    case 'draft':
    case 'published':
    case 'bidding_closed':
    case 'awarded_group':
    case 'cancelled':
      return raw;
    default:
      return 'all';
  }
}

export async function getActiveEventCategories(): Promise<EventCategoryRow[]> {
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from('event_categories')
    .select('*')
    .eq('is_active', true)
    .order('display_order', { ascending: true });

  return data ?? [];
}

export async function getHostMonthlyQuotaSummary(
  userId: string
): Promise<HostQuotaSummary> {
  const supabase = await createServerSupabase();
  const periodMonth = getCurrentMonthStartInDhaka();

  const [subRes, usageRes, plansRes] = await Promise.all([
    supabase
      .from('subscriptions')
      .select(
        'status, subscription_plans ( code, tier, name_en, name_bn, price_monthly_bdt, price_annual_bdt, max_events_per_month )'
      )
      .eq('subscriber_id', userId)
      .in('status', ['trialing', 'active', 'past_due'])
      .maybeSingle(),
    supabase
      .from('subscription_usage')
      .select('events_posted_count')
      .eq('subscriber_id', userId)
      .eq('period_month', periodMonth)
      .maybeSingle(),
    supabase
      .from('subscription_plans')
      .select(
        'code, tier, name_en, name_bn, price_monthly_bdt, price_annual_bdt, max_events_per_month'
      )
      .eq('target_role', 'host')
      .eq('is_active', true)
      .order('price_monthly_bdt', { ascending: true }),
  ]);

  const rawPlan = subRes.data?.subscription_plans;
  const planObj = Array.isArray(rawPlan) ? rawPlan[0] : rawPlan;

  const activePlan: HostPlanSummary = planObj
    ? {
        code: planObj.code,
        tier: planObj.tier,
        nameEn: planObj.name_en,
        nameBn: planObj.name_bn,
        priceMonthlyBdt: Number(planObj.price_monthly_bdt),
        priceAnnualBdt: Number(planObj.price_annual_bdt),
        maxEventsPerMonth: planObj.max_events_per_month,
      }
    : FALLBACK_HOST_FREE_PLAN;

  const allHostPlans: HostPlanSummary[] = (plansRes.data ?? []).map((p) => ({
    code: p.code,
    tier: p.tier,
    nameEn: p.name_en,
    nameBn: p.name_bn,
    priceMonthlyBdt: Number(p.price_monthly_bdt),
    priceAnnualBdt: Number(p.price_annual_bdt),
    maxEventsPerMonth: p.max_events_per_month,
  }));

  return {
    periodMonth,
    eventsPostedCount: usageRes.data?.events_posted_count ?? 0,
    activePlan,
    allHostPlans:
      allHostPlans.length > 0 ? allHostPlans : [FALLBACK_HOST_FREE_PLAN],
    canUseInviteOnly:
      activePlan.tier === 'basic' || activePlan.tier === 'premium',
  };
}

export async function getHostEventsList(
  userId: string,
  params: { status?: string; page?: string }
): Promise<HostEventsListResult> {
  const supabase = await createServerSupabase();
  const statusFilter = normalizeHostEventStatusFilter(params.status);
  const parsedPage = Number.parseInt(params.page ?? '1', 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;

  // Fetch lightweight statuses for tab counts via RLS
  const { data: statusRows } = await supabase
    .from('events')
    .select('status')
    .eq('host_id', userId)
    .is('deleted_at', null);

  const counts: Record<HostEventStatusFilter, number> = {
    all: 0,
    draft: 0,
    published: 0,
    bidding_closed: 0,
    awarded_group: 0,
    cancelled: 0,
  };

  for (const row of statusRows ?? []) {
    counts.all += 1;
    if (row.status === 'draft') counts.draft += 1;
    else if (row.status === 'published') counts.published += 1;
    else if (row.status === 'bidding_closed') counts.bidding_closed += 1;
    else if (row.status === 'cancelled') counts.cancelled += 1;
    else if (
      row.status === 'awarded' ||
      row.status === 'in_progress' ||
      row.status === 'completed' ||
      row.status === 'disputed' ||
      row.status === 'expired'
    ) {
      counts.awarded_group += 1;
    }
  }

  let query = supabase
    .from('events')
    .select('*, event_categories ( id, slug, name_en, name_bn )', {
      count: 'exact',
    })
    .eq('host_id', userId)
    .is('deleted_at', null);

  if (statusFilter === 'draft') {
    query = query.eq('status', 'draft');
  } else if (statusFilter === 'published') {
    query = query.eq('status', 'published');
  } else if (statusFilter === 'bidding_closed') {
    query = query.eq('status', 'bidding_closed');
  } else if (statusFilter === 'cancelled') {
    query = query.eq('status', 'cancelled');
  } else if (statusFilter === 'awarded_group') {
    query = query.in('status', [
      'awarded',
      'in_progress',
      'completed',
      'disputed',
      'expired',
    ]);
  }

  const from = (page - 1) * PAGE_SIZE;
  const to = from + PAGE_SIZE - 1;

  const { data, count } = await query
    .order('created_at', { ascending: false })
    .range(from, to);

  const pageRows = data ?? [];
  const pageEventIds = pageRows.map((r) => r.id);
  const bidCountsByEventId = new Map<string, { total: number; active: number }>();

  if (pageEventIds.length > 0) {
    // Explicit columns only (never select '*' or host_notes per D1)
    const { data: bidRows } = await supabase
      .from('bids')
      .select('event_id, status')
      .in('event_id', pageEventIds);

    for (const bid of bidRows ?? []) {
      const entry = bidCountsByEventId.get(bid.event_id) ?? {
        total: 0,
        active: 0,
      };
      entry.total += 1;
      if (isActiveBidStatus(bid.status)) {
        entry.active += 1;
      }
      bidCountsByEventId.set(bid.event_id, entry);
    }
  }

  const totalCount = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  return {
    items: pageRows.map((row) =>
      mapEventRowToListItem(row, bidCountsByEventId.get(row.id))
    ),
    totalCount,
    page: Math.min(page, totalPages),
    pageSize: PAGE_SIZE,
    totalPages,
    statusFilter,
    counts,
  };
}

/**
 * Fetches an event owned by `userId` along with its attachments and 60s
 * server-generated signed URLs. Never logs signed URLs or storage paths.
 */
export async function getHostEventDetail(
  userId: string,
  eventId: string
): Promise<HostEventDetail | null> {
  if (!UUID_REGEX.test(eventId)) {
    return null;
  }

  const supabase = await createServerSupabase();

  const [eventRes, attachmentsRes, bidsRes] = await Promise.all([
    supabase
      .from('events')
      .select('*, event_categories ( id, slug, name_en, name_bn )')
      .eq('id', eventId)
      .eq('host_id', userId)
      .is('deleted_at', null)
      .maybeSingle(),
    supabase
      .from('event_attachments')
      .select('*')
      .eq('event_id', eventId)
      .order('created_at', { ascending: true }),
    supabase
      .from('bids')
      .select('id, status')
      .eq('event_id', eventId),
  ]);

  if (!eventRes.data) {
    return null;
  }

  const bidRows = bidsRes.data ?? [];
  const bidSummary = {
    total: bidRows.length,
    active: bidRows.filter((b) => isActiveBidStatus(b.status)).length,
  };

  const base = mapEventRowToListItem(eventRes.data, bidSummary);
  const rawAttachments = attachmentsRes.data ?? [];

  const attachments: EventAttachmentWithSignedUrl[] = await Promise.all(
    rawAttachments.map(async (att) => {
      const { data: signed } = await supabase.storage
        .from('event-attachments')
        .createSignedUrl(att.file_path, 60);

      return {
        id: att.id,
        eventId: att.event_id,
        filePath: att.file_path,
        fileName: att.file_name,
        mimeType: att.mime_type,
        fileSizeBytes: att.file_size_bytes,
        createdAt: att.created_at,
        signedUrl: signed?.signedUrl ?? null,
      };
    })
  );

  return {
    ...base,
    description: eventRes.data.description,
    addressLine: eventRes.data.address_line,
    cancellationReason: eventRes.data.cancellation_reason,
    cancelledAt: eventRes.data.cancelled_at,
    attachments,
  };
}

export async function getHostDashboardData(
  userId: string
): Promise<HostDashboardData> {
  const supabase = await createServerSupabase();
  const todayDhaka = getTodayInDhaka();

  const [eventsRes, quota] = await Promise.all([
    supabase
      .from('events')
      .select('*, event_categories ( id, slug, name_en, name_bn )')
      .eq('host_id', userId)
      .is('deleted_at', null)
      .order('created_at', { ascending: false }),
    getHostMonthlyQuotaSummary(userId),
  ]);

  const rows = eventsRes.data ?? [];
  const eventIds = rows.map((r) => r.id);
  const bidCountsByEventId = new Map<string, { total: number; active: number }>();
  let bidsAwaitingReviewCount = 0;

  if (eventIds.length > 0) {
    const { data: bidRows } = await supabase
      .from('bids')
      .select('event_id, status')
      .in('event_id', eventIds);

    for (const bid of bidRows ?? []) {
      const entry = bidCountsByEventId.get(bid.event_id) ?? {
        total: 0,
        active: 0,
      };
      entry.total += 1;
      if (isActiveBidStatus(bid.status)) {
        entry.active += 1;
        bidsAwaitingReviewCount += 1;
      }
      bidCountsByEventId.set(bid.event_id, entry);
    }
  }

  let activeEventsCount = 0;

  let upcomingCandidate: {
    id: string;
    title: string;
    eventDate: string;
    daysUntil: number;
    status: EventStatus;
  } | null = null;

  for (const row of rows) {
    if (isActiveEventStatus(row.status)) {
      activeEventsCount += 1;
    }

    if (
      (row.status === 'published' ||
        row.status === 'awarded' ||
        row.status === 'in_progress') &&
      row.event_date >= todayDhaka
    ) {
      const daysUntil = getDaysUntilDateInDhaka(row.event_date) ?? 0;
      if (
        !upcomingCandidate ||
        row.event_date < upcomingCandidate.eventDate
      ) {
        upcomingCandidate = {
          id: row.id,
          title: row.title,
          eventDate: row.event_date,
          daysUntil,
          status: row.status,
        };
      }
    }
  }

  return {
    activeEventsCount,
    bidsAwaitingReviewCount,
    // S11 introduces `escrow_milestones`
    escrowProtectedBdt: 0,
    upcomingEvent: upcomingCandidate,
    quota,
    recentEvents: rows
      .slice(0, 5)
      .map((row) => mapEventRowToListItem(row, bidCountsByEventId.get(row.id))),
  };
}

export { ACTIVE_EVENT_STATUSES };
