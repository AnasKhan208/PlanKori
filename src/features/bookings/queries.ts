import 'server-only';
import {
  getCompanyBiddingContext,
  type CompanyBiddingContext,
} from '@/features/bidding/queries';
import type { EscrowMilestoneItem } from '@/features/events/queries';
import {
  parseQuotationLineItems,
  type QuotationLineItem,
} from '@/features/rfq/schemas';
import {
  getActiveVendorCategories,
  getVendorWorkspaceContext,
  type VendorCategoryItem,
  type VendorWorkspaceContext,
} from '@/features/vendors/queries';
import {
  BOOKINGS_PAGE_SIZE,
  isBookingStatusTab,
  parseCompanyBookingsSearchParams,
  parseVendorBookingsSearchParams,
  type BookingFilterTab,
  type ParsedCompanyBookingsSearchParams,
  type ParsedVendorBookingsSearchParams,
} from '@/features/bookings/schemas';
import {
  calculateTaskProgress,
  evaluateEventCompletionReadiness,
  type EventCompletionReadiness,
  type TaskProgressSummary,
} from '@/lib/constants/state-transitions';
import type {
  BookingStatus,
  Database,
  EventStatus,
  TaskStatus,
} from '@/lib/supabase/database.types';
import { createServerSupabase } from '@/lib/supabase/server';
import {
  addDaysToDhakaDate,
  canVendorStartDeliveryInDhaka,
  getTodayInDhaka,
  hasEventDatePassedInDhaka,
} from '@/lib/utils/date';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const BOOKING_COLUMNS =
  'id, booking_reference, event_id, company_id, vendor_id, rfq_id, quotation_id, vendor_service_id, service_date, service_end_date, agreed_amount, commission_rate_pct, delivery_address, special_instructions, delivery_note, status, confirmed_at, delivered_at, completed_at, cancellation_reason, cancelled_by, cancelled_at, created_at, updated_at' as const;

const MILESTONE_COLUMNS =
  'id, track, event_id, bid_id, booking_id, payer_id, payee_id, milestone_type, title, sequence_order, percentage, gross_amount, commission_rate_pct, commission_amount, net_payout_amount, due_date, status, funded_at, funded_payment_id, release_requested_at, release_requested_by, release_note, auto_approve_after, approved_at, approved_by, auto_approved, released_at, payout_payment_id, refunded_amount, retained_amount, retained_commission_amount, retained_net_payout_amount, cancelled_at' as const;

const EVENT_TASK_COLUMNS =
  'id, event_id, company_id, booking_id, assigned_to_profile_id, title, description, due_at, status, is_visible_to_host, display_order, completed_at, completed_by, created_at, updated_at' as const;

export interface BookingMilestoneItem extends EscrowMilestoneItem {
  payerId: string;
  payeeId: string;
}

