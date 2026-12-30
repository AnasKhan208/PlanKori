import 'server-only';
import {
  getCompanyBiddingContext,
  getCompanyMonthlyQuotaSummary,
  type CompanyBiddingContext,
  type CompanyPlanSummary,
} from '@/features/bidding/queries';
import type {
  EscrowMilestoneItem,
  EventAttachmentWithSignedUrl,
} from '@/features/events/queries';
import {
  parseNegotiationHistory,
  parseQuotationLineItems,
  RFQ_PAGE_SIZE,
  type CompanyRfqTab,
  type NegotiationHistoryEntry,
  type QuotationLineItem,
  type VendorRfqTab,
} from '@/features/rfq/schemas';
import { getActiveSubscriptionWithUsage } from '@/features/subscriptions/queries';
import {
  getActiveVendorCategories,
  getVendorWorkspaceContext,
  type PublicVendorAvailabilityItem,
  type VendorCategoryItem,
  type VendorPlanSummary,
  type VendorServiceItem,
  type VendorWorkspaceContext,
} from '@/features/vendors/queries';
import {
  isQuotationDerivedExpired,
  isRfqDerivedExpired,
} from '@/lib/constants/state-transitions';
import type {
  BookingStatus,
  Database,
  EventStatus,
  QuotationStatus,
  RfqStatus,
} from '@/lib/supabase/database.types';
import { createServerSupabase } from '@/lib/supabase/server';
import {
  calculateSourcingCostSummary,
  type SourcingCostSummary,
} from '@/lib/utils/currency';
import {
  AVAILABILITY_MAX_WINDOW_DAYS,
  getCurrentMonthStartInDhaka,
  getDhakaDateWindow,
} from '@/lib/utils/date';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const RFQ_SELECT_COLUMNS =
  'id, event_id, company_id, vendor_id, vendor_service_id, category_id, title, requirements_description, service_date, guest_or_unit_count, target_budget, delivery_location, response_deadline, status, decline_reason, created_at, updated_at' as const;

const QUOTATION_SELECT_COLUMNS =
  'id, rfq_id, vendor_id, quoted_amount, line_items, inclusions, exclusions, terms_and_conditions, revision_number, negotiation_history, valid_until, status, accepted_at, created_at, updated_at' as const;

const BOOKING_SELECT_COLUMNS =
  'id, booking_reference, event_id, company_id, vendor_id, rfq_id, quotation_id, vendor_service_id, service_date, service_end_date, agreed_amount, commission_rate_pct, delivery_address, status, created_at, updated_at' as const;

const MILESTONE_SELECT_COLUMNS =
  'id, track, event_id, bid_id, booking_id, milestone_type, title, sequence_order, percentage, gross_amount, commission_rate_pct, commission_amount, net_payout_amount, due_date, status, funded_at, funded_payment_id, release_requested_at, release_requested_by, release_note, auto_approve_after, approved_at, approved_by, auto_approved, released_at, payout_payment_id, refunded_amount, retained_amount, retained_commission_amount, retained_net_payout_amount, cancelled_at' as const;

export interface CompanyRfqQuotaSummary {
  periodMonth: string;
  rfqsSentCount: number;
  canTransact: boolean;
  isPaid: boolean;
  isInGrace: boolean;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  activePlan: CompanyPlanSummary;
  allCompanyPlans: CompanyPlanSummary[];
}

export interface VendorQuotationQuotaSummary {
  periodMonth: string;
  quotationsSubmittedCount: number;
  canTransact: boolean;
  isPaid: boolean;
  isInGrace: boolean;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  activePlan: VendorPlanSummary;
  allVendorPlans: VendorPlanSummary[];
}

export interface RfqVendorSummary {
  id: string;
  businessName: string;
  slug: string;
  logoUrl: string | null;
  division: string | null;
  district: string | null;
  avgRating: number;
  reviewCount: number;
  completedBookingsCount: number;
  isFeatured: boolean;
}

export interface RfqCompanySummary {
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
}

