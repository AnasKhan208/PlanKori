import 'server-only';
import { cache } from 'react';
import { getHostEscrowProtectedTotal } from '@/features/payments/queries';
import {
  getActiveSubscriptionWithUsage,
  getPublicPricingData,
} from '@/features/subscriptions/queries';
import type {
  Database,
  EscrowTrack,
  EventStatus,
  InvitationStatus,
  MilestoneStatus,
  MilestoneType,
  PlanTier,
  SubscriptionStatus,
} from '@/lib/supabase/database.types';
import { createServerSupabase } from '@/lib/supabase/server';
import {
  ACTIVE_EVENT_STATUSES,
  calculateTaskProgress,
  isActiveBidStatus,
  isActiveEventStatus,
  type TaskProgressSummary,
} from '@/lib/constants/state-transitions';
import {
  getAwardWindowDeadlineIso,
  getCurrentMonthStartInDhaka,
  getDaysUntilDateInDhaka,
  getTodayInDhaka,
  isWithinAwardWindow,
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
  maxEventsLifetime: number | null;
  maxEventsPerMonth: number | null;
  maxInvitesPerEvent: number | null;
}

export interface EventInvitationItem {
  id: string;
  eventId: string;
  companyId: string;
  companyName: string;
  companySlug: string;
  companyDivision: string | null;
  companyDistrict: string | null;
  companyAvgRating: number;
  companyReviewCount: number;
  companyLogoUrl: string | null;
  message: string | null;
  status: InvitationStatus;
  declineReason: string | null;
  respondedAt: string | null;
  createdAt: string;
}

export interface EscrowMilestoneItem {
  id: string;
  track: EscrowTrack;
  eventId: string;
  bidId: string | null;
  bookingId: string | null;
  milestoneType: MilestoneType;
  title: string;
  sequenceOrder: number;
  percentage: number;
  grossAmount: number;
  commissionRatePct: number;
  commissionAmount: number;
  netPayoutAmount: number;
  dueDate: string;
  status: MilestoneStatus;
  fundedAt?: string | null;
  fundedPaymentId?: string | null;
  releaseRequestedAt?: string | null;
  releaseRequestedBy?: string | null;
  releaseNote?: string | null;
  autoApproveAfter?: string | null;
  approvedAt?: string | null;
  approvedBy?: string | null;
  autoApproved?: boolean;
  releasedAt?: string | null;
  payoutPaymentId?: string | null;
  refundedAmount?: number;
  retainedAmount?: number;
  retainedCommissionAmount?: number;
  retainedNetPayoutAmount?: number;
  cancelledAt?: string | null;
}

export interface InvitableCompanyItem {
  id: string;
  companyName: string;
  slug: string;
  tagline: string | null;
  logoUrl: string | null;
  division: string | null;
  district: string | null;
  serviceAreas: string[];
  avgRating: number;
  reviewCount: number;
  completedEventsCount: number;
  isFeatured: boolean;
  alreadyInvited: boolean;
  invitationStatus: InvitationStatus | null;
}

export interface InvitableCompaniesResult {
  items: InvitableCompanyItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  eventDivision: string;
}

export interface AwardedCompanySummary {
  id: string;
  companyName: string;
  slug: string;
  logoUrl: string | null;
  division: string | null;
  district: string | null;
  avgRating: number;
  reviewCount: number;
  completedEventsCount: number;
}

export interface HostQuotaSummary {
  periodMonth: string;
  eventsPostedCount: number;
  lifetimeEventsPublished: number;
  maxEventsLifetime: number | null;
  isPaid: boolean;
  isInGrace: boolean;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  subscriptionStatus: SubscriptionStatus | null;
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
  checklistProgress: TaskProgressSummary | null;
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
  cancelledBy: string | null;
  cancelledAt: string | null;
  winningBidId: string | null;
  awardedCompanyId: string | null;
  agreedTotalAmount: number | null;
  readyForCompletionAt: string | null;
  completedAt: string | null;
  awardedCompany: AwardedCompanySummary | null;
  invitations: EventInvitationItem[];
  milestones: EscrowMilestoneItem[];
  hostHasPhone: boolean;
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

export interface HostDecisionEventItem {
  id: string;
  title: string;
  status: EventStatus;
  eventDate: string;
  biddingDeadline: string;
  awardByIso: string;
  activeBidsCount: number;
  division: string;
  district: string;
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
    checklistProgress: TaskProgressSummary | null;
  } | null;
  quota: HostQuotaSummary;
  eventsWaitingDecision: HostDecisionEventItem[];
  recentEvents: EventListItem[];
}

