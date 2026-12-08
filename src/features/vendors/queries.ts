import {
  getVendorVerificationSummary,
  type ProviderVerificationSummary,
} from '@/features/profiles/queries';
import {
  getActiveSubscriptionWithUsage,
  getPublicPricingData,
} from '@/features/subscriptions/queries';
import {
  isVendorOverActiveServiceCap,
  parseVendorDirectorySearchParams,
  VENDOR_DIRECTORY_PAGE_SIZE,
  type ParsedVendorDirectorySearchParams,
  type RawVendorDirectorySearchParams,
} from '@/features/vendors/schemas';
import type {
  AvailabilityStatus,
  Database,
  PlanTier,
  PricingUnit,
  SubscriptionStatus,
  VerificationStatus,
} from '@/lib/supabase/database.types';
import { createServerSupabase } from '@/lib/supabase/server';
import {
  AVAILABILITY_MAX_WINDOW_DAYS,
  AVAILABILITY_PREVIEW_DAYS,
  getDhakaDateWindow,
  getDhakaMonthRange,
  getTodayInDhaka,
} from '@/lib/utils/date';

export type VendorCategoryItem = Pick<
  Database['public']['Tables']['vendor_categories']['Row'],
  'id' | 'slug' | 'name_en' | 'name_bn' | 'icon_name' | 'display_order'
>;

export interface VendorPlanSummary {
  id: string;
  code: string;
  tier: PlanTier;
  nameEn: string;
  nameBn: string;
  priceMonthlyBdt: number;
  priceAnnualBdt: number;
  maxActiveServices: number | null;
  maxQuotationsPerMonth: number | null;
  maxPortfolioImages: number;
  commissionRatePct: number;
  isFeaturedEligible: boolean;
  hasPriorityBadge: boolean;
}

