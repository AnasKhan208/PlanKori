import 'server-only';
import { markInvitationViewed } from '@/features/bidding/actions';
import {
  JOB_BOARD_PAGE_SIZE,
  parseJobBoardFilters,
  type PackageLineItem,
  type ParsedJobBoardFilters,
  type TimelineItem,
} from '@/features/bidding/schemas';
import type {
  EscrowMilestoneItem,
  EventAttachmentWithSignedUrl,
} from '@/features/events/queries';
import {
  isActiveBidStatus,
  isBidDerivedExpired,
} from '@/lib/constants/state-transitions';
import type {
  BidStatus,
  Database,
  EventStatus,
  InvitationStatus,
  PlanTier,
  VerificationStatus,
} from '@/lib/supabase/database.types';
import { createServerSupabase } from '@/lib/supabase/server';
import {
  getAwardWindowDeadlineIso,
  getCurrentMonthStartInDhaka,
  getTodayInDhaka,
  isWithinAwardWindow,
} from '@/lib/utils/date';

/**
 * Explicit column list for `public.bids` (NEVER `select('*')` and NEVER
 * `host_notes`, which is revoked from `authenticated` per D1).
 */
export const BID_SELECT_COLUMNS =
  'id, event_id, company_id, proposed_amount, cover_letter, package_details, proposed_timeline, valid_until, status, withdrawn_at, accepted_at, created_at, updated_at' as const;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CompanyBidStatusFilter = 'all' | BidStatus;

export interface CompanyPlanSummary {
  code: string;
  tier: PlanTier;
  nameEn: string;
  nameBn: string;
  priceMonthlyBdt: number;
  priceAnnualBdt: number;
  maxBidsPerMonth: number | null;
  maxRfqsPerMonth: number | null;
  commissionRatePct: number;
}

export interface CompanyQuotaSummary {
  periodMonth: string;
  bidsSubmittedCount: number;
  activePlan: CompanyPlanSummary;
  allCompanyPlans: CompanyPlanSummary[];
}

export interface CompanyBiddingContext {
  companyId: string;
  companyName: string;
  verificationStatus: VerificationStatus;
  rejectionReason: string | null;
}

export interface EventCategoryOption {
  id: string;
  slug: string;
  nameEn: string;
  nameBn: string;
}

export interface CompanyJobListItem {
  id: string;
  title: string;
  description: string;
  eventDate: string;
  eventEndDate: string | null;
  startTime: string | null;
  division: string;
  district: string;
  venueName: string | null;
  guestCount: number;
  budgetMin: number;
  budgetMax: number;
  biddingDeadline: string;
  createdAt: string;
  isInviteOnly: boolean;
  isInvited: boolean;
  invitationStatus: InvitationStatus | null;
  invitationMessage: string | null;
  category: EventCategoryOption | null;
  existingBid: {
    id: string;
    status: BidStatus;
    validUntil: string;
  } | null;
}