export interface EventTaskItem {
  id: string;
  eventId: string;
  companyId: string;
  bookingId: string | null;
  bookingReference: string | null;
  bookingVendorName: string | null;
  assignedToProfileId: string | null;
  assignedToLabel: string | null;
  title: string;
  description: string | null;
  dueAt: string | null;
  status: TaskStatus;
  isVisibleToHost: boolean;
  displayOrder: number;
  completedAt: string | null;
  completedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HostVisibleTaskItem {
  id: string;
  eventId: string;
  title: string;
  description: string | null;
  dueAt: string | null;
  status: TaskStatus;
  displayOrder: number;
  completedAt: string | null;
}

export interface HostCategoryBookingBadge {
  eventId: string;
  vendorCategoryId: string;
  categoryNameEn: string;
  categoryNameBn: string;
  status: BookingStatus;
  serviceDate: string;
}

export interface HostEventProgressData {
  tasks: HostVisibleTaskItem[];
  progress: TaskProgressSummary;
  categoryBookings: HostCategoryBookingBadge[];
}

export interface BookingListItem {
  id: string;
  bookingReference: string;
  eventId: string;
  eventTitle: string | null;
  eventStatus: EventStatus | null;
  rfqId: string;
  rfqTitle: string;
  quotationId: string;
  companyId: string;
  vendorId: string;
  categoryId: string | null;
  categoryNameEn: string;
  categoryNameBn: string;
  serviceDate: string;
  serviceEndDate: string | null;
  agreedAmount: number;
  commissionRatePct: number;
  deliveryAddress: string;
  specialInstructions: string | null;
  deliveryNote: string | null;
  status: BookingStatus;
  confirmedAt: string | null;
  deliveredAt: string | null;
  completedAt: string | null;
  cancellationReason: string | null;
  cancelledBy: string | null;
  cancelledAt: string | null;
  createdAt: string;
  hasDisputedMilestone: boolean;
  milestones: BookingMilestoneItem[];
  vendor: {
    id: string;
    businessName: string;
    slug: string;
    ownerProfileId: string | null;
  } | null;
  company: {
    id: string;
    companyName: string;
    slug: string;
  } | null;
}

export interface BookingDetailData {
  booking: BookingListItem;
  lineItems: QuotationLineItem[];
  inclusions: string | null;
  exclusions: string | null;
  termsAndConditions: string | null;
  guestOrUnitCount: number;
  tasks: EventTaskItem[];
  canStartDeliveryWindow: boolean;
}

export interface CompanyBookingsListResult {
  context: CompanyBiddingContext | null;
  items: BookingListItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  filters: ParsedCompanyBookingsSearchParams;
  counts: Record<BookingFilterTab, number>;
  eventOptions: Array<{ id: string; title: string }>;
  vendorOptions: Array<{ id: string; businessName: string }>;
}

export interface VendorBookingsListResult {
  context: VendorWorkspaceContext | null;
  items: BookingListItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  filters: ParsedVendorBookingsSearchParams;
  counts: Record<BookingFilterTab, number>;
}

export interface TaskAssigneeOption {
  profileId: string;
  label: string;
  role: 'company' | 'vendor';
  bookingId: string | null;
}

export interface CompanyEventExecutionData {
  tasks: EventTaskItem[];
  bookings: BookingListItem[];
  allProgress: TaskProgressSummary;
  hostVisibleProgress: TaskProgressSummary;
  readiness: EventCompletionReadiness;
  assignees: TaskAssigneeOption[];
}

export interface VendorDashboardBookingsStats {
  upcomingConfirmedCount: number;
  upcomingBookings: BookingListItem[];
  readyToDeliverBookings: BookingListItem[];
}

export interface CompanyDashboardEventProgressItem {
  id: string;
  title: string;
  eventDate: string;
  status: EventStatus;
  progress: TaskProgressSummary;
}

function createEmptyBookingTabCounts(): Record<BookingFilterTab, number> {
  return {
    all: 0,
    pending_advance: 0,
    confirmed: 0,
    in_delivery: 0,
    delivered: 0,
    completed: 0,
    cancelled: 0,
  };
}

function mapMilestoneRow(
  row: Pick<
    Database['public']['Tables']['escrow_milestones']['Row'],
    | 'id'
    | 'track'
    | 'event_id'
    | 'bid_id'
    | 'booking_id'
    | 'payer_id'
    | 'payee_id'
    | 'milestone_type'
    | 'title'
    | 'sequence_order'
    | 'percentage'
    | 'gross_amount'
    | 'commission_rate_pct'
    | 'commission_amount'
    | 'net_payout_amount'
    | 'due_date'
    | 'status'
    | 'funded_at'
    | 'funded_payment_id'
    | 'release_requested_at'
    | 'release_requested_by'
    | 'release_note'
    | 'auto_approve_after'
    | 'approved_at'
    | 'approved_by'
    | 'auto_approved'
    | 'released_at'
    | 'payout_payment_id'
    | 'refunded_amount'
    | 'retained_amount'
    | 'retained_commission_amount'
    | 'retained_net_payout_amount'
    | 'cancelled_at'
  >
): BookingMilestoneItem {
  return {
    id: row.id,
    track: row.track,
    eventId: row.event_id,
    bidId: row.bid_id,
    bookingId: row.booking_id,
    payerId: row.payer_id,
    payeeId: row.payee_id,
    milestoneType: row.milestone_type,
    title: row.title,
    sequenceOrder: row.sequence_order,
    percentage: Number(row.percentage),
    grossAmount: Number(row.gross_amount),
    commissionRatePct: Number(row.commission_rate_pct),
    commissionAmount: Number(row.commission_amount),
    netPayoutAmount: Number(row.net_payout_amount),
    dueDate: row.due_date,
    status: row.status,
    fundedAt: row.funded_at,
    fundedPaymentId: row.funded_payment_id,
    releaseRequestedAt: row.release_requested_at,
    releaseRequestedBy: row.release_requested_by,
    releaseNote: row.release_note,
    autoApproveAfter: row.auto_approve_after,
    approvedAt: row.approved_at,
    approvedBy: row.approved_by,
    autoApproved: row.auto_approved,
    releasedAt: row.released_at,
    payoutPaymentId: row.payout_payment_id,
    refundedAmount: Number(row.refunded_amount ?? 0),
    retainedAmount: Number(row.retained_amount ?? 0),
    retainedCommissionAmount: Number(row.retained_commission_amount ?? 0),
    retainedNetPayoutAmount: Number(row.retained_net_payout_amount ?? 0),
    cancelledAt: row.cancelled_at,
  };
}

async function hydrateBookingRows(
  rows: Array<Database['public']['Tables']['bookings']['Row']>,
  perspective: 'company' | 'vendor'
): Promise<BookingListItem[]> {
  if (rows.length === 0) {
    return [];
  }

  const supabase = await createServerSupabase();
  const bookingIds = rows.map((r) => r.id);
  const rfqIds = Array.from(new Set(rows.map((r) => r.rfq_id)));
  const vendorIds = Array.from(new Set(rows.map((r) => r.vendor_id)));
  const companyIds = Array.from(new Set(rows.map((r) => r.company_id)));
  const eventIds = Array.from(new Set(rows.map((r) => r.event_id)));

  const [
    milestonesRes,
    rfqsRes,
    categories,
    vendorsRes,
    companiesRes,
    eventsRes,
  ] = await Promise.all([
    supabase
      .from('escrow_milestones')
      .select(MILESTONE_COLUMNS)
      .in('booking_id', bookingIds)
      .eq('track', 'company_to_vendor')
      .order('sequence_order', { ascending: true }),
    supabase
      .from('rfqs')
      .select('id, title, category_id')
      .in('id', rfqIds),
    getActiveVendorCategories(),
    perspective === 'company'
      ? supabase
          .from('public_vendors')
          .select('id, business_name, slug')
          .in('id', vendorIds)
      : Promise.resolve({ data: null }),
    perspective === 'vendor'
      ? supabase
          .from('public_companies')
          .select('id, company_name, slug')
          .in('id', companyIds)
      : Promise.resolve({ data: null }),
    perspective === 'company'
      ? supabase
          .from('company_awarded_events')
          .select('id, title, status')
          .in('id', eventIds)
      : Promise.resolve({ data: null }),
  ]);

  const milestonesByBooking = new Map<string, BookingMilestoneItem[]>();
  for (const row of milestonesRes.data ?? []) {
    if (!row.booking_id) continue;
    const mapped = mapMilestoneRow(row);
    const list = milestonesByBooking.get(row.booking_id);
    if (list) {
      list.push(mapped);
    } else {
      milestonesByBooking.set(row.booking_id, [mapped]);
    }
  }

  const rfqById = new Map(
    (rfqsRes.data ?? []).map((r) => [
      r.id,
      { title: r.title, categoryId: r.category_id },
    ])
  );
  const categoryById = new Map<string, VendorCategoryItem>(
    categories.map((c) => [c.id, c])
  );
  const vendorById = new Map(
    (vendorsRes.data ?? []).map((v) => [
      v.id,
      { id: v.id, businessName: v.business_name, slug: v.slug },
    ])
  );
  const companyById = new Map(
    (companiesRes.data ?? []).map((c) => [
      c.id,
      { id: c.id, companyName: c.company_name, slug: c.slug },
    ])
  );
  const eventById = new Map(
    (eventsRes.data ?? []).map((e) => [
      e.id,
      { title: e.title, status: e.status },
    ])
  );

  return rows.map((row) => {
    const milestones = milestonesByBooking.get(row.id) ?? [];
    const rfqMeta = rfqById.get(row.rfq_id);
    const cat = rfqMeta ? categoryById.get(rfqMeta.categoryId) : undefined;
    const vendorBase = vendorById.get(row.vendor_id) ?? null;
    const ownerProfileId = milestones[0]?.payeeId ?? null;
    const eventMeta = eventById.get(row.event_id);

    return {
      id: row.id,
      bookingReference: row.booking_reference,
      eventId: row.event_id,
      eventTitle: eventMeta?.title ?? null,
      eventStatus: eventMeta?.status ?? null,
      rfqId: row.rfq_id,
      rfqTitle: rfqMeta?.title ?? row.booking_reference,
      quotationId: row.quotation_id,
      companyId: row.company_id,
      vendorId: row.vendor_id,
      categoryId: rfqMeta?.categoryId ?? null,
      categoryNameEn: cat?.name_en ?? 'Vendor Service',
      categoryNameBn: cat?.name_bn ?? 'ভেন্ডর সার্ভিস',
      serviceDate: row.service_date,
      serviceEndDate: row.service_end_date,
      agreedAmount: Number(row.agreed_amount),
      commissionRatePct: Number(row.commission_rate_pct),
      deliveryAddress: row.delivery_address,
      specialInstructions: row.special_instructions,
      deliveryNote: row.delivery_note,
      status: row.status,
      confirmedAt: row.confirmed_at,
      deliveredAt: row.delivered_at,
      completedAt: row.completed_at,
      cancellationReason: row.cancellation_reason,
      cancelledBy: row.cancelled_by,
      cancelledAt: row.cancelled_at,
      createdAt: row.created_at,
      hasDisputedMilestone: milestones.some((m) => m.status === 'disputed'),
      milestones,
      vendor: vendorBase
        ? {
            ...vendorBase,
            ownerProfileId,
          }
        : null,
      company: companyById.get(row.company_id) ?? null,
    };
  });
}

function mapEventTaskRows(
  rows: Array<Database['public']['Tables']['event_tasks']['Row']>,
  bookingMap: ReadonlyMap<
    string,
    { bookingReference: string; vendorName: string | null }
  >,
  assigneeMap: ReadonlyMap<string, string>
): EventTaskItem[] {
  return rows.map((row) => {
    const bk = row.booking_id ? bookingMap.get(row.booking_id) : undefined;
    return {
      id: row.id,
      eventId: row.event_id,
      companyId: row.company_id,
      bookingId: row.booking_id,
      bookingReference: bk?.bookingReference ?? null,
      bookingVendorName: bk?.vendorName ?? null,
      assignedToProfileId: row.assigned_to_profile_id,
      assignedToLabel: row.assigned_to_profile_id
        ? (assigneeMap.get(row.assigned_to_profile_id) ?? null)
        : null,
      title: row.title,
      description: row.description,
      dueAt: row.due_at,
      status: row.status,
      isVisibleToHost: row.is_visible_to_host,
      displayOrder: row.display_order,
      completedAt: row.completed_at,
      completedBy: row.completed_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });
}

export async function getCompanyBookingsList(
  userId: string,
  rawParams: {
    status?: string;
    eventId?: string;
    vendorId?: string;
    date?: string;
    q?: string;
    page?: string;
  }
): Promise<CompanyBookingsListResult> {
  const filters = parseCompanyBookingsSearchParams(rawParams);
  const context = await getCompanyBiddingContext(userId);
  const emptyCounts = createEmptyBookingTabCounts();

  if (!context) {
    return {
      context: null,
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: BOOKINGS_PAGE_SIZE,
      totalPages: 1,
      filters,
      counts: emptyCounts,
      eventOptions: [],
      vendorOptions: [],
    };
  }

  const supabase = await createServerSupabase();
  const { data: bookingRows } = await supabase
    .from('bookings')
    .select(BOOKING_COLUMNS)
    .eq('company_id', context.companyId)
    .order('service_date', { ascending: true })
    .order('created_at', { ascending: false });

  const allHydrated = await hydrateBookingRows(bookingRows ?? [], 'company');

  const counts = createEmptyBookingTabCounts();
  const eventMap = new Map<string, string>();
  const vendorMap = new Map<string, string>();

  for (const item of allHydrated) {
    counts.all += 1;
    if (item.status !== 'disputed') {
      counts[item.status] += 1;
    }
    if (item.eventTitle) {
      eventMap.set(item.eventId, item.eventTitle);
    }
    if (item.vendor) {
      vendorMap.set(item.vendor.id, item.vendor.businessName);
    }
  }

  const qLower = filters.q.toLowerCase();
  const filtered = allHydrated.filter((item) => {
    if (isBookingStatusTab(filters.status) && item.status !== filters.status) {
      return false;
    }
    if (filters.eventId && item.eventId !== filters.eventId) {
      return false;
    }
    if (filters.vendorId && item.vendorId !== filters.vendorId) {
      return false;
    }
    if (filters.date) {
      const end = item.serviceEndDate ?? item.serviceDate;
      if (filters.date < item.serviceDate || filters.date > end) {
        return false;
      }
    }
    if (qLower) {
      const refMatch = item.bookingReference.toLowerCase().includes(qLower);
      const rfqMatch = item.rfqTitle.toLowerCase().includes(qLower);
      const vendorMatch =
        item.vendor?.businessName.toLowerCase().includes(qLower) ?? false;
      const eventMatch =
        item.eventTitle?.toLowerCase().includes(qLower) ?? false;
      if (!refMatch && !rfqMatch && !vendorMatch && !eventMatch) {
        return false;
      }
    }
    return true;
  });

  const totalCount = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / BOOKINGS_PAGE_SIZE));
  const safePage = Math.min(filters.page, totalPages);
  const start = (safePage - 1) * BOOKINGS_PAGE_SIZE;
  const pagedItems = filtered.slice(start, start + BOOKINGS_PAGE_SIZE);