const PAGE_SIZE = 10;
const INVITABLE_PAGE_SIZE = 10;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FALLBACK_HOST_FREE_PLAN: HostPlanSummary = {
  code: 'host_free',
  tier: 'free',
  nameEn: 'Host Free',
  nameBn: 'হোস্ট ফ্রি',
  priceMonthlyBdt: 0,
  priceAnnualBdt: 0,
  maxEventsLifetime: 5,
  maxEventsPerMonth: null,
  maxInvitesPerEvent: 10,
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
  counts?: { total: number; active: number },
  checklistProgress: TaskProgressSummary | null = null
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
    checklistProgress,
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
  _userId: string
): Promise<HostQuotaSummary> {
  void _userId;
  const [summary, pricing] = await Promise.all([
    getActiveSubscriptionWithUsage(),
    getPublicPricingData(),
  ]);

  const allHostPlans: HostPlanSummary[] = pricing.plans
    .filter((p) => p.targetRole === 'host')
    .map((p) => ({
      code: p.code,
      tier: p.tier,
      nameEn: p.nameEn,
      nameBn: p.nameBn,
      priceMonthlyBdt: p.priceMonthlyBdt,
      priceAnnualBdt: p.priceAnnualBdt,
      maxEventsLifetime: p.maxEventsLifetime,
      maxEventsPerMonth: null,
      maxInvitesPerEvent: p.maxInvitesPerEvent,
    }));

  const matchedPlan =
    (summary
      ? allHostPlans.find((p) => p.code === summary.effectivePlanCode)
      : undefined) ??
    allHostPlans.find((p) => p.code === 'host_free') ??
    FALLBACK_HOST_FREE_PLAN;

  return {
    periodMonth: summary?.usage.periodMonth ?? getCurrentMonthStartInDhaka(),
    eventsPostedCount: summary?.usage.eventsPostedCount ?? 0,
    lifetimeEventsPublished: summary?.usage.lifetimeEventsPublished ?? 0,
    maxEventsLifetime: summary?.limits.maxEventsLifetime ?? matchedPlan.maxEventsLifetime,
    isPaid: summary?.isPaid ?? false,
    isInGrace: summary?.isInGrace ?? false,
    currentPeriodEnd: summary?.currentPeriodEnd ?? null,
    cancelAtPeriodEnd: summary?.cancelAtPeriodEnd ?? false,
    subscriptionStatus: summary?.subscriptionStatus ?? null,
    activePlan: matchedPlan,
    allHostPlans:
      allHostPlans.length > 0 ? allHostPlans : [FALLBACK_HOST_FREE_PLAN],
    canUseInviteOnly: true,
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
  const progressByEventId = new Map<string, TaskProgressSummary>();

  if (pageEventIds.length > 0) {
    // Explicit columns only (never select '*' or host_notes per D1)
    const [{ data: bidRows }, { data: hostTaskRows }] = await Promise.all([
      supabase
        .from('bids')
        .select('event_id, status')
        .in('event_id', pageEventIds),
      supabase
        .from('host_event_tasks')
        .select('event_id, status')
        .in('event_id', pageEventIds),
    ]);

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

    const groupedTasks = new Map<
      string,
      Array<{ status: Database['public']['Enums']['task_status'] }>
    >();
    for (const task of hostTaskRows ?? []) {
      const list = groupedTasks.get(task.event_id);
      if (list) {
        list.push({ status: task.status });
      } else {
        groupedTasks.set(task.event_id, [{ status: task.status }]);
      }
    }
    for (const row of pageRows) {
      if (
        row.status === 'awarded' ||
        row.status === 'in_progress' ||
        row.status === 'completed' ||
        row.status === 'disputed'
      ) {
        progressByEventId.set(
          row.id,
          calculateTaskProgress(groupedTasks.get(row.id) ?? [])
        );
      }
    }
  }

  const totalCount = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  return {
    items: pageRows.map((row) =>
      mapEventRowToListItem(
        row,
        bidCountsByEventId.get(row.id),
        progressByEventId.get(row.id) ?? null
      )
    ),
    totalCount,
    page: Math.min(page, totalPages),
    pageSize: PAGE_SIZE,
    totalPages,
    statusFilter,
    counts,
  };
}

function escapePostgrestLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (match) => `\\${match}`);
}