export interface CompanyBidItem {
  id: string;
  eventId: string;
  companyId: string;
  proposedAmount: number;
  coverLetter: string;
  packageDetails: PackageLineItem[];
  proposedTimeline: TimelineItem[];
  validUntil: string;
  status: BidStatus;
  withdrawnAt: string | null;
  acceptedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CompanyJobDetail {
  job: CompanyJobListItem & { status: EventStatus };
  isOpenForBidding: boolean;
  attachments: EventAttachmentWithSignedUrl[];
  myBid: CompanyBidItem | null;
}

export interface CompanyJobsSearchResult {
  items: CompanyJobListItem[];
  totalCount: number;
  invitedCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  filters: ParsedJobBoardFilters;
  categories: EventCategoryOption[];
}

export interface CompanyBidTrackerItem extends CompanyBidItem {
  milestones: EscrowMilestoneItem[];
  event: {
    id: string;
    title: string;
    eventDate: string;
    division: string;
    district: string;
    venueName: string | null;
    budgetMin: number;
    budgetMax: number;
    biddingDeadline: string;
    status: EventStatus;
    category: EventCategoryOption | null;
  } | null;
}

export interface CompanyBidsListResult {
  items: CompanyBidTrackerItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  statusFilter: CompanyBidStatusFilter;
  counts: Record<CompanyBidStatusFilter, number>;
}

export interface CompanyDashboardData {
  context: CompanyBiddingContext | null;
  quota: CompanyQuotaSummary;
  activeBidsCount: number;
  awardedBidsCount: number;
  openInvitationsCount: number;
  totalBidsCount: number;
  newestMatchingJobs: CompanyJobListItem[];
}

export interface HostComparisonCompanyInfo {
  id: string;
  companyName: string;
  slug: string;
  logoUrl: string | null;
  division: string | null;
  district: string | null;
  avgRating: number;
  reviewCount: number;
  completedEventsCount: number;
  isFeatured: boolean;
  isVerified: boolean;
}

export interface HostBidComparisonItem extends CompanyBidItem {
  hostNotes: string;
  company: HostComparisonCompanyInfo;
}

export interface HostEventBidsComparisonData {
  event: {
    id: string;
    title: string;
    status: EventStatus;
    eventDate: string;
    eventEndDate: string | null;
    biddingDeadline: string;
    awardByIso: string;
    isWithinAwardWindow: boolean;
    isEventDateFuture: boolean;
    budgetMin: number;
    budgetMax: number;
    division: string;
    district: string;
    winningBidId: string | null;
    agreedTotalAmount: number | null;
    category: EventCategoryOption | null;
  };
  hostHasPhone: boolean;
  activeBids: HostBidComparisonItem[];
  otherBids: HostBidComparisonItem[];
  totalBidsCount: number;
  milestones: EscrowMilestoneItem[];
}

const FALLBACK_COMPANY_FREE_PLAN: CompanyPlanSummary = {
  code: 'company_free',
  tier: 'free',
  nameEn: 'Company Free',
  nameBn: 'কোম্পানি ফ্রি',
  priceMonthlyBdt: 0,
  priceAnnualBdt: 0,
  maxBidsPerMonth: 3,
  maxRfqsPerMonth: 10,
  commissionRatePct: 5,
};

function escapePostgrestLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function parsePackageDetailsJson(raw: unknown): PackageLineItem[] {
  if (!Array.isArray(raw)) return [];
  const items: PackageLineItem[] = [];
  for (const entry of raw) {
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const obj = entry as Record<string, unknown>;
      items.push({
        title: typeof obj.title === 'string' ? obj.title : '',
        description: typeof obj.description === 'string' ? obj.description : '',
        quantity: typeof obj.quantity === 'number' ? obj.quantity : 1,
        unit_price: typeof obj.unit_price === 'number' ? obj.unit_price : 0,
      });
    }
  }
  return items;
}

function parseTimelineJson(raw: unknown): TimelineItem[] {
  if (!Array.isArray(raw)) return [];
  const items: TimelineItem[] = [];
  for (const entry of raw) {
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const obj = entry as Record<string, unknown>;
      items.push({
        title: typeof obj.title === 'string' ? obj.title : '',
        due_date: typeof obj.due_date === 'string' ? obj.due_date : null,
        notes: typeof obj.notes === 'string' ? obj.notes : '',
      });
    }
  }
  return items;
}

type RawBidSelectedRow = Pick<
  Database['public']['Tables']['bids']['Row'],
  | 'id'
  | 'event_id'
  | 'company_id'
  | 'proposed_amount'
  | 'cover_letter'
  | 'package_details'
  | 'proposed_timeline'
  | 'valid_until'
  | 'status'
  | 'withdrawn_at'
  | 'accepted_at'
  | 'created_at'
  | 'updated_at'
>;