  return {
    context,
    items: pagedItems,
    totalCount,
    page: safePage,
    pageSize: BOOKINGS_PAGE_SIZE,
    totalPages,
    filters: { ...filters, page: safePage },
    counts,
    eventOptions: Array.from(eventMap.entries()).map(([id, title]) => ({
      id,
      title,
    })),
    vendorOptions: Array.from(vendorMap.entries()).map(
      ([id, businessName]) => ({
        id,
        businessName,
      })
    ),
  };
}

export async function getCompanyBookingDetail(
  userId: string,
  bookingId: string
): Promise<BookingDetailData | null> {
  if (!UUID_REGEX.test(bookingId)) {
    return null;
  }

  const context = await getCompanyBiddingContext(userId);
  if (!context) {
    return null;
  }

  const supabase = await createServerSupabase();
  const { data: bookingRow } = await supabase
    .from('bookings')
    .select(BOOKING_COLUMNS)
    .eq('id', bookingId)
    .eq('company_id', context.companyId)
    .maybeSingle();

  if (!bookingRow) {
    return null;
  }

  const [hydratedList, quoteRes, rfqRes, tasksRes] = await Promise.all([
    hydrateBookingRows([bookingRow], 'company'),
    supabase
      .from('quotations')
      .select('line_items, inclusions, exclusions, terms_and_conditions')
      .eq('id', bookingRow.quotation_id)
      .maybeSingle(),
    supabase
      .from('rfqs')
      .select('guest_or_unit_count')
      .eq('id', bookingRow.rfq_id)
      .maybeSingle(),
    supabase
      .from('event_tasks')
      .select(EVENT_TASK_COLUMNS)
      .eq('booking_id', bookingRow.id)
      .order('display_order', { ascending: true }),
  ]);

  const booking = hydratedList[0];
  if (!booking) {
    return null;
  }

  const bookingMap = new Map<
    string,
    { bookingReference: string; vendorName: string | null }
  >([
    [
      booking.id,
      {
        bookingReference: booking.bookingReference,
        vendorName: booking.vendor?.businessName ?? null,
      },
    ],
  ]);

  const assigneeMap = new Map<string, string>([[userId, 'Company Lead']]);
  if (booking.vendor?.ownerProfileId) {
    assigneeMap.set(booking.vendor.ownerProfileId, booking.vendor.businessName);
  }

  return {
    booking,
    lineItems: parseQuotationLineItems(quoteRes.data?.line_items ?? []),
    inclusions: quoteRes.data?.inclusions ?? null,
    exclusions: quoteRes.data?.exclusions ?? null,
    termsAndConditions: quoteRes.data?.terms_and_conditions ?? null,
    guestOrUnitCount: rfqRes.data?.guest_or_unit_count ?? 1,
    tasks: mapEventTaskRows(tasksRes.data ?? [], bookingMap, assigneeMap),
    canStartDeliveryWindow: canVendorStartDeliveryInDhaka(booking.serviceDate),
  };
}