export interface QuotationSummaryItem {
  id: string;
  rfqId: string;
  vendorId: string;
  quotedAmount: number;
  lineItems: QuotationLineItem[];
  inclusions: string | null;
  exclusions: string | null;
  termsAndConditions: string | null;
  revisionNumber: number;
  negotiationHistory: NegotiationHistoryEntry[];
  validUntil: string;
  status: QuotationStatus;
  acceptedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BookingSummaryItem {
  id: string;
  bookingReference: string;
  eventId: string;
  companyId: string;
  vendorId: string;
  rfqId: string;
  quotationId: string;
  vendorServiceId: string | null;
  serviceDate: string;
  serviceEndDate: string | null;
  agreedAmount: number;
  commissionRatePct: number;
  deliveryAddress: string;
  status: BookingStatus;
  createdAt: string;
  milestones: EscrowMilestoneItem[];
}

export interface RfqListItem {
  id: string;
  eventId: string;
  eventTitle: string;
  companyId: string;
  vendorId: string;
  vendorServiceId: string | null;
  categoryId: string;
  categoryNameEn: string;
  categoryNameBn: string;
  categorySlug: string;
  title: string;
  requirementsDescription: string;
  serviceDate: string;
  guestOrUnitCount: number;
  targetBudget: number | null;
  deliveryLocation: string;
  responseDeadline: string;
  status: RfqStatus;
  declineReason: string | null;
  createdAt: string;
  updatedAt: string;
  vendor: RfqVendorSummary | null;
  company: RfqCompanySummary | null;
  quotation: QuotationSummaryItem | null;
  booking: BookingSummaryItem | null;
}

export interface CompanyAwardedEventListItem {
  id: string;
  title: string;
  categoryNameEn: string;
  categoryNameBn: string;
  eventDate: string;
  eventEndDate: string | null;
  startTime: string | null;
  division: string;
  district: string;
  venueName: string | null;
  addressLine: string | null;
  guestCount: number;
  agreedTotalAmount: number | null;
  status: EventStatus;
  rfqCount: number;
  bookingCount: number;
}

export interface CompanyAwardedEventDetail {
  event: CompanyAwardedEventListItem & {
    description: string;
    createdAt: string;
    readyForCompletionAt: string | null;
    completedAt: string | null;
    cancelledAt: string | null;
    cancelledBy: string | null;
    cancellationReason: string | null;
  };
  attachments: EventAttachmentWithSignedUrl[];
  track1Milestones: EscrowMilestoneItem[];
  rfqsByCategory: Array<{
    category: VendorCategoryItem;
    rfqs: RfqListItem[];
  }>;
  bookings: Array<BookingSummaryItem & { vendor: RfqVendorSummary | null; categoryNameEn: string; categoryNameBn: string }>;
  costSummary: SourcingCostSummary;
  quota: CompanyRfqQuotaSummary;
  vendorCategories: VendorCategoryItem[];
}

export interface CompanyRfqsListResult {
  context: CompanyBiddingContext | null;
  items: RfqListItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  tab: CompanyRfqTab;
  q: string;
  counts: Record<CompanyRfqTab, number>;
  quota: CompanyRfqQuotaSummary;
}

export interface CompanyRfqDetailData {
  context: CompanyBiddingContext | null;
  rfq: RfqListItem;
  event: {
    id: string;
    title: string;
    eventDate: string;
    eventEndDate: string | null;
    division: string;
    district: string;
    venueName: string | null;
    status: EventStatus;
  } | null;
  commissionRatePct: number | null;
  quota: CompanyRfqQuotaSummary;
}

export interface VendorRfqsListResult {
  context: VendorWorkspaceContext | null;
  items: RfqListItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  tab: VendorRfqTab;
  counts: Record<VendorRfqTab, number>;
  quota: VendorQuotationQuotaSummary;
}

export interface VendorRfqDetailData {
  context: VendorWorkspaceContext | null;
  rfq: RfqListItem;
  quota: VendorQuotationQuotaSummary;
}

export interface PublicVendorRfqEligibilityData {
  companyId: string;
  vendorAcceptsRfqs: boolean;
  events: Array<{
    id: string;
    title: string;
    eventDate: string;
    eventEndDate: string | null;
    division: string;
    district: string;
    venueName: string | null;
    guestCount: number;
    status: EventStatus;
  }>;
  quota: CompanyRfqQuotaSummary;
  categories: VendorCategoryItem[];
  vendorServices: VendorServiceItem[];
  vendorAvailability: PublicVendorAvailabilityItem[];
}

function mapMilestoneRow(
  row: Pick<
    Database['public']['Tables']['escrow_milestones']['Row'],
    | 'id'
    | 'track'
    | 'event_id'
    | 'bid_id'
    | 'booking_id'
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
): EscrowMilestoneItem {
  return {
    id: row.id,
    track: row.track,
    eventId: row.event_id,
    bidId: row.bid_id,
    bookingId: row.booking_id,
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

function mapQuotationRow(
  row: Database['public']['Tables']['quotations']['Row']
): QuotationSummaryItem {
  return {
    id: row.id,
    rfqId: row.rfq_id,
    vendorId: row.vendor_id,
    quotedAmount: Number(row.quoted_amount),
    lineItems: parseQuotationLineItems(row.line_items),
    inclusions: row.inclusions,
    exclusions: row.exclusions,
    termsAndConditions: row.terms_and_conditions,
    revisionNumber: row.revision_number,
    negotiationHistory: parseNegotiationHistory(row.negotiation_history),
    validUntil: row.valid_until,
    status: row.status,
    acceptedAt: row.accepted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapBookingRow(
  row: Pick<
    Database['public']['Tables']['bookings']['Row'],
    | 'id'
    | 'booking_reference'
    | 'event_id'
    | 'company_id'
    | 'vendor_id'
    | 'rfq_id'
    | 'quotation_id'
    | 'vendor_service_id'
    | 'service_date'
    | 'service_end_date'
    | 'agreed_amount'
    | 'commission_rate_pct'
    | 'delivery_address'
    | 'status'
    | 'created_at'
  >,
  milestones: EscrowMilestoneItem[]
): BookingSummaryItem {
  return {
    id: row.id,
    bookingReference: row.booking_reference,
    eventId: row.event_id,
    companyId: row.company_id,
    vendorId: row.vendor_id,
    rfqId: row.rfq_id,
    quotationId: row.quotation_id,
    vendorServiceId: row.vendor_service_id,
    serviceDate: row.service_date,
    serviceEndDate: row.service_end_date,
    agreedAmount: Number(row.agreed_amount),
    commissionRatePct: Number(row.commission_rate_pct),
    deliveryAddress: row.delivery_address,
    status: row.status,
    createdAt: row.created_at,
    milestones,
  };
}

export async function getCompanyRfqQuotaSummary(
  userId: string
): Promise<CompanyRfqQuotaSummary> {
  const [bidQuota, summary] = await Promise.all([
    getCompanyMonthlyQuotaSummary(userId),
    getActiveSubscriptionWithUsage(),
  ]);

  return {
    periodMonth: summary?.usage.periodMonth ?? bidQuota.periodMonth,
    rfqsSentCount: summary?.usage.rfqsSentCount ?? 0,
    canTransact: bidQuota.canTransact,
    isPaid: bidQuota.isPaid,
    isInGrace: bidQuota.isInGrace,
    currentPeriodEnd: bidQuota.currentPeriodEnd,
    cancelAtPeriodEnd: bidQuota.cancelAtPeriodEnd,
    activePlan: bidQuota.activePlan,
    allCompanyPlans: bidQuota.allCompanyPlans,
  };
}

export async function getVendorQuotationQuotaSummary(
  userId: string,
  preloadedContext?: VendorWorkspaceContext | null
): Promise<VendorQuotationQuotaSummary> {
  const [context, summary] = await Promise.all([
    preloadedContext !== undefined
      ? Promise.resolve(preloadedContext)
      : getVendorWorkspaceContext(userId),
    getActiveSubscriptionWithUsage(),
  ]);

  const fallbackPlan: VendorPlanSummary = {
    id: 'vendor_free',
    code: 'vendor_free',
    tier: 'free',
    nameEn: 'Vendor Free',
    nameBn: 'ভেন্ডর ফ্রি',
    priceMonthlyBdt: 0,
    priceAnnualBdt: 0,
    maxActiveServices: 3,
    maxQuotationsPerMonth: 0,
    maxPortfolioImages: 4,
    commissionRatePct: 3,
    isFeaturedEligible: false,
    hasPriorityBadge: false,
  };

  return {
    periodMonth: summary?.usage.periodMonth ?? getCurrentMonthStartInDhaka(),
    quotationsSubmittedCount: summary?.usage.quotationsSubmittedCount ?? 0,
    canTransact: context?.canTransact ?? summary?.canTransact ?? false,
    isPaid: context?.isPaid ?? summary?.isPaid ?? false,
    isInGrace: context?.isInGrace ?? summary?.isInGrace ?? false,
    currentPeriodEnd:
      context?.currentPeriodEnd ?? summary?.currentPeriodEnd ?? null,
    cancelAtPeriodEnd:
      context?.cancelAtPeriodEnd ?? summary?.cancelAtPeriodEnd ?? false,
    activePlan: context?.activePlan ?? fallbackPlan,
    allVendorPlans: context?.allVendorPlans ?? [fallbackPlan],
  };
}

async function loadSignedAttachmentsForAwardedEvent(
  eventId: string
): Promise<EventAttachmentWithSignedUrl[]> {
  const supabase = await createServerSupabase();
  const { data: rows } = await supabase
    .from('event_attachments')
    .select(
      'id, event_id, file_path, file_name, mime_type, file_size_bytes, created_at'
    )
    .eq('event_id', eventId)
    .order('created_at', { ascending: true });

  if (!rows || rows.length === 0) {
    return [];
  }

  return Promise.all(
    rows.map(async (row) => {
      const { data: signed } = await supabase.storage
        .from('event-attachments')
        .createSignedUrl(row.file_path, 60);

      return {
        id: row.id,
        eventId: row.event_id,
        filePath: row.file_path,
        fileName: row.file_name,
        mimeType: row.mime_type,
        fileSizeBytes: row.file_size_bytes,
        createdAt: row.created_at,
        signedUrl: signed?.signedUrl ?? null,
      };
    })
  );
}

async function hydrateRfqRows(
  rawRfqs: Array<Database['public']['Tables']['rfqs']['Row']>,
  options: { includeCompany: boolean; includeVendor: boolean }
): Promise<RfqListItem[]> {
  if (rawRfqs.length === 0) {
    return [];
  }

  const supabase = await createServerSupabase();
  const rfqIds = rawRfqs.map((r) => r.id);
  const vendorIds = Array.from(new Set(rawRfqs.map((r) => r.vendor_id)));
  const companyIds = Array.from(new Set(rawRfqs.map((r) => r.company_id)));
  const eventIds = Array.from(new Set(rawRfqs.map((r) => r.event_id)));

  const [
    categories,
    quotationsRes,
    bookingsRes,
    vendorsRes,
    companiesRes,
    eventsRes,
  ] = await Promise.all([
    getActiveVendorCategories(),
    supabase
      .from('quotations')
      .select(QUOTATION_SELECT_COLUMNS)
      .in('rfq_id', rfqIds),
    supabase
      .from('bookings')
      .select(BOOKING_SELECT_COLUMNS)
      .in('rfq_id', rfqIds),
    options.includeVendor && vendorIds.length > 0
      ? supabase
          .from('public_vendors')
          .select(
            'id, business_name, slug, logo_url, division, district, avg_rating, review_count, completed_bookings_count, is_featured'
          )
          .in('id', vendorIds)
      : Promise.resolve({ data: [] }),
    options.includeCompany && companyIds.length > 0
      ? supabase
          .from('public_companies')
          .select(
            'id, company_name, slug, logo_url, division, district, avg_rating, review_count, completed_events_count, is_featured'
          )
          .in('id', companyIds)
      : Promise.resolve({ data: [] }),
    options.includeVendor && eventIds.length > 0
      ? supabase
          .from('company_awarded_events')
          .select('id, title')
          .in('id', eventIds)
      : Promise.resolve({ data: [] }),
  ]);

  const bookingRows = bookingsRes.data ?? [];
  const bookingIds = bookingRows.map((b) => b.id);
  const milestonesRes =
    bookingIds.length > 0
      ? await supabase
          .from('escrow_milestones')
          .select(MILESTONE_SELECT_COLUMNS)
          .eq('track', 'company_to_vendor')
          .in('booking_id', bookingIds)
          .order('sequence_order', { ascending: true })
      : { data: [] };

  const catMap = new Map(categories.map((c) => [c.id, c]));
  const quoteByRfqId = new Map(
    (quotationsRes.data ?? []).map((q) => [q.rfq_id, mapQuotationRow(q)])
  );

  const milestonesByBookingId = new Map<string, EscrowMilestoneItem[]>();
  for (const m of milestonesRes.data ?? []) {
    if (!m.booking_id) continue;
    const list = milestonesByBookingId.get(m.booking_id) ?? [];
    list.push(mapMilestoneRow(m));
    milestonesByBookingId.set(m.booking_id, list);
  }

  const bookingByRfqId = new Map(
    bookingRows.map((b) => [
      b.rfq_id,
      mapBookingRow(b, milestonesByBookingId.get(b.id) ?? []),
    ])
  );

  const vendorById = new Map<string, RfqVendorSummary>(
    (vendorsRes.data ?? []).map((v) => [
      v.id,
      {
        id: v.id,
        businessName: v.business_name,
        slug: v.slug,
        logoUrl: v.logo_url,
        division: v.division,
        district: v.district,
        avgRating: Number(v.avg_rating),
        reviewCount: v.review_count,
        completedBookingsCount: v.completed_bookings_count,
        isFeatured: v.is_featured,
      },
    ])
  );

  const companyById = new Map<string, RfqCompanySummary>(
    (companiesRes.data ?? []).map((c) => [
      c.id,
      {
        id: c.id,
        companyName: c.company_name,
        slug: c.slug,
        logoUrl: c.logo_url,
        division: c.division,
        district: c.district,
        avgRating: Number(c.avg_rating),
        reviewCount: c.review_count,
        completedEventsCount: c.completed_events_count,
        isFeatured: c.is_featured,
      },
    ])
  );

  const eventTitleById = new Map(
    (eventsRes.data ?? []).map((e) => [e.id, e.title])
  );

  return rawRfqs.map((r) => {
    const cat = catMap.get(r.category_id);
    return {
      id: r.id,
      eventId: r.event_id,
      eventTitle: eventTitleById.get(r.event_id) ?? r.title,
      companyId: r.company_id,
      vendorId: r.vendor_id,
      vendorServiceId: r.vendor_service_id,
      categoryId: r.category_id,
      categoryNameEn: cat?.name_en ?? 'Service',
      categoryNameBn: cat?.name_bn ?? 'সার্ভিস',
      categorySlug: cat?.slug ?? '',
      title: r.title,
      requirementsDescription: r.requirements_description,
      serviceDate: r.service_date,
      guestOrUnitCount: r.guest_or_unit_count,
      targetBudget: r.target_budget === null ? null : Number(r.target_budget),
      deliveryLocation: r.delivery_location,
      responseDeadline: r.response_deadline,
      status: r.status,
      declineReason: r.decline_reason,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      vendor: vendorById.get(r.vendor_id) ?? null,
      company: companyById.get(r.company_id) ?? null,
      quotation: quoteByRfqId.get(r.id) ?? null,
      booking: bookingByRfqId.get(r.id) ?? null,
    };
  });
}

export async function getCompanyAwardedEventsList(userId: string): Promise<{
  context: CompanyBiddingContext | null;
  items: CompanyAwardedEventListItem[];
}> {
  const context = await getCompanyBiddingContext(userId);
  if (!context || context.verificationStatus !== 'verified') {
    return { context, items: [] };
  }

  const supabase = await createServerSupabase();
  const [eventsRes, catsRes, rfqsRes, bookingsRes] = await Promise.all([
    supabase
      .from('company_awarded_events')
      .select(
        'id, title, category_id, event_date, event_end_date, start_time, division, district, venue_name, address_line, guest_count, agreed_total_amount, status'
      )
      .order('event_date', { ascending: true }),
    supabase
      .from('event_categories')
      .select('id, name_en, name_bn')
      .eq('is_active', true),
    supabase
      .from('rfqs')
      .select('id, event_id')
      .eq('company_id', context.companyId),
    supabase
      .from('bookings')
      .select('id, event_id')
      .eq('company_id', context.companyId),
  ]);

  const catById = new Map((catsRes.data ?? []).map((c) => [c.id, c]));
  const rfqCountByEvent = new Map<string, number>();
  for (const r of rfqsRes.data ?? []) {
    rfqCountByEvent.set(r.event_id, (rfqCountByEvent.get(r.event_id) ?? 0) + 1);
  }
  const bookingCountByEvent = new Map<string, number>();
  for (const b of bookingsRes.data ?? []) {
    bookingCountByEvent.set(
      b.event_id,
      (bookingCountByEvent.get(b.event_id) ?? 0) + 1
    );
  }

  const items: CompanyAwardedEventListItem[] = (eventsRes.data ?? []).map(
    (row) => {
      const cat = catById.get(row.category_id);
      return {
        id: row.id,
        title: row.title,
        categoryNameEn: cat?.name_en ?? 'Event',
        categoryNameBn: cat?.name_bn ?? 'ইভেন্ট',
        eventDate: row.event_date,
        eventEndDate: row.event_end_date,
        startTime: row.start_time,
        division: row.division,
        district: row.district,
        venueName: row.venue_name,
        addressLine: row.address_line,
        guestCount: row.guest_count,
        agreedTotalAmount:
          row.agreed_total_amount === null
            ? null
            : Number(row.agreed_total_amount),
        status: row.status,
        rfqCount: rfqCountByEvent.get(row.id) ?? 0,
        bookingCount: bookingCountByEvent.get(row.id) ?? 0,
      };
    }
  );

  return { context, items };
}

export async function getCompanyAwardedEventDetail(
  userId: string,
  eventId: string
): Promise<CompanyAwardedEventDetail | null> {
  if (!UUID_REGEX.test(eventId)) {
    return null;
  }

  const context = await getCompanyBiddingContext(userId);
  if (!context || context.verificationStatus !== 'verified') {
    return null;
  }

  const supabase = await createServerSupabase();
  const { data: eventRow } = await supabase
    .from('company_awarded_events')
    .select(
      'id, title, description, category_id, event_date, event_end_date, start_time, division, district, venue_name, address_line, guest_count, agreed_total_amount, status, created_at, ready_for_completion_at, completed_at, cancelled_at, cancelled_by, cancellation_reason'
    )
    .eq('id', eventId)
    .maybeSingle();

  if (!eventRow) {
    return null;
  }

  const [
    eventCatsRes,
    attachments,
    track1Res,
    rfqsRes,
    vendorCategories,
    quota,
  ] = await Promise.all([
    supabase
      .from('event_categories')
      .select('id, name_en, name_bn')
      .eq('id', eventRow.category_id)
      .maybeSingle(),
    loadSignedAttachmentsForAwardedEvent(eventId),
    supabase
      .from('escrow_milestones')
      .select(MILESTONE_SELECT_COLUMNS)
      .eq('track', 'host_to_company')
      .eq('event_id', eventId)
      .order('sequence_order', { ascending: true }),
    supabase
      .from('rfqs')
      .select(RFQ_SELECT_COLUMNS)
      .eq('company_id', context.companyId)
      .eq('event_id', eventId)
      .order('created_at', { ascending: false }),
    getActiveVendorCategories(),
    getCompanyRfqQuotaSummary(userId),
  ]);

  const hydratedRfqs = await hydrateRfqRows(rfqsRes.data ?? [], {
    includeCompany: false,
    includeVendor: true,
  });

  const rfqsWithTitle = hydratedRfqs.map((rfq) => ({
    ...rfq,
    eventTitle: eventRow.title,
  }));

  const vendorCatMap = new Map(vendorCategories.map((c) => [c.id, c]));
  const grouped = new Map<string, RfqListItem[]>();
  for (const rfq of rfqsWithTitle) {
    const arr = grouped.get(rfq.categoryId) ?? [];
    arr.push(rfq);
    grouped.set(rfq.categoryId, arr);
  }

  const rfqsByCategory: CompanyAwardedEventDetail['rfqsByCategory'] = [];
  for (const cat of vendorCategories) {
    const list = grouped.get(cat.id);
    if (list && list.length > 0) {
      rfqsByCategory.push({ category: cat, rfqs: list });
    }
  }

  const bookings: CompanyAwardedEventDetail['bookings'] = [];
  const acceptedAmounts: number[] = [];
  const pendingQuotedAmounts: number[] = [];

  for (const rfq of rfqsWithTitle) {
    if (rfq.booking) {
      const cat = vendorCatMap.get(rfq.categoryId);
      bookings.push({
        ...rfq.booking,
        vendor: rfq.vendor,
        categoryNameEn: cat?.name_en ?? rfq.categoryNameEn,
        categoryNameBn: cat?.name_bn ?? rfq.categoryNameBn,
      });
      acceptedAmounts.push(rfq.booking.agreedAmount);
    } else if (
      rfq.quotation &&
      (rfq.status === 'quoted' || rfq.status === 'negotiating') &&
      !isQuotationDerivedExpired(rfq.quotation.status, rfq.quotation.validUntil)
    ) {
      pendingQuotedAmounts.push(rfq.quotation.quotedAmount);
    }
  }

  const agreedTotal =
    eventRow.agreed_total_amount === null
      ? null
      : Number(eventRow.agreed_total_amount);

  return {
    event: {
      id: eventRow.id,
      title: eventRow.title,
      description: eventRow.description,
      categoryNameEn: eventCatsRes.data?.name_en ?? 'Event',
      categoryNameBn: eventCatsRes.data?.name_bn ?? 'ইভেন্ট',
      eventDate: eventRow.event_date,
      eventEndDate: eventRow.event_end_date,
      startTime: eventRow.start_time,
      division: eventRow.division,
      district: eventRow.district,
      venueName: eventRow.venue_name,
      addressLine: eventRow.address_line,
      guestCount: eventRow.guest_count,
      agreedTotalAmount: agreedTotal,
      status: eventRow.status,
      createdAt: eventRow.created_at,
      readyForCompletionAt: eventRow.ready_for_completion_at,
      completedAt: eventRow.completed_at,
      cancelledAt: eventRow.cancelled_at,
      cancelledBy: eventRow.cancelled_by,
      cancellationReason: eventRow.cancellation_reason,
      rfqCount: rfqsWithTitle.length,
      bookingCount: bookings.length,
    },
    attachments,
    track1Milestones: (track1Res.data ?? []).map(mapMilestoneRow),
    rfqsByCategory,
    bookings,
    costSummary: calculateSourcingCostSummary(
      agreedTotal,
      acceptedAmounts,
      pendingQuotedAmounts
    ),
    quota,
    vendorCategories,
  };
}

export function normalizeCompanyRfqTab(raw: string | undefined): CompanyRfqTab {
  switch (raw) {
    case 'sent':
    case 'quoted':
    case 'negotiating':
    case 'accepted':
    case 'declined':
    case 'cancelled':
    case 'expired':
      return raw;
    default:
      return 'all';
  }
}

export async function getCompanyRfqsList(
  userId: string,
  params: { status?: string; q?: string; page?: string }
): Promise<CompanyRfqsListResult> {
  const [context, quota] = await Promise.all([
    getCompanyBiddingContext(userId),
    getCompanyRfqQuotaSummary(userId),
  ]);

  const tab = normalizeCompanyRfqTab(params.status);
  const q = (params.q ?? '').trim();
  const parsedPage = Number.parseInt(params.page ?? '1', 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;

  const emptyCounts: Record<CompanyRfqTab, number> = {
    all: 0,
    sent: 0,
    quoted: 0,
    negotiating: 0,
    accepted: 0,
    declined: 0,
    cancelled: 0,
    expired: 0,
  };

  if (!context) {
    return {
      context: null,
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: RFQ_PAGE_SIZE,
      totalPages: 1,
      tab,
      q,
      counts: emptyCounts,
      quota,
    };
  }

  const supabase = await createServerSupabase();
  const { data: rawRfqs } = await supabase
    .from('rfqs')
    .select(RFQ_SELECT_COLUMNS)
    .eq('company_id', context.companyId)
    .order('created_at', { ascending: false });

  const allHydrated = await hydrateRfqRows(rawRfqs ?? [], {
    includeCompany: false,
    includeVendor: true,
  });

  const now = new Date();
  const counts: Record<CompanyRfqTab, number> = { ...emptyCounts, all: allHydrated.length };
  for (const item of allHydrated) {
    const derivedExp =
      isRfqDerivedExpired(item.status, item.responseDeadline, now) ||
      (item.quotation !== null &&
        (item.status === 'quoted' || item.status === 'negotiating') &&
        isQuotationDerivedExpired(
          item.quotation.status,
          item.quotation.validUntil,
          now
        ));

    if (item.status === 'expired' || derivedExp) {
      counts.expired += 1;
    } else if (item.status !== 'draft') {
      counts[item.status] += 1;
    }
  }

  const qLower = q.toLowerCase();
  const filtered = allHydrated.filter((item) => {
    if (qLower) {
      const vendorName = item.vendor?.businessName.toLowerCase() ?? '';
      const titleMatch = item.title.toLowerCase().includes(qLower);
      if (!vendorName.includes(qLower) && !titleMatch) {
        return false;
      }
    }

    if (tab === 'all') {
      return true;
    }

    const derivedExp =
      isRfqDerivedExpired(item.status, item.responseDeadline, now) ||
      (item.quotation !== null &&
        (item.status === 'quoted' || item.status === 'negotiating') &&
        isQuotationDerivedExpired(
          item.quotation.status,
          item.quotation.validUntil,
          now
        ));

    if (tab === 'expired') {
      return item.status === 'expired' || derivedExp;
    }
    if (tab === 'sent' || tab === 'quoted' || tab === 'negotiating') {
      return item.status === tab && !derivedExp;
    }
    return item.status === tab;
  });

  const totalCount = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / RFQ_PAGE_SIZE));
  const clampedPage = Math.min(page, totalPages);
  const from = (clampedPage - 1) * RFQ_PAGE_SIZE;

  return {
    context,
    items: filtered.slice(from, from + RFQ_PAGE_SIZE),
    totalCount,
    page: clampedPage,
    pageSize: RFQ_PAGE_SIZE,
    totalPages,
    tab,
    q,
    counts,
    quota,
  };
}

export async function getCompanyRfqDetail(
  userId: string,
  rfqId: string
): Promise<CompanyRfqDetailData | null> {
  if (!UUID_REGEX.test(rfqId)) {
    return null;
  }

  const [context, quota] = await Promise.all([
    getCompanyBiddingContext(userId),
    getCompanyRfqQuotaSummary(userId),
  ]);
  if (!context) {
    return null;
  }

  const supabase = await createServerSupabase();
  const { data: rfqRow } = await supabase
    .from('rfqs')
    .select(RFQ_SELECT_COLUMNS)
    .eq('id', rfqId)
    .eq('company_id', context.companyId)
    .maybeSingle();

  if (!rfqRow) {
    return null;
  }

  const [hydratedList, eventRes] = await Promise.all([
    hydrateRfqRows([rfqRow], { includeCompany: false, includeVendor: true }),
    supabase
      .from('company_awarded_events')
      .select(
        'id, title, event_date, event_end_date, division, district, venue_name, status'
      )
      .eq('id', rfqRow.event_id)
      .maybeSingle(),
  ]);

  const rfq = hydratedList[0];
  if (!rfq) {
    return null;
  }

  let commissionRatePct: number | null = null;
  if (
    rfq.quotation &&
    (rfq.quotation.status === 'submitted' ||
      rfq.quotation.status === 'revised_by_vendor' ||
      rfq.quotation.status === 'countered_by_company')
  ) {
    const { data: rateData } = await supabase.rpc(
      'get_quotation_commission_rate',
      { p_quotation_id: rfq.quotation.id }
    );
    if (typeof rateData === 'number') {
      commissionRatePct = rateData;
    } else if (typeof rateData === 'string') {
      const parsed = Number(rateData);
      if (Number.isFinite(parsed)) {
        commissionRatePct = parsed;
      }
    }
  }

  return {
    context,
    rfq,
    event: eventRes.data
      ? {
          id: eventRes.data.id,
          title: eventRes.data.title,
          eventDate: eventRes.data.event_date,
          eventEndDate: eventRes.data.event_end_date,
          division: eventRes.data.division,
          district: eventRes.data.district,
          venueName: eventRes.data.venue_name,
          status: eventRes.data.status,
        }
      : null,
    commissionRatePct,
    quota,
  };
}

export function normalizeVendorRfqTab(raw: string | undefined): VendorRfqTab {
  switch (raw) {
    case 'quoted':
    case 'negotiating':
    case 'accepted':
    case 'closed':
      return raw;
    default:
      return 'new';
  }
}

function classifyVendorRfqTab(
  item: RfqListItem,
  now: Date
): VendorRfqTab {
  const derivedExp =
    isRfqDerivedExpired(item.status, item.responseDeadline, now) ||
    (item.quotation !== null &&
      (item.status === 'quoted' || item.status === 'negotiating') &&
      isQuotationDerivedExpired(
        item.quotation.status,
        item.quotation.validUntil,
        now
      ));

  if (
    derivedExp ||
    item.status === 'declined' ||
    item.status === 'cancelled' ||
    item.status === 'expired'
  ) {
    return 'closed';
  }
  if (item.status === 'sent') return 'new';
  if (item.status === 'quoted') return 'quoted';
  if (item.status === 'negotiating') return 'negotiating';
  if (item.status === 'accepted') return 'accepted';
  return 'closed';
}

export async function getVendorRfqsList(
  userId: string,
  params: { tab?: string; page?: string }
): Promise<VendorRfqsListResult> {
  const context = await getVendorWorkspaceContext(userId);
  const quota = await getVendorQuotationQuotaSummary(userId, context);

  const tab = normalizeVendorRfqTab(params.tab);
  const parsedPage = Number.parseInt(params.page ?? '1', 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;

  const emptyCounts: Record<VendorRfqTab, number> = {
    new: 0,
    quoted: 0,
    negotiating: 0,
    accepted: 0,
    closed: 0,
  };

  if (!context) {
    return {
      context: null,
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: RFQ_PAGE_SIZE,
      totalPages: 1,
      tab,
      counts: emptyCounts,
      quota,
    };
  }

  const supabase = await createServerSupabase();
  const { data: rawRfqs } = await supabase
    .from('rfqs')
    .select(RFQ_SELECT_COLUMNS)
    .eq('vendor_id', context.vendorId)
    .order('response_deadline', { ascending: true });

  const allHydrated = await hydrateRfqRows(rawRfqs ?? [], {
    includeCompany: true,
    includeVendor: false,
  });

  const now = new Date();
  const counts: Record<VendorRfqTab, number> = { ...emptyCounts };
  const filtered: RfqListItem[] = [];

  for (const item of allHydrated) {
    const bucket = classifyVendorRfqTab(item, now);
    counts[bucket] += 1;
    if (bucket === tab) {
      filtered.push(item);
    }
  }

  if (tab === 'accepted' || tab === 'closed') {
    filtered.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  const totalCount = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / RFQ_PAGE_SIZE));
  const clampedPage = Math.min(page, totalPages);
  const from = (clampedPage - 1) * RFQ_PAGE_SIZE;

  return {
    context,
    items: filtered.slice(from, from + RFQ_PAGE_SIZE),
    totalCount,
    page: clampedPage,
    pageSize: RFQ_PAGE_SIZE,
    totalPages,
    tab,
    counts,
    quota,
  };
}

export async function getVendorRfqDetail(
  userId: string,
  rfqId: string
): Promise<VendorRfqDetailData | null> {
  if (!UUID_REGEX.test(rfqId)) {
    return null;
  }

  const context = await getVendorWorkspaceContext(userId);
  const quota = await getVendorQuotationQuotaSummary(userId, context);
  if (!context) {
    return null;
  }

  const supabase = await createServerSupabase();
  const { data: rfqRow } = await supabase
    .from('rfqs')
    .select(RFQ_SELECT_COLUMNS)
    .eq('id', rfqId)
    .eq('vendor_id', context.vendorId)
    .maybeSingle();

  if (!rfqRow) {
    return null;
  }

  const hydratedList = await hydrateRfqRows([rfqRow], {
    includeCompany: true,
    includeVendor: false,
  });
  const rfq = hydratedList[0];
  if (!rfq) {
    return null;
  }

  return {
    context,
    rfq,
    quota,
  };
}

export async function getCompanyS7DashboardStats(userId: string): Promise<{
  activeAwardedEventsCount: number;
  pendingVendorQuotesCount: number;
  rfqQuota: CompanyRfqQuotaSummary;
}> {
  const [context, rfqQuota] = await Promise.all([
    getCompanyBiddingContext(userId),
    getCompanyRfqQuotaSummary(userId),
  ]);

  if (!context || context.verificationStatus !== 'verified') {
    return {
      activeAwardedEventsCount: 0,
      pendingVendorQuotesCount: 0,
      rfqQuota,
    };
  }

  const supabase = await createServerSupabase();
  const [awardedEventsRes, activeRfqsRes] = await Promise.all([
    supabase
      .from('company_awarded_events')
      .select('id', { count: 'exact', head: true })
      .in('status', ['awarded', 'in_progress']),
    supabase
      .from('rfqs')
      .select('id, status')
      .eq('company_id', context.companyId)
      .in('status', ['quoted', 'negotiating']),
  ]);

  const activeRfqIds = (activeRfqsRes.data ?? []).map((r) => r.id);
  let pendingVendorQuotesCount = 0;

  if (activeRfqIds.length > 0) {
    const { data: quotes } = await supabase
      .from('quotations')
      .select('id, status, valid_until')
      .in('rfq_id', activeRfqIds)
      .in('status', ['submitted', 'revised_by_vendor']);

    const nowMs = Date.now();
    for (const q of quotes ?? []) {
      if (Date.parse(q.valid_until) > nowMs) {
        pendingVendorQuotesCount += 1;
      }
    }
  }

  return {
    activeAwardedEventsCount: awardedEventsRes.count ?? 0,
    pendingVendorQuotesCount,
    rfqQuota,
  };
}

export async function getVendorS7DashboardStats(
  userId: string,
  preloadedContext?: VendorWorkspaceContext | null
): Promise<{
  openRfqsCount: number;
  urgentOpenRfqs: RfqListItem[];
  quotationQuota: VendorQuotationQuotaSummary;
}> {
  const context =
    preloadedContext !== undefined
      ? preloadedContext
      : await getVendorWorkspaceContext(userId);
  const quotationQuota = await getVendorQuotationQuotaSummary(userId, context);

  if (!context) {
    return {
      openRfqsCount: 0,
      urgentOpenRfqs: [],
      quotationQuota,
    };
  }

  const supabase = await createServerSupabase();
  const nowIso = new Date().toISOString();
  const { data: rawOpen } = await supabase
    .from('rfqs')
    .select(RFQ_SELECT_COLUMNS)
    .eq('vendor_id', context.vendorId)
    .eq('status', 'sent')
    .gt('response_deadline', nowIso)
    .order('response_deadline', { ascending: true });

  const allOpen = rawOpen ?? [];
  const urgentHydrated = await hydrateRfqRows(allOpen.slice(0, 5), {
    includeCompany: true,
    includeVendor: false,
  });

  return {
    openRfqsCount: allOpen.length,
    urgentOpenRfqs: urgentHydrated,
    quotationQuota,
  };
}

/**
 * D10: Returns RFQ launch context on `/vendors/[slug]` strictly when the caller
 * is a logged-in verified company with >= 1 awarded/in_progress event.
 * Visitors, hosts, vendors, admins, unverified companies, or companies with 0
 * active awarded events receive `null` and never see the "Send RFQ" button.
 */
export async function getEligibleEventsForPublicVendorRfq(
  vendorId: string,
  vendorServices: VendorServiceItem[],
  vendorAvailability: PublicVendorAvailabilityItem[],
  categories: VendorCategoryItem[],
  vendorAcceptsRfqs = true
): Promise<PublicVendorRfqEligibilityData | null> {
  if (!UUID_REGEX.test(vendorId)) {
    return null;
  }

  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return null;
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role, is_active, deleted_at')
    .eq('id', user.id)
    .maybeSingle();

  if (
    !profile ||
    !profile.is_active ||
    profile.deleted_at !== null ||
    profile.role !== 'company'
  ) {
    return null;
  }

  const context = await getCompanyBiddingContext(user.id);
  if (!context || context.verificationStatus !== 'verified') {
    return null;
  }

  const [eventsRes, quota] = await Promise.all([
    supabase
      .from('company_awarded_events')
      .select(
        'id, title, event_date, event_end_date, division, district, venue_name, guest_count, status'
      )
      .in('status', ['awarded', 'in_progress'])
      .order('event_date', { ascending: true }),
    getCompanyRfqQuotaSummary(user.id),
  ]);

  const events = (eventsRes.data ?? []).map((row) => ({
    id: row.id,
    title: row.title,
    eventDate: row.event_date,
    eventEndDate: row.event_end_date,
    division: row.division,
    district: row.district,
    venueName: row.venue_name,
    guestCount: row.guest_count,
    status: row.status,
  }));

  if (events.length === 0) {
    return null;
  }

  const availWindow = getDhakaDateWindow(AVAILABILITY_MAX_WINDOW_DAYS);
  const { data: fullAvail } = await supabase
    .from('public_vendor_availability')
    .select('available_date, status')
    .eq('vendor_id', vendorId)
    .gte('available_date', availWindow.start)
    .lte('available_date', availWindow.end);

  return {
    companyId: context.companyId,
    vendorAcceptsRfqs,
    events,
    quota,
    categories,
    vendorServices,
    vendorAvailability:
      fullAvail && fullAvail.length > 0
        ? fullAvail.map((row) => ({
            availableDate: row.available_date,
            status: row.status,
          }))
        : vendorAvailability,
  };
}