function mapBidRow(row: RawBidSelectedRow): CompanyBidItem {
  return {
    id: row.id,
    eventId: row.event_id,
    companyId: row.company_id,
    proposedAmount: Number(row.proposed_amount),
    coverLetter: row.cover_letter,
    packageDetails: parsePackageDetailsJson(row.package_details),
    proposedTimeline: parseTimelineJson(row.proposed_timeline),
    validUntil: row.valid_until,
    status: row.status,
    withdrawnAt: row.withdrawn_at,
    acceptedAt: row.accepted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function normalizeCompanyBidStatusFilter(
  raw: string | undefined
): CompanyBidStatusFilter {
  switch (raw) {
    case 'submitted':
    case 'shortlisted':
    case 'accepted':
    case 'rejected':
    case 'withdrawn':
    case 'expired':
      return raw;
    default:
      return 'all';
  }
}

export async function getCompanyBiddingContext(
  userId: string
): Promise<CompanyBiddingContext | null> {
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from('companies')
    .select('id, company_name, verification_status, rejection_reason')
    .eq('owner_id', userId)
    .is('deleted_at', null)
    .maybeSingle();

  if (!data) {
    return null;
  }

  return {
    companyId: data.id,
    companyName: data.company_name,
    verificationStatus: data.verification_status,
    rejectionReason: data.rejection_reason,
  };
}

export async function getCompanyMonthlyQuotaSummary(
  userId: string
): Promise<CompanyQuotaSummary> {
  const supabase = await createServerSupabase();
  const periodMonth = getCurrentMonthStartInDhaka();

  const [subRes, usageRes, plansRes] = await Promise.all([
    supabase
      .from('subscriptions')
      .select(
        'status, subscription_plans!subscriptions_plan_id_fkey ( code, tier, name_en, name_bn, price_monthly_bdt, price_annual_bdt, max_bids_per_month, max_rfqs_per_month, commission_rate_pct )'
      )
      .eq('subscriber_id', userId)
      .in('status', ['trialing', 'active', 'past_due'])
      .maybeSingle(),
    supabase
      .from('subscription_usage')
      .select('bids_submitted_count')
      .eq('subscriber_id', userId)
      .eq('period_month', periodMonth)
      .maybeSingle(),
    supabase
      .from('subscription_plans')
      .select(
        'code, tier, name_en, name_bn, price_monthly_bdt, price_annual_bdt, max_bids_per_month, max_rfqs_per_month, commission_rate_pct'
      )
      .eq('target_role', 'company')
      .eq('is_active', true)
      .order('price_monthly_bdt', { ascending: true }),
  ]);

  const rawPlan = subRes.data?.subscription_plans;
  const planObj = Array.isArray(rawPlan) ? rawPlan[0] : rawPlan;

  const activePlan: CompanyPlanSummary = planObj
    ? {
        code: planObj.code,
        tier: planObj.tier,
        nameEn: planObj.name_en,
        nameBn: planObj.name_bn,
        priceMonthlyBdt: Number(planObj.price_monthly_bdt),
        priceAnnualBdt: Number(planObj.price_annual_bdt),
        maxBidsPerMonth: planObj.max_bids_per_month,
        maxRfqsPerMonth: planObj.max_rfqs_per_month,
        commissionRatePct: Number(planObj.commission_rate_pct),
      }
    : FALLBACK_COMPANY_FREE_PLAN;

  const allCompanyPlans: CompanyPlanSummary[] = (plansRes.data ?? []).map(
    (p) => ({
      code: p.code,
      tier: p.tier,
      nameEn: p.name_en,
      nameBn: p.name_bn,
      priceMonthlyBdt: Number(p.price_monthly_bdt),
      priceAnnualBdt: Number(p.price_annual_bdt),
      maxBidsPerMonth: p.max_bids_per_month,
      maxRfqsPerMonth: p.max_rfqs_per_month,
      commissionRatePct: Number(p.commission_rate_pct),
    })
  );

  return {
    periodMonth,
    bidsSubmittedCount: usageRes.data?.bids_submitted_count ?? 0,
    activePlan,
    allCompanyPlans:
      allCompanyPlans.length > 0
        ? allCompanyPlans
        : [FALLBACK_COMPANY_FREE_PLAN],
  };
}

async function getActiveEventCategoriesMap(): Promise<{
  list: EventCategoryOption[];
  byId: Map<string, EventCategoryOption>;
  bySlug: Map<string, EventCategoryOption>;
}> {
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from('event_categories')
    .select('id, slug, name_en, name_bn')
    .eq('is_active', true)
    .order('display_order', { ascending: true });

  const list: EventCategoryOption[] = (data ?? []).map((cat) => ({
    id: cat.id,
    slug: cat.slug,
    nameEn: cat.name_en,
    nameBn: cat.name_bn,
  }));

  const byId = new Map(list.map((c) => [c.id, c]));
  const bySlug = new Map(list.map((c) => [c.slug, c]));

  return { list, byId, bySlug };
}

export async function searchCompanyOpenJobs(
  companyId: string,
  rawParams: {
    tab?: string;
    q?: string;
    category?: string;
    division?: string;
    district?: string;
    budgetMin?: string;
    budgetMax?: string;
    guestsMin?: string;
    guestsMax?: string;
    dateFrom?: string;
    dateTo?: string;
    sort?: string;
    page?: string;
  }
): Promise<CompanyJobsSearchResult> {
  const supabase = await createServerSupabase();
  const filters = parseJobBoardFilters(rawParams);
  const { list: categories, byId: catById, bySlug: catBySlug } =
    await getActiveEventCategoriesMap();

  let query = supabase
    .from('company_open_events')
    .select(
      'id, category_id, title, description, event_date, event_end_date, start_time, division, district, venue_name, guest_count, budget_min, budget_max, bidding_deadline, created_at, is_invite_only, is_invited, invitation_status, invitation_message',
      { count: 'exact' }
    );

  if (filters.tab === 'invited') {
    query = query.eq('is_invited', true);
  }

  if (filters.category) {
    const resolvedCategoryId = UUID_REGEX.test(filters.category)
      ? filters.category
      : catBySlug.get(filters.category)?.id;
    if (resolvedCategoryId) {
      query = query.eq('category_id', resolvedCategoryId);
    }
  }

  if (filters.division) {
    query = query.eq('division', filters.division);
  }
  if (filters.district) {
    query = query.eq('district', filters.district);
  }
  if (filters.budgetMin !== null) {
    query = query.gte('budget_max', filters.budgetMin);
  }
  if (filters.budgetMax !== null) {
    query = query.lte('budget_min', filters.budgetMax);
  }
  if (filters.guestsMin !== null) {
    query = query.gte('guest_count', filters.guestsMin);
  }
  if (filters.guestsMax !== null) {
    query = query.lte('guest_count', filters.guestsMax);
  }
  if (filters.dateFrom) {
    query = query.gte('event_date', filters.dateFrom);
  }
  if (filters.dateTo) {
    query = query.lte('event_date', filters.dateTo);
  }
  if (filters.q) {
    const escaped = escapePostgrestLikePattern(filters.q);
    query = query.ilike('title', `%${escaped}%`);
  }

  if (filters.sort === 'deadline') {
    query = query.order('bidding_deadline', { ascending: true });
  } else if (filters.sort === 'budget_high') {
    query = query
      .order('budget_max', { ascending: false })
      .order('created_at', { ascending: false });
  } else {
    query = query.order('created_at', { ascending: false });
  }

  const from = (filters.page - 1) * JOB_BOARD_PAGE_SIZE;
  const to = from + JOB_BOARD_PAGE_SIZE - 1;

  const [{ data: openRows, count }, { count: invitedCountRaw }] =
    await Promise.all([
      query.range(from, to),
      supabase
        .from('company_open_events')
        .select('id', { count: 'exact', head: true })
        .eq('is_invited', true),
    ]);
  const rows = openRows ?? [];

  const eventIds = rows.map((r) => r.id);
  const existingBidByEventId = new Map<
    string,
    { id: string; status: BidStatus; validUntil: string }
  >();

  if (eventIds.length > 0) {
    const { data: myBids } = await supabase
      .from('bids')
      .select('id, event_id, status, valid_until')
      .eq('company_id', companyId)
      .in('event_id', eventIds);

    for (const bid of myBids ?? []) {
      existingBidByEventId.set(bid.event_id, {
        id: bid.id,
        status: bid.status,
        validUntil: bid.valid_until,
      });
    }
  }

  const totalCount = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / JOB_BOARD_PAGE_SIZE));

  return {
    items: rows.map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description,
      eventDate: row.event_date,
      eventEndDate: row.event_end_date,
      startTime: row.start_time,
      division: row.division,
      district: row.district,
      venueName: row.venue_name,
      guestCount: row.guest_count,
      budgetMin: Number(row.budget_min),
      budgetMax: Number(row.budget_max),
      biddingDeadline: row.bidding_deadline,
      createdAt: row.created_at,
      isInviteOnly: row.is_invite_only,
      isInvited: row.is_invited,
      invitationStatus: row.invitation_status,
      invitationMessage: row.invitation_message,
      category: catById.get(row.category_id) ?? null,
      existingBid: existingBidByEventId.get(row.id) ?? null,
    })),
    totalCount,
    invitedCount: invitedCountRaw ?? 0,
    page: Math.min(filters.page, totalPages),
    pageSize: JOB_BOARD_PAGE_SIZE,
    totalPages,
    filters,
    categories,
  };
}