export async function getVendorBookingsList(
  userId: string,
  rawParams: { status?: string; page?: string }
): Promise<VendorBookingsListResult> {
  const filters = parseVendorBookingsSearchParams(rawParams);
  const context = await getVendorWorkspaceContext(userId);
  const emptyCounts = createEmptyBookingTabCounts();

  if (!context) {
    return {
      context: null,
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: BOOKINGS_PAGE_SIZE,
      totalPages: 1,
      filters,
      counts: emptyCounts,
    };
  }

  const supabase = await createServerSupabase();
  const { data: bookingRows } = await supabase
    .from('bookings')
    .select(BOOKING_COLUMNS)
    .eq('vendor_id', context.vendorId)
    .order('service_date', { ascending: true })
    .order('created_at', { ascending: false });

  const allHydrated = await hydrateBookingRows(bookingRows ?? [], 'vendor');

  const counts = createEmptyBookingTabCounts();
  for (const item of allHydrated) {
    counts.all += 1;
    if (item.status !== 'disputed') {
      counts[item.status] += 1;
    }
  }

  const filtered = isBookingStatusTab(filters.status)
    ? allHydrated.filter((item) => item.status === filters.status)
    : allHydrated;

  const totalCount = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / BOOKINGS_PAGE_SIZE));
  const safePage = Math.min(filters.page, totalPages);
  const start = (safePage - 1) * BOOKINGS_PAGE_SIZE;
  const pagedItems = filtered.slice(start, start + BOOKINGS_PAGE_SIZE);

  return {
    context,
    items: pagedItems,
    totalCount,
    page: safePage,
    pageSize: BOOKINGS_PAGE_SIZE,
    totalPages,
    filters: { ...filters, page: safePage },
    counts,
  };
}