export async function getEventInvitations(
  eventId: string
): Promise<EventInvitationItem[]> {
  if (!UUID_REGEX.test(eventId)) {
    return [];
  }

  const supabase = await createServerSupabase();
  const { data: invRows } = await supabase
    .from('event_invitations')
    .select('id, event_id, company_id, message, status, decline_reason, responded_at, created_at')
    .eq('event_id', eventId)
    .order('created_at', { ascending: false });

  const rows = invRows ?? [];
  if (rows.length === 0) {
    return [];
  }

  const companyIds = Array.from(new Set(rows.map((r) => r.company_id)));
  const { data: companies } = await supabase
    .from('public_companies')
    .select(
      'id, company_name, slug, division, district, avg_rating, review_count, logo_url'
    )
    .in('id', companyIds);

  const compById = new Map((companies ?? []).map((c) => [c.id, c]));

  return rows.map((inv) => {
    const comp = compById.get(inv.company_id);
    return {
      id: inv.id,
      eventId: inv.event_id,
      companyId: inv.company_id,
      companyName: comp?.company_name ?? 'Company',
      companySlug: comp?.slug ?? '',
      companyDivision: comp?.division ?? null,
      companyDistrict: comp?.district ?? null,
      companyAvgRating: Number(comp?.avg_rating ?? 0),
      companyReviewCount: comp?.review_count ?? 0,
      companyLogoUrl: comp?.logo_url ?? null,
      message: inv.message,
      status: inv.status,
      declineReason: inv.decline_reason,
      respondedAt: inv.responded_at,
      createdAt: inv.created_at,
    };
  });
}

export async function searchInvitableCompanies(params: {
  eventId: string;
  eventDivision: string;
  q?: string;
  division?: string;
  serviceAreaOnly?: boolean;
  page?: number;
}): Promise<InvitableCompaniesResult> {
  const supabase = await createServerSupabase();
  const page = Math.max(1, params.page ?? 1);
  const from = (page - 1) * INVITABLE_PAGE_SIZE;
  const to = from + INVITABLE_PAGE_SIZE - 1;

  let query = supabase
    .from('public_companies')
    .select(
      'id, company_name, slug, tagline, logo_url, division, district, service_areas, avg_rating, review_count, completed_events_count, is_featured',
      { count: 'exact' }
    );

  const trimmedQ = (params.q ?? '').trim();
  if (trimmedQ) {
    const escaped = escapePostgrestLikePattern(trimmedQ);
    query = query.ilike('company_name', `%${escaped}%`);
  }

  const trimmedDiv = (params.division ?? '').trim();
  if (trimmedDiv) {
    query = query.eq('division', trimmedDiv);
  }

  if (params.serviceAreaOnly && params.eventDivision) {
    query = query.contains('service_areas', [params.eventDivision]);
  }

  const [{ data: compRows, count }, { data: existingInvs }] = await Promise.all([
    query
      .order('is_featured', { ascending: false })
      .order('avg_rating', { ascending: false })
      .order('review_count', { ascending: false })
      .order('company_name', { ascending: true })
      .range(from, to),
    supabase
      .from('event_invitations')
      .select('company_id, status')
      .eq('event_id', params.eventId),
  ]);

  const invByCompanyId = new Map(
    (existingInvs ?? []).map((inv) => [inv.company_id, inv.status])
  );

  const totalCount = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / INVITABLE_PAGE_SIZE));

  return {
    items: (compRows ?? []).map((c) => {
      const status = invByCompanyId.get(c.id) ?? null;
      return {
        id: c.id,
        companyName: c.company_name,
        slug: c.slug,
        tagline: c.tagline,
        logoUrl: c.logo_url,
        division: c.division,
        district: c.district,
        serviceAreas: c.service_areas ?? [],
        avgRating: Number(c.avg_rating ?? 0),
        reviewCount: c.review_count ?? 0,
        completedEventsCount: c.completed_events_count ?? 0,
        isFeatured: c.is_featured,
        alreadyInvited: status !== null,
        invitationStatus: status,
      };
    }),
    totalCount,
    page: Math.min(page, totalPages),
    pageSize: INVITABLE_PAGE_SIZE,
    totalPages,
    eventDivision: params.eventDivision,
  };
}