/**
 * Fetches masked job brief + attachments (60s signed URLs via caller's server
 * client) + company's own bid. Returns `null` if event is neither open in
 * `company_open_events` nor already bidded on by this company (so notFound()
 * never leaks whether an invisible event exists).
 */
export async function getCompanyJobDetail(
  companyId: string,
  eventId: string
): Promise<CompanyJobDetail | null> {
  if (!UUID_REGEX.test(eventId)) {
    return null;
  }

  const supabase = await createServerSupabase();

  const [openRes, myBidRes, categoriesMap] = await Promise.all([
    supabase
      .from('company_open_events')
      .select(
        'id, category_id, title, description, event_date, event_end_date, start_time, division, district, venue_name, guest_count, budget_min, budget_max, bidding_deadline, created_at, is_invite_only, is_invited, invitation_status, invitation_message'
      )
      .eq('id', eventId)
      .maybeSingle(),
    supabase
      .from('bids')
      .select(BID_SELECT_COLUMNS)
      .eq('event_id', eventId)
      .eq('company_id', companyId)
      .maybeSingle(),
    getActiveEventCategoriesMap(),
  ]);

  let eventStatus: EventStatus = 'published';
  let isOpenForBidding = false;
  let isInviteOnly = false;
  let isInvited = false;
  let invitationStatus: InvitationStatus | null = null;
  let invitationMessage: string | null = null;
  let maskedEvent: {
    id: string;
    category_id: string;
    title: string;
    description: string;
    event_date: string;
    event_end_date: string | null;
    start_time: string | null;
    division: string;
    district: string;
    venue_name: string | null;
    guest_count: number;
    budget_min: number;
    budget_max: number;
    bidding_deadline: string;
    created_at: string;
  } | null = null;

  if (openRes.data) {
    maskedEvent = openRes.data;
    isOpenForBidding = true;
    isInviteOnly = openRes.data.is_invite_only;
    isInvited = openRes.data.is_invited;
    invitationStatus = openRes.data.invitation_status;
    invitationMessage = openRes.data.invitation_message;

    if (isInvited && invitationStatus === 'pending') {
      const viewedRes = await markInvitationViewed(eventId);
      if (viewedRes.success) {
        invitationStatus = viewedRes.data.status;
      }
    }
  } else if (myBidRes.data) {
    const [{ data: biddedEvent }, { data: invRow }] = await Promise.all([
      supabase
        .from('company_bidded_events')
        .select(
          'id, category_id, title, description, event_date, event_end_date, start_time, division, district, venue_name, guest_count, budget_min, budget_max, bidding_deadline, status, created_at'
        )
        .eq('id', eventId)
        .maybeSingle(),
      supabase
        .from('event_invitations')
        .select('status, message')
        .eq('event_id', eventId)
        .eq('company_id', companyId)
        .maybeSingle(),
    ]);

    if (biddedEvent) {
      maskedEvent = biddedEvent;
      eventStatus = biddedEvent.status;
      if (invRow) {
        isInvited = true;
        invitationStatus = invRow.status;
        invitationMessage = invRow.message;
      }
    }
  }

  if (!maskedEvent) {
    return null;
  }

  let attachments: EventAttachmentWithSignedUrl[] = [];
  if (isOpenForBidding) {
    const { data: rawAttachments } = await supabase
      .from('event_attachments')
      .select('id, event_id, file_path, file_name, mime_type, file_size_bytes, created_at')
      .eq('event_id', eventId)
      .order('created_at', { ascending: true });

    attachments = await Promise.all(
      (rawAttachments ?? []).map(async (att) => {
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
  }

  const mappedBid = myBidRes.data ? mapBidRow(myBidRes.data) : null;

  return {
    job: {
      id: maskedEvent.id,
      title: maskedEvent.title,
      description: maskedEvent.description,
      eventDate: maskedEvent.event_date,
      eventEndDate: maskedEvent.event_end_date,
      startTime: maskedEvent.start_time,
      division: maskedEvent.division,
      district: maskedEvent.district,
      venueName: maskedEvent.venue_name,
      guestCount: maskedEvent.guest_count,
      budgetMin: Number(maskedEvent.budget_min),
      budgetMax: Number(maskedEvent.budget_max),
      biddingDeadline: maskedEvent.bidding_deadline,
      createdAt: maskedEvent.created_at,
      isInviteOnly,
      isInvited,
      invitationStatus,
      invitationMessage,
      category: categoriesMap.byId.get(maskedEvent.category_id) ?? null,
      existingBid: mappedBid
        ? {
            id: mappedBid.id,
            status: mappedBid.status,
            validUntil: mappedBid.validUntil,
          }
        : null,
      status: eventStatus,
    },
    isOpenForBidding,
    attachments,
    myBid: mappedBid,
  };
}

export async function getCompanyBidsList(
  companyId: string,
  params: { status?: string; page?: string }
): Promise<CompanyBidsListResult> {
  const supabase = await createServerSupabase();
  const statusFilter = normalizeCompanyBidStatusFilter(params.status);
  const parsedPage = Number.parseInt(params.page ?? '1', 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;

  const [allBidsRes, categoriesMap] = await Promise.all([
    supabase
      .from('bids')
      .select(BID_SELECT_COLUMNS)
      .eq('company_id', companyId)
      .order('created_at', { ascending: false }),
    getActiveEventCategoriesMap(),
  ]);

  const allMapped = (allBidsRes.data ?? []).map(mapBidRow);

  const counts: Record<CompanyBidStatusFilter, number> = {
    all: allMapped.length,
    submitted: 0,
    shortlisted: 0,
    accepted: 0,
    rejected: 0,
    withdrawn: 0,
    expired: 0,
  };

  for (const bid of allMapped) {
    if (isBidDerivedExpired(bid.status, bid.validUntil)) {
      counts.expired += 1;
    } else {
      counts[bid.status] += 1;
    }
  }

  const filtered =
    statusFilter === 'all'
      ? allMapped
      : allMapped.filter((bid) => {
          const derivedExpired = isBidDerivedExpired(bid.status, bid.validUntil);
          if (statusFilter === 'expired') {
            return bid.status === 'expired' || derivedExpired;
          }
          if (statusFilter === 'submitted') {
            return bid.status === 'submitted' && !derivedExpired;
          }
          return bid.status === statusFilter;
        });

  const totalCount = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / JOB_BOARD_PAGE_SIZE));
  const clampedPage = Math.min(page, totalPages);
  const from = (clampedPage - 1) * JOB_BOARD_PAGE_SIZE;
  const pageItems = filtered.slice(from, from + JOB_BOARD_PAGE_SIZE);

  const eventIds = Array.from(new Set(pageItems.map((b) => b.eventId)));
  const acceptedBidIds = pageItems
    .filter((b) => b.status === 'accepted')
    .map((b) => b.id);
  const biddedEventById = new Map<
    string,
    CompanyBidTrackerItem['event']
  >();
  const milestonesByBidId = new Map<string, EscrowMilestoneItem[]>();

  if (eventIds.length > 0 || acceptedBidIds.length > 0) {
    const [biddedRes, milestonesRes] = await Promise.all([
      eventIds.length > 0
        ? supabase
            .from('company_bidded_events')
            .select(
              'id, category_id, title, event_date, division, district, venue_name, budget_min, budget_max, bidding_deadline, status'
            )
            .in('id', eventIds)
        : Promise.resolve({ data: [] }),
      acceptedBidIds.length > 0
        ? supabase
            .from('escrow_milestones')
            .select(
              'id, track, event_id, bid_id, booking_id, milestone_type, title, sequence_order, percentage, gross_amount, commission_rate_pct, commission_amount, net_payout_amount, due_date, status'
            )
            .eq('track', 'host_to_company')
            .in('bid_id', acceptedBidIds)
            .order('sequence_order', { ascending: true })
        : Promise.resolve({ data: [] }),
    ]);

    for (const evt of biddedRes.data ?? []) {
      biddedEventById.set(evt.id, {
        id: evt.id,
        title: evt.title,
        eventDate: evt.event_date,
        division: evt.division,
        district: evt.district,
        venueName: evt.venue_name,
        budgetMin: Number(evt.budget_min),
        budgetMax: Number(evt.budget_max),
        biddingDeadline: evt.bidding_deadline,
        status: evt.status,
        category: categoriesMap.byId.get(evt.category_id) ?? null,
      });
    }

    for (const m of milestonesRes.data ?? []) {
      if (!m.bid_id) continue;
      const list = milestonesByBidId.get(m.bid_id) ?? [];
      list.push({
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
      });
      milestonesByBidId.set(m.bid_id, list);
    }
  }

  return {
    items: pageItems.map((bid) => ({
      ...bid,
      milestones: milestonesByBidId.get(bid.id) ?? [],
      event: biddedEventById.get(bid.eventId) ?? null,
    })),
    totalCount,
    page: clampedPage,
    pageSize: JOB_BOARD_PAGE_SIZE,
    totalPages,
    statusFilter,
    counts,
  };
}

export async function getCompanyDashboardData(
  userId: string
): Promise<CompanyDashboardData> {
  const [context, quota] = await Promise.all([
    getCompanyBiddingContext(userId),
    getCompanyMonthlyQuotaSummary(userId),
  ]);

  if (!context) {
    return {
      context: null,
      quota,
      activeBidsCount: 0,
      awardedBidsCount: 0,
      openInvitationsCount: 0,
      totalBidsCount: 0,
      newestMatchingJobs: [],
    };
  }

  const supabase = await createServerSupabase();

  const [bidsRes, jobsRes, openInvitesRes] = await Promise.all([
    supabase
      .from('bids')
      .select('id, status, valid_until')
      .eq('company_id', context.companyId),
    context.verificationStatus === 'verified'
      ? searchCompanyOpenJobs(context.companyId, { sort: 'newest', page: '1' })
      : Promise.resolve(null),
    context.verificationStatus === 'verified'
      ? supabase
          .from('company_open_events')
          .select('id', { count: 'exact', head: true })
          .eq('is_invited', true)
          .in('invitation_status', ['pending', 'viewed'])
      : Promise.resolve({ count: 0 }),
  ]);

  const bidRows = bidsRes.data ?? [];
  let activeBidsCount = 0;
  let awardedBidsCount = 0;
  for (const row of bidRows) {
    if (row.status === 'accepted') {
      awardedBidsCount += 1;
    }
    if (
      isActiveBidStatus(row.status) &&
      !isBidDerivedExpired(row.status, row.valid_until)
    ) {
      activeBidsCount += 1;
    }
  }

  return {
    context,
    quota,
    activeBidsCount,
    awardedBidsCount,
    openInvitationsCount: openInvitesRes.count ?? 0,
    totalBidsCount: bidRows.length,
    newestMatchingJobs: (jobsRes?.items ?? []).slice(0, 5),
  };
}

/**
 * Fetches all bids for a host-owned event for `/host/events/[id]/bids`.
 * Explicitly uses `BID_SELECT_COLUMNS` (omitting `host_notes` from direct
 * table SELECT) and loads private `host_notes` strictly via `get_event_bid_notes`.
 */
export async function getHostEventBidsForComparison(
  userId: string,
  eventId: string
): Promise<HostEventBidsComparisonData | null> {
  if (!UUID_REGEX.test(eventId)) {
    return null;
  }

  const supabase = await createServerSupabase();
  const [eventRes, profileRes, categoriesMap] = await Promise.all([
    supabase
      .from('events')
      .select(
        'id, host_id, category_id, title, status, event_date, event_end_date, bidding_deadline, budget_min, budget_max, division, district, winning_bid_id, agreed_total_amount'
      )
      .eq('id', eventId)
      .eq('host_id', userId)
      .is('deleted_at', null)
      .maybeSingle(),
    supabase.from('profiles').select('phone').eq('id', userId).maybeSingle(),
    getActiveEventCategoriesMap(),
  ]);

  if (!eventRes.data) {
    return null;
  }

  const [bidsRes, notesRes, milestonesRes] = await Promise.all([
    supabase
      .from('bids')
      .select(BID_SELECT_COLUMNS)
      .eq('event_id', eventId)
      .order('created_at', { ascending: true }),
    supabase.rpc('get_event_bid_notes', { p_event_id: eventId }),
    supabase
      .from('escrow_milestones')
      .select(
        'id, track, event_id, bid_id, booking_id, milestone_type, title, sequence_order, percentage, gross_amount, commission_rate_pct, commission_amount, net_payout_amount, due_date, status'
      )
      .eq('event_id', eventId)
      .eq('track', 'host_to_company')
      .order('sequence_order', { ascending: true }),
  ]);

  const rawBids = (bidsRes.data ?? []).map(mapBidRow);
  const companyIds = Array.from(new Set(rawBids.map((b) => b.companyId)));

  const companyById = new Map<string, HostComparisonCompanyInfo>();
  if (companyIds.length > 0) {
    const { data: companies } = await supabase
      .from('public_companies')
      .select(
        'id, company_name, slug, logo_url, division, district, avg_rating, review_count, completed_events_count, is_featured'
      )
      .in('id', companyIds);

    for (const c of companies ?? []) {
      companyById.set(c.id, {
        id: c.id,
        companyName: c.company_name,
        slug: c.slug,
        logoUrl: c.logo_url,
        division: c.division,
        district: c.district,
        avgRating: Number(c.avg_rating ?? 0),
        reviewCount: c.review_count ?? 0,
        completedEventsCount: c.completed_events_count ?? 0,
        isFeatured: c.is_featured,
        isVerified: true,
      });
    }
  }

  const notesByBidId = new Map<string, string>();
  for (const row of notesRes.data ?? []) {
    if (row.host_notes) {
      notesByBidId.set(row.bid_id, row.host_notes);
    }
  }

  const activeBids: HostBidComparisonItem[] = [];
  const otherBids: HostBidComparisonItem[] = [];

  for (const bid of rawBids) {
    const comp = companyById.get(bid.companyId) ?? {
      id: bid.companyId,
      companyName: 'Company',
      slug: '',
      logoUrl: null,
      division: null,
      district: null,
      avgRating: 0,
      reviewCount: 0,
      completedEventsCount: 0,
      isFeatured: false,
      isVerified: false,
    };
    const item: HostBidComparisonItem = {
      ...bid,
      hostNotes: notesByBidId.get(bid.id) ?? '',
      company: comp,
    };

    const derivedExpired = isBidDerivedExpired(bid.status, bid.validUntil);
    if (
      (bid.status === 'submitted' || bid.status === 'shortlisted') &&
      !derivedExpired
    ) {
      activeBids.push(item);
    } else {
      otherBids.push(item);
    }
  }

  const todayDhaka = getTodayInDhaka();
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
    })
  );

  return {
    event: {
      id: eventRes.data.id,
      title: eventRes.data.title,
      status: eventRes.data.status,
      eventDate: eventRes.data.event_date,
      eventEndDate: eventRes.data.event_end_date,
      biddingDeadline: eventRes.data.bidding_deadline,
      awardByIso: getAwardWindowDeadlineIso(eventRes.data.bidding_deadline),
      isWithinAwardWindow: isWithinAwardWindow(eventRes.data.bidding_deadline),
      isEventDateFuture: eventRes.data.event_date > todayDhaka,
      budgetMin: Number(eventRes.data.budget_min),
      budgetMax: Number(eventRes.data.budget_max),
      division: eventRes.data.division,
      district: eventRes.data.district,
      winningBidId: eventRes.data.winning_bid_id,
      agreedTotalAmount:
        eventRes.data.agreed_total_amount !== null
          ? Number(eventRes.data.agreed_total_amount)
          : null,
      category: categoriesMap.byId.get(eventRes.data.category_id) ?? null,
    },
    hostHasPhone: Boolean(profileRes.data?.phone?.trim()),
    activeBids,
    otherBids,
    totalBidsCount: rawBids.length,
    milestones,
  };
}