export async function getVendorBookingDetail(
  userId: string,
  bookingId: string
): Promise<BookingDetailData | null> {
  if (!UUID_REGEX.test(bookingId)) {
    return null;
  }

  const context = await getVendorWorkspaceContext(userId);
  if (!context) {
    return null;
  }

  const supabase = await createServerSupabase();
  const { data: bookingRow } = await supabase
    .from('bookings')
    .select(BOOKING_COLUMNS)
    .eq('id', bookingId)
    .eq('vendor_id', context.vendorId)
    .maybeSingle();

  if (!bookingRow) {
    return null;
  }

  const [hydratedList, quoteRes, rfqRes, tasksRes] = await Promise.all([
    hydrateBookingRows([bookingRow], 'vendor'),
    supabase
      .from('quotations')
      .select('line_items, inclusions, exclusions, terms_and_conditions')
      .eq('id', bookingRow.quotation_id)
      .maybeSingle(),
    supabase
      .from('rfqs')
      .select('guest_or_unit_count')
      .eq('id', bookingRow.rfq_id)
      .maybeSingle(),
    supabase
      .from('event_tasks')
      .select(EVENT_TASK_COLUMNS)
      .eq('booking_id', bookingRow.id)
      .neq('status', 'cancelled')
      .order('display_order', { ascending: true }),
  ]);

  const booking = hydratedList[0];
  if (!booking) {
    return null;
  }

  const bookingMap = new Map<
    string,
    { bookingReference: string; vendorName: string | null }
  >([
    [
      booking.id,
      {
        bookingReference: booking.bookingReference,
        vendorName: context.businessName,
      },
    ],
  ]);

  const assigneeMap = new Map<string, string>([
    [userId, context.businessName],
  ]);

  return {
    booking,
    lineItems: parseQuotationLineItems(quoteRes.data?.line_items ?? []),
    inclusions: quoteRes.data?.inclusions ?? null,
    exclusions: quoteRes.data?.exclusions ?? null,
    termsAndConditions: quoteRes.data?.terms_and_conditions ?? null,
    guestOrUnitCount: rfqRes.data?.guest_or_unit_count ?? 1,
    tasks: mapEventTaskRows(tasksRes.data ?? [], bookingMap, assigneeMap),
    canStartDeliveryWindow: canVendorStartDeliveryInDhaka(booking.serviceDate),
  };
}