export interface VendorServiceItem {
  id: string;
  vendorId: string;
  categoryId: string;
  categoryNameEn: string;
  categoryNameBn: string;
  categorySlug: string;
  title: string;
  description: string;
  pricingUnit: PricingUnit;
  basePrice: number;
  minOrderQty: number;
  maxCapacity: number | null;
  inclusions: string[];
  portfolioImages: string[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface VendorAvailabilityItem {
  availableDate: string;
  status: AvailabilityStatus;
  note: string | null;
  bookingId?: string | null;
  bookingReference?: string | null;
}

export interface PublicVendorAvailabilityItem {
  availableDate: string;
  status: AvailabilityStatus;
}

export interface VendorWorkspaceContext {
  vendorId: string;
  businessName: string;
  slug: string;
  verificationStatus: VerificationStatus;
  avgRating: number;
  reviewCount: number;
  completedBookingsCount: number;
  canTransact: boolean;
  isPaid: boolean;
  isInGrace: boolean;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  subscriptionStatus: SubscriptionStatus | null;
  activePlan: VendorPlanSummary;
  allVendorPlans: VendorPlanSummary[];
}

export interface VendorOwnServicesData {
  context: VendorWorkspaceContext | null;
  services: VendorServiceItem[];
  activeCount: number;
  totalCount: number;
  isOverCap: boolean;
  categories: VendorCategoryItem[];
}

export interface VendorDashboardData {
  verification: ProviderVerificationSummary | null;
  context: VendorWorkspaceContext | null;
  activeServicesCount: number;
  totalServicesCount: number;
  isOverCap: boolean;
  monthSnapshot: {
    tentativeCount: number;
    blockedCount: number;
    bookedCount: number;
  };
  nextUnavailableDates: VendorAvailabilityItem[];
}

export interface PublicVendorSearchItem {
  id: string;
  businessName: string;
  slug: string;
  primaryCategoryId: string | null;
  primaryCategoryNameEn: string | null;
  primaryCategoryNameBn: string | null;
  primaryCategorySlug: string | null;
  tagline: string | null;
  logoUrl: string | null;
  coverUrl: string | null;
  division: string | null;
  district: string | null;
  serviceAreas: string[];
  avgRating: number;
  reviewCount: number;
  completedBookingsCount: number;
  isFeatured: boolean;
  acceptsRfqs: boolean;
  minBasePrice: number | null;
  activeServicesCount: number;
  tentativeOnDate: boolean;
}

export interface PublicVendorDirectoryResult {
  items: PublicVendorSearchItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  filters: ParsedVendorDirectorySearchParams;
  categories: VendorCategoryItem[];
}

export interface PublicVendorDetailData {
  vendor: {
    id: string;
    businessName: string;
    slug: string;
    primaryCategoryId: string | null;
    primaryCategoryNameEn: string | null;
    primaryCategoryNameBn: string | null;
    tagline: string | null;
    description: string | null;
    logoUrl: string | null;
    coverUrl: string | null;
    division: string | null;
    district: string | null;
    serviceAreas: string[];
    avgRating: number;
    reviewCount: number;
    completedBookingsCount: number;
    isFeatured: boolean;
    acceptsRfqs: boolean;
    verifiedAt: string | null;
  };
  services: VendorServiceItem[];
  availability: PublicVendorAvailabilityItem[];
  previewWindowStart: string;
  previewWindowEnd: string;
}

const FALLBACK_VENDOR_FREE_PLAN: VendorPlanSummary = {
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

export async function getActiveVendorCategories(): Promise<
  VendorCategoryItem[]
> {
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from('vendor_categories')
    .select('id, slug, name_en, name_bn, icon_name, display_order')
    .eq('is_active', true)
    .order('display_order', { ascending: true });

  return data ?? [];
}

export async function getVendorPlans(): Promise<VendorPlanSummary[]> {
  const pricing = await getPublicPricingData();
  const commissionPct = pricing.commission.vendorPct;
  return pricing.plans
    .filter((p) => p.targetRole === 'vendor')
    .map((p) => ({
      id: p.code,
      code: p.code,
      tier: p.tier,
      nameEn: p.nameEn,
      nameBn: p.nameBn,
      priceMonthlyBdt: p.priceMonthlyBdt,
      priceAnnualBdt: p.priceAnnualBdt,
      maxActiveServices: p.maxActiveServices,
      maxQuotationsPerMonth: p.maxQuotationsPerMonth,
      maxPortfolioImages: p.maxPortfolioImages,
      commissionRatePct: commissionPct,
      isFeaturedEligible: false,
      hasPriorityBadge: false,
    }));
}

export async function getVendorWorkspaceContext(
  userId: string
): Promise<VendorWorkspaceContext | null> {
  const supabase = await createServerSupabase();

  const [vendorRes, summary, allPlans] = await Promise.all([
    supabase
      .from('vendors')
      .select(
        'id, business_name, slug, verification_status, avg_rating, review_count, completed_bookings_count'
      )
      .eq('owner_id', userId)
      .is('deleted_at', null)
      .maybeSingle(),
    getActiveSubscriptionWithUsage(),
    getVendorPlans(),
  ]);

  if (!vendorRes.data) {
    return null;
  }

  const matchedPlan =
    (summary
      ? allPlans.find((p) => p.code === summary.effectivePlanCode)
      : undefined) ??
    allPlans.find((p) => p.code === 'vendor_free') ??
    FALLBACK_VENDOR_FREE_PLAN;

  return {
    vendorId: vendorRes.data.id,
    businessName: vendorRes.data.business_name,
    slug: vendorRes.data.slug,
    verificationStatus: vendorRes.data.verification_status,
    avgRating: Number(vendorRes.data.avg_rating),
    reviewCount: vendorRes.data.review_count,
    completedBookingsCount: vendorRes.data.completed_bookings_count,
    canTransact: summary?.canTransact ?? false,
    isPaid: summary?.isPaid ?? false,
    isInGrace: summary?.isInGrace ?? false,
    currentPeriodEnd: summary?.currentPeriodEnd ?? null,
    cancelAtPeriodEnd: summary?.cancelAtPeriodEnd ?? false,
    subscriptionStatus: summary?.subscriptionStatus ?? null,
    activePlan: matchedPlan,
    allVendorPlans: allPlans.length > 0 ? allPlans : [FALLBACK_VENDOR_FREE_PLAN],
  };
}

export async function getVendorOwnServices(
  userId: string
): Promise<VendorOwnServicesData> {
  const supabase = await createServerSupabase();
  const [context, categories] = await Promise.all([
    getVendorWorkspaceContext(userId),
    getActiveVendorCategories(),
  ]);

  if (!context) {
    return {
      context: null,
      services: [],
      activeCount: 0,
      totalCount: 0,
      isOverCap: false,
      categories,
    };
  }

  const { data: rows } = await supabase
    .from('vendor_services')
    .select(
      'id, vendor_id, category_id, title, description, pricing_unit, base_price, min_order_qty, max_capacity, inclusions, portfolio_images, is_active, created_at, updated_at'
    )
    .eq('vendor_id', context.vendorId)
    .is('deleted_at', null)
    .order('is_active', { ascending: false })
    .order('created_at', { ascending: false });

  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const services: VendorServiceItem[] = (rows ?? []).map((row) => {
    const cat = categoryMap.get(row.category_id);
    return {
      id: row.id,
      vendorId: row.vendor_id,
      categoryId: row.category_id,
      categoryNameEn: cat?.name_en ?? 'Service',
      categoryNameBn: cat?.name_bn ?? 'সার্ভিস',
      categorySlug: cat?.slug ?? '',
      title: row.title,
      description: row.description,
      pricingUnit: row.pricing_unit,
      basePrice: Number(row.base_price),
      minOrderQty: row.min_order_qty,
      maxCapacity: row.max_capacity,
      inclusions: row.inclusions ?? [],
      portfolioImages: row.portfolio_images ?? [],
      isActive: row.is_active,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });

  const activeCount = services.filter((s) => s.isActive).length;
  return {
    context,
    services,
    activeCount,
    totalCount: services.length,
    isOverCap: isVendorOverActiveServiceCap(
      activeCount,
      context.activePlan.maxActiveServices
    ),
    categories,
  };
}

export async function getVendorOwnAvailability(
  vendorId: string,
  startDate?: string,
  endDate?: string
): Promise<VendorAvailabilityItem[]> {
  const supabase = await createServerSupabase();
  const window = getDhakaDateWindow(AVAILABILITY_MAX_WINDOW_DAYS);
  const from = startDate ?? window.start;
  const to = endDate ?? window.end;

  const { data } = await supabase
    .from('vendor_availability')
    .select('available_date, status, note, booking_id')
    .eq('vendor_id', vendorId)
    .gte('available_date', from)
    .lte('available_date', to)
    .order('available_date', { ascending: true });

  const rows = data ?? [];
  const bookingIds = Array.from(
    new Set(rows.map((r) => r.booking_id).filter((id): id is string => Boolean(id)))
  );
  const bookingRefById = new Map<string, string>();
  if (bookingIds.length > 0) {
    const { data: bookingRows } = await supabase
      .from('bookings')
      .select('id, booking_reference')
      .in('id', bookingIds);
    for (const bk of bookingRows ?? []) {
      bookingRefById.set(bk.id, bk.booking_reference);
    }
  }

  return rows.map((row) => ({
    availableDate: row.available_date,
    status: row.status,
    note: row.note,
    bookingId: row.booking_id,
    bookingReference: row.booking_id
      ? (bookingRefById.get(row.booking_id) ?? null)
      : null,
  }));
}

export async function getVendorDashboardData(
  userId: string
): Promise<VendorDashboardData> {
  const supabase = await createServerSupabase();
  const [verification, context] = await Promise.all([
    getVendorVerificationSummary(userId),
    getVendorWorkspaceContext(userId),
  ]);

  if (!context) {
    return {
      verification,
      context: null,
      activeServicesCount: 0,
      totalServicesCount: 0,
      isOverCap: false,
      monthSnapshot: { tentativeCount: 0, blockedCount: 0, bookedCount: 0 },
      nextUnavailableDates: [],
    };
  }

  const todayDhaka = getTodayInDhaka();
  const monthRange = getDhakaMonthRange();

  const [servicesRes, monthAvailRes, upcomingAvailRes] = await Promise.all([
    supabase
      .from('vendor_services')
      .select('id, is_active')
      .eq('vendor_id', context.vendorId)
      .is('deleted_at', null),
    supabase
      .from('vendor_availability')
      .select('available_date, status')
      .eq('vendor_id', context.vendorId)
      .gte('available_date', monthRange.start)
      .lte('available_date', monthRange.end),
    supabase
      .from('vendor_availability')
      .select('available_date, status, note')
      .eq('vendor_id', context.vendorId)
      .gte('available_date', todayDhaka)
      .in('status', ['blocked', 'booked'])
      .order('available_date', { ascending: true })
      .limit(5),
  ]);

  const svcRows = servicesRes.data ?? [];
  const activeServicesCount = svcRows.filter((r) => r.is_active).length;

  let tentativeCount = 0;
  let blockedCount = 0;
  let bookedCount = 0;
  for (const row of monthAvailRes.data ?? []) {
    if (row.status === 'tentative') tentativeCount += 1;
    else if (row.status === 'blocked') blockedCount += 1;
    else if (row.status === 'booked') bookedCount += 1;
  }

  return {
    verification,
    context,
    activeServicesCount,
    totalServicesCount: svcRows.length,
    isOverCap: isVendorOverActiveServiceCap(
      activeServicesCount,
      context.activePlan.maxActiveServices
    ),
    monthSnapshot: { tentativeCount, blockedCount, bookedCount },
    nextUnavailableDates: (upcomingAvailRes.data ?? []).map((row) => ({
      availableDate: row.available_date,
      status: row.status,
      note: row.note,
    })),
  };
}

export async function searchPublicVendors(
  rawSearchParams: RawVendorDirectorySearchParams
): Promise<PublicVendorDirectoryResult> {
  const filters = parseVendorDirectorySearchParams(rawSearchParams);
  const supabase = await createServerSupabase();
  const pageSize = VENDOR_DIRECTORY_PAGE_SIZE;
  const offset = (filters.page - 1) * pageSize;

  const [categories, rpcRes] = await Promise.all([
    getActiveVendorCategories(),
    supabase.rpc('search_public_vendors', {
      p_category_slug: filters.category || null,
      p_division: filters.division || null,
      p_district: filters.district || null,
      p_price_min: filters.priceMin,
      p_price_max: filters.priceMax,
      p_pricing_unit: filters.pricingUnit,
      p_min_rating: filters.minRating,
      p_date: filters.date || null,
      p_q: filters.q || null,
      p_sort: filters.sort,
      p_limit: pageSize,
      p_offset: offset,
    }),
  ]);

  const rows = rpcRes.data ?? [];
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const totalCount = Number(rows[0]?.total_count ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  const items: PublicVendorSearchItem[] = rows.map((row) => {
    const cat = row.primary_category_id
      ? categoryMap.get(row.primary_category_id)
      : undefined;
    return {
      id: row.id,
      businessName: row.business_name,
      slug: row.slug,
      primaryCategoryId: row.primary_category_id,
      primaryCategoryNameEn: cat?.name_en ?? null,
      primaryCategoryNameBn: cat?.name_bn ?? null,
      primaryCategorySlug: cat?.slug ?? null,
      tagline: row.tagline,
      logoUrl: row.logo_url,
      coverUrl: row.cover_url,
      division: row.division,
      district: row.district,
      serviceAreas: row.service_areas ?? [],
      avgRating: Number(row.avg_rating),
      reviewCount: row.review_count,
      completedBookingsCount: row.completed_bookings_count,
      isFeatured: row.is_featured,
      acceptsRfqs: row.accepts_rfqs,
      minBasePrice:
        row.min_base_price === null ? null : Number(row.min_base_price),
      activeServicesCount: row.active_services_count,
      tentativeOnDate: row.tentative_on_date,
    };
  });

  return {
    items,
    totalCount,
    page: filters.page,
    pageSize,
    totalPages,
    filters,
    categories,
  };
}

/**
 * Public vendor profile lookup strictly via anon-capable views & select policies (D6).
 * Returns `null` for unverified, suspended, deleted, or unknown slugs.
 */
export async function getPublicVendorBySlug(
  rawSlug: string
): Promise<PublicVendorDetailData | null> {
  const cleanSlug = rawSlug.trim().toLowerCase();
  if (!cleanSlug || cleanSlug.length > 80) {
    return null;
  }

  const supabase = await createServerSupabase();
  const { data: vendorRow } = await supabase
    .from('public_vendors')
    .select(
      'id, business_name, slug, primary_category_id, tagline, description, logo_url, cover_url, division, district, service_areas, avg_rating, review_count, completed_bookings_count, is_featured, accepts_rfqs, verified_at'
    )
    .eq('slug', cleanSlug)
    .maybeSingle();

  if (!vendorRow) {
    return null;
  }

  const previewWindow = getDhakaDateWindow(AVAILABILITY_PREVIEW_DAYS - 1);

  const [categories, servicesRes, availabilityRes] = await Promise.all([
    getActiveVendorCategories(),
    supabase
      .from('vendor_services')
      .select(
        'id, vendor_id, category_id, title, description, pricing_unit, base_price, min_order_qty, max_capacity, inclusions, portfolio_images, is_active, created_at, updated_at'
      )
      .eq('vendor_id', vendorRow.id)
      .eq('is_active', true)
      .is('deleted_at', null)
      .order('base_price', { ascending: true }),
    supabase
      .from('public_vendor_availability')
      .select('available_date, status')
      .eq('vendor_id', vendorRow.id)
      .gte('available_date', previewWindow.start)
      .lte('available_date', previewWindow.end)
      .order('available_date', { ascending: true }),
  ]);

  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const primaryCat = vendorRow.primary_category_id
    ? categoryMap.get(vendorRow.primary_category_id)
    : undefined;

  const services: VendorServiceItem[] = (servicesRes.data ?? []).map((row) => {
    const cat = categoryMap.get(row.category_id);
    return {
      id: row.id,
      vendorId: row.vendor_id,
      categoryId: row.category_id,
      categoryNameEn: cat?.name_en ?? 'Service',
      categoryNameBn: cat?.name_bn ?? 'সার্ভিস',
      categorySlug: cat?.slug ?? '',
      title: row.title,
      description: row.description,
      pricingUnit: row.pricing_unit,
      basePrice: Number(row.base_price),
      minOrderQty: row.min_order_qty,
      maxCapacity: row.max_capacity,
      inclusions: row.inclusions ?? [],
      portfolioImages: row.portfolio_images ?? [],
      isActive: row.is_active,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });

  const availability: PublicVendorAvailabilityItem[] = (
    availabilityRes.data ?? []
  ).map((row) => ({
    availableDate: row.available_date,
    status: row.status,
  }));

  return {
    vendor: {
      id: vendorRow.id,
      businessName: vendorRow.business_name,
      slug: vendorRow.slug,
      primaryCategoryId: vendorRow.primary_category_id,
      primaryCategoryNameEn: primaryCat?.name_en ?? null,
      primaryCategoryNameBn: primaryCat?.name_bn ?? null,
      tagline: vendorRow.tagline,
      description: vendorRow.description,
      logoUrl: vendorRow.logo_url,
      coverUrl: vendorRow.cover_url,
      division: vendorRow.division,
      district: vendorRow.district,
      serviceAreas: vendorRow.service_areas ?? [],
      avgRating: Number(vendorRow.avg_rating),
      reviewCount: vendorRow.review_count,
      completedBookingsCount: vendorRow.completed_bookings_count,
      isFeatured: vendorRow.is_featured,
      acceptsRfqs: vendorRow.accepts_rfqs,
      verifiedAt: vendorRow.verified_at,
    },
    services,
    availability,
    previewWindowStart: previewWindow.start,
    previewWindowEnd: previewWindow.end,
  };
}