/**
 * Fetches an event owned by `userId` along with its attachments and 60s
 * server-generated signed URLs. Never logs signed URLs or storage paths.
 */
export const getHostEventDetail = cache(
  async (userId: string, eventId: string): Promise<HostEventDetail | null> => {
    if (!UUID_REGEX.test(eventId)) {
      return null;
    }

    const supabase = await createServerSupabase();

    const [eventRes, attachmentsRes, bidsRes, invitations, milestonesRes, profileRes] =
      await Promise.all([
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
        getEventInvitations(eventId),
        supabase
          .from('escrow_milestones')
          .select(
            'id, track, event_id, bid_id, booking_id, milestone_type, title, sequence_order, percentage, gross_amount, commission_rate_pct, commission_amount, net_payout_amount, due_date, status, funded_at, funded_payment_id, release_requested_at, release_requested_by, release_note, auto_approve_after, approved_at, approved_by, auto_approved, released_at, payout_payment_id, refunded_amount, retained_amount, retained_commission_amount, retained_net_payout_amount, cancelled_at'
          )
          .eq('event_id', eventId)
          .eq('track', 'host_to_company')
          .order('sequence_order', { ascending: true }),
        supabase
          .from('profiles')
          .select('phone')
          .eq('id', userId)
          .maybeSingle(),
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

    let awardedCompany: AwardedCompanySummary | null = null;
    if (eventRes.data.awarded_company_id) {
      const { data: compRow } = await supabase
        .from('public_companies')
        .select(
          'id, company_name, slug, logo_url, division, district, avg_rating, review_count, completed_events_count'
        )
        .eq('id', eventRes.data.awarded_company_id)
        .maybeSingle();

      if (compRow) {
        awardedCompany = {
          id: compRow.id,
          companyName: compRow.company_name,
          slug: compRow.slug,
          logoUrl: compRow.logo_url,
          division: compRow.division,
          district: compRow.district,
          avgRating: Number(compRow.avg_rating ?? 0),
          reviewCount: compRow.review_count ?? 0,
          completedEventsCount: compRow.completed_events_count ?? 0,
        };
      }
    }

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

    const milestones: EscrowMilestoneItem[] = (milestonesRes.data ?? []).map(
      (m) => ({
        id: m.id,
        track: m.track,
        eventId: m.event_id,
        bidId: m.bid_id,
        bookingId: m.booking_id,
        milestoneType: m.milestone_type,
        title: m.title,
        sequenceOrder: m.sequence_order,
        percentage: Number(m.percentage),
        grossAmount: Number(m.gross_amount),
        commissionRatePct: Number(m.commission_rate_pct),
        commissionAmount: Number(m.commission_amount),
        netPayoutAmount: Number(m.net_payout_amount),
        dueDate: m.due_date,
        status: m.status,
        fundedAt: m.funded_at,
        fundedPaymentId: m.funded_payment_id,
        releaseRequestedAt: m.release_requested_at,
        releaseRequestedBy: m.release_requested_by,
        releaseNote: m.release_note,
        autoApproveAfter: m.auto_approve_after,
        approvedAt: m.approved_at,
        approvedBy: m.approved_by,
        autoApproved: m.auto_approved,
        releasedAt: m.released_at,
        payoutPaymentId: m.payout_payment_id,
        refundedAmount: Number(m.refunded_amount ?? 0),
        retainedAmount: Number(m.retained_amount ?? 0),
        retainedCommissionAmount: Number(m.retained_commission_amount ?? 0),
        retainedNetPayoutAmount: Number(m.retained_net_payout_amount ?? 0),
        cancelledAt: m.cancelled_at,
      })
    );

    return {
      ...base,
      description: eventRes.data.description,
      addressLine: eventRes.data.address_line,
      cancellationReason: eventRes.data.cancellation_reason,
      cancelledBy: eventRes.data.cancelled_by,
      cancelledAt: eventRes.data.cancelled_at,
      winningBidId: eventRes.data.winning_bid_id,
      awardedCompanyId: eventRes.data.awarded_company_id,
      agreedTotalAmount:
        eventRes.data.agreed_total_amount !== null
          ? Number(eventRes.data.agreed_total_amount)
          : null,
      readyForCompletionAt: eventRes.data.ready_for_completion_at,
      completedAt: eventRes.data.completed_at,
      awardedCompany,
      invitations,
      milestones,
      hostHasPhone: Boolean(profileRes.data?.phone?.trim()),
      attachments,
    };
  }
);

export async function getHostDashboardData(
  userId: string
): Promise<HostDashboardData> {
  const supabase = await createServerSupabase();
  const todayDhaka = getTodayInDhaka();

  const [eventsRes, quota, escrowProtectedBdt] = await Promise.all([
    supabase
      .from('events')
      .select('*, event_categories ( id, slug, name_en, name_bn )')
      .eq('host_id', userId)
      .is('deleted_at', null)
      .order('created_at', { ascending: false }),
    getHostMonthlyQuotaSummary(userId),
    getHostEscrowProtectedTotal(userId),
  ]);

  const rows = eventsRes.data ?? [];
  const eventIds = rows.map((r) => r.id);
  const bidCountsByEventId = new Map<string, { total: number; active: number }>();
  const progressByEventId = new Map<string, TaskProgressSummary>();
  let bidsAwaitingReviewCount = 0;

  if (eventIds.length > 0) {
    const [{ data: bidRows }, { data: hostTaskRows }] = await Promise.all([
      supabase
        .from('bids')
        .select('event_id, status')
        .in('event_id', eventIds),
      supabase
        .from('host_event_tasks')
        .select('event_id, status')
        .in('event_id', eventIds),
    ]);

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

    const groupedTasks = new Map<
      string,
      Array<{ status: Database['public']['Enums']['task_status'] }>
    >();
    for (const task of hostTaskRows ?? []) {
      const list = groupedTasks.get(task.event_id);
      if (list) {
        list.push({ status: task.status });
      } else {
        groupedTasks.set(task.event_id, [{ status: task.status }]);
      }
    }
    for (const row of rows) {
      if (
        row.status === 'awarded' ||
        row.status === 'in_progress' ||
        row.status === 'completed' ||
        row.status === 'disputed'
      ) {
        progressByEventId.set(
          row.id,
          calculateTaskProgress(groupedTasks.get(row.id) ?? [])
        );
      }
    }
  }

  let activeEventsCount = 0;

  let upcomingCandidate: {
    id: string;
    title: string;
    eventDate: string;
    daysUntil: number;
    status: EventStatus;
    checklistProgress: TaskProgressSummary | null;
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
          checklistProgress: progressByEventId.get(row.id) ?? null,
        };
      }
    }
  }

  const eventsWaitingDecision: HostDecisionEventItem[] = rows
    .filter(
      (row) =>
        (row.status === 'published' || row.status === 'bidding_closed') &&
        (bidCountsByEventId.get(row.id)?.active ?? 0) > 0 &&
        isWithinAwardWindow(row.bidding_deadline)
    )
    .map((row) => ({
      id: row.id,
      title: row.title,
      status: row.status,
      eventDate: row.event_date,
      biddingDeadline: row.bidding_deadline,
      awardByIso: getAwardWindowDeadlineIso(row.bidding_deadline),
      activeBidsCount: bidCountsByEventId.get(row.id)?.active ?? 0,
      division: row.division,
      district: row.district,
    }))
    .sort((a, b) => Date.parse(a.awardByIso) - Date.parse(b.awardByIso))
    .slice(0, 5);

  return {
    activeEventsCount,
    bidsAwaitingReviewCount,
    escrowProtectedBdt,
    upcomingEvent: upcomingCandidate,
    quota,
    eventsWaitingDecision,
    recentEvents: rows
      .slice(0, 5)
      .map((row) =>
        mapEventRowToListItem(
          row,
          bidCountsByEventId.get(row.id),
          progressByEventId.get(row.id) ?? null
        )
      ),
  };
}

export { ACTIVE_EVENT_STATUSES };