export async function getCompanyEventExecutionData(params: {
  userId: string;
  companyId: string;
  eventId: string;
  eventStatus: EventStatus;
  eventDate: string;
  eventEndDate: string | null;
  readyForCompletionAt: string | null;
  finalMilestoneStatus?: Database['public']['Enums']['milestone_status'] | null;
}): Promise<CompanyEventExecutionData> {
  const supabase = await createServerSupabase();

  const [tasksRes, bookingsRes] = await Promise.all([
    supabase
      .from('event_tasks')
      .select(EVENT_TASK_COLUMNS)
      .eq('event_id', params.eventId)
      .eq('company_id', params.companyId)
      .order('display_order', { ascending: true })
      .order('created_at', { ascending: true }),
    supabase
      .from('bookings')
      .select(BOOKING_COLUMNS)
      .eq('event_id', params.eventId)
      .eq('company_id', params.companyId)
      .order('service_date', { ascending: true }),
  ]);

  const bookings = await hydrateBookingRows(bookingsRes.data ?? [], 'company');
  const bookingMap = new Map<
    string,
    { bookingReference: string; vendorName: string | null }
  >();
  const assignees: TaskAssigneeOption[] = [
    {
      profileId: params.userId,
      label: 'Company Lead (You)',
      role: 'company',
      bookingId: null,
    },
  ];
  const assigneeLabelMap = new Map<string, string>([
    [params.userId, 'Company Lead'],
  ]);

  for (const bk of bookings) {
    bookingMap.set(bk.id, {
      bookingReference: bk.bookingReference,
      vendorName: bk.vendor?.businessName ?? null,
    });
    if (bk.status !== 'cancelled' && bk.vendor?.ownerProfileId) {
      assigneeLabelMap.set(bk.vendor.ownerProfileId, bk.vendor.businessName);
      assignees.push({
        profileId: bk.vendor.ownerProfileId,
        label: `${bk.vendor.businessName} (${bk.bookingReference})`,
        role: 'vendor',
        bookingId: bk.id,
      });
    }
  }

  const tasks = mapEventTaskRows(
    tasksRes.data ?? [],
    bookingMap,
    assigneeLabelMap
  );

  const allProgress = calculateTaskProgress(tasks, { hostVisibleOnly: false });
  const hostVisibleProgress = calculateTaskProgress(tasks, {
    hostVisibleOnly: true,
  });

  const readiness = evaluateEventCompletionReadiness({
    eventStatus: params.eventStatus,
    hasEventDatePassed: hasEventDatePassedInDhaka(
      params.eventDate,
      params.eventEndDate
    ),
    bookingStatuses: bookings.map((b) => b.status),
    readyForCompletionAt: params.readyForCompletionAt,
    finalMilestoneStatus: params.finalMilestoneStatus ?? null,
  });

  return {
    tasks,
    bookings,
    allProgress,
    hostVisibleProgress,
    readiness,
    assignees,
  };
}

/**
 * Host-safe event progress query reading strictly from masked views
 * `public.host_event_tasks` and `public.host_event_booking_status` (D2).
 */
export async function getHostEventProgress(
  eventId: string
): Promise<HostEventProgressData> {
  if (!UUID_REGEX.test(eventId)) {
    return {
      tasks: [],
      progress: { totalCount: 0, doneCount: 0, percentage: 0 },
      categoryBookings: [],
    };
  }

  const supabase = await createServerSupabase();
  const [tasksRes, bookingsRes, categories] = await Promise.all([
    supabase
      .from('host_event_tasks')
      .select(
        'id, event_id, title, description, due_at, status, display_order, completed_at'
      )
      .eq('event_id', eventId)
      .order('display_order', { ascending: true }),
    supabase
      .from('host_event_booking_status')
      .select('event_id, vendor_category_id, status, service_date')
      .eq('event_id', eventId)
      .order('service_date', { ascending: true }),
    getActiveVendorCategories(),
  ]);

  const tasks: HostVisibleTaskItem[] = (tasksRes.data ?? []).map((row) => ({
    id: row.id,
    eventId: row.event_id,
    title: row.title,
    description: row.description,
    dueAt: row.due_at,
    status: row.status,
    displayOrder: row.display_order,
    completedAt: row.completed_at,
  }));

  const categoryById = new Map(categories.map((c) => [c.id, c]));
  const categoryBookings: HostCategoryBookingBadge[] = (
    bookingsRes.data ?? []
  ).map((row) => {
    const cat = categoryById.get(row.vendor_category_id);
    return {
      eventId: row.event_id,
      vendorCategoryId: row.vendor_category_id,
      categoryNameEn: cat?.name_en ?? 'Vendor',
      categoryNameBn: cat?.name_bn ?? 'ভেন্ডর',
      status: row.status,
      serviceDate: row.service_date,
    };
  });

  return {
    tasks,
    progress: calculateTaskProgress(tasks),
    categoryBookings,
  };
}

export async function getHostEventsProgressMap(
  eventIds: readonly string[]
): Promise<Map<string, TaskProgressSummary>> {
  const map = new Map<string, TaskProgressSummary>();
  if (eventIds.length === 0) {
    return map;
  }

  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from('host_event_tasks')
    .select('event_id, status')
    .in('event_id', [...eventIds]);

  const byEvent = new Map<string, Array<{ status: TaskStatus }>>();
  for (const row of data ?? []) {
    const list = byEvent.get(row.event_id);
    if (list) {
      list.push({ status: row.status });
    } else {
      byEvent.set(row.event_id, [{ status: row.status }]);
    }
  }

  for (const eventId of eventIds) {
    map.set(eventId, calculateTaskProgress(byEvent.get(eventId) ?? []));
  }
  return map;
}

export async function getVendorDashboardBookingsStats(
  userId: string
): Promise<VendorDashboardBookingsStats> {
  const context = await getVendorWorkspaceContext(userId);
  if (!context) {
    return {
      upcomingConfirmedCount: 0,
      upcomingBookings: [],
      readyToDeliverBookings: [],
    };
  }

  const supabase = await createServerSupabase();
  const todayDhaka = getTodayInDhaka();
  const plus30 = addDaysToDhakaDate(todayDhaka, 30);

  const { data: rows } = await supabase
    .from('bookings')
    .select(BOOKING_COLUMNS)
    .eq('vendor_id', context.vendorId)
    .in('status', ['confirmed', 'in_delivery'])
    .order('service_date', { ascending: true });

  const hydrated = await hydrateBookingRows(rows ?? [], 'vendor');

  const upcomingBookings = hydrated.filter(
    (b) =>
      b.status === 'confirmed' &&
      b.serviceDate >= todayDhaka &&
      b.serviceDate <= plus30
  );

  const readyToDeliverBookings = hydrated.filter(
    (b) =>
      b.status === 'in_delivery' ||
      (b.status === 'confirmed' && canVendorStartDeliveryInDhaka(b.serviceDate))
  );

  return {
    upcomingConfirmedCount: upcomingBookings.length,
    upcomingBookings: upcomingBookings.slice(0, 5),
    readyToDeliverBookings: readyToDeliverBookings.slice(0, 5),
  };
}

export async function getCompanyDashboardActiveEventsProgress(
  userId: string
): Promise<CompanyDashboardEventProgressItem[]> {
  const context = await getCompanyBiddingContext(userId);
  if (!context || context.verificationStatus !== 'verified') {
    return [];
  }

  const supabase = await createServerSupabase();
  const { data: eventsData } = await supabase
    .from('company_awarded_events')
    .select('id, title, event_date, status')
    .in('status', ['awarded', 'in_progress'])
    .order('event_date', { ascending: true })
    .limit(5);

  const events = eventsData ?? [];
  if (events.length === 0) {
    return [];
  }

  const eventIds = events.map((e) => e.id);
  const { data: tasksData } = await supabase
    .from('event_tasks')
    .select('event_id, status')
    .eq('company_id', context.companyId)
    .in('event_id', eventIds);

  const tasksByEvent = new Map<string, Array<{ status: TaskStatus }>>();
  for (const row of tasksData ?? []) {
    const list = tasksByEvent.get(row.event_id);
    if (list) {
      list.push({ status: row.status });
    } else {
      tasksByEvent.set(row.event_id, [{ status: row.status }]);
    }
  }

  return events.map((evt) => ({
    id: evt.id,
    title: evt.title,
    eventDate: evt.event_date,
    status: evt.status,
    progress: calculateTaskProgress(tasksByEvent.get(evt.id) ?? []),
  }));
}
