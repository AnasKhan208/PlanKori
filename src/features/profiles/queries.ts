import 'server-only';
import { isValidDivision } from '@/lib/constants/bd-locations';
import type {
  Database,
  DocumentType,
  VerificationStatus,
} from '@/lib/supabase/database.types';
import { createServerSupabase } from '@/lib/supabase/server';

export type ProfileRow = Database['public']['Tables']['profiles']['Row'];
export type CompanyRow = Database['public']['Tables']['companies']['Row'];
export type VendorRow = Database['public']['Tables']['vendors']['Row'];
export type VendorCategoryRow =
  Database['public']['Tables']['vendor_categories']['Row'];
export type VerificationDocumentRow =
  Database['public']['Tables']['verification_documents']['Row'];
export type PublicCompanyRow =
  Database['public']['Views']['public_companies']['Row'];

export const PUBLIC_DIRECTORY_PAGE_SIZE = 20;

export type CompanyDirectorySort = 'featured' | 'rating' | 'events';

export interface ProviderVerificationSummary {
  entityType: 'company' | 'vendor';
  entityId: string;
  displayName: string;
  slug: string;
  verificationStatus: VerificationStatus;
  verifiedAt: string | null;
  rejectionReason: string | null;
}

export interface VerificationWorkspaceData {
  provider: ProviderVerificationSummary;
  latestDocumentsByType: Partial<Record<DocumentType, VerificationDocumentRow>>;
}

function escapePostgrestLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function deduplicateLatestByDocType(
  docs: VerificationDocumentRow[]
): Partial<Record<DocumentType, VerificationDocumentRow>> {
  const map: Partial<Record<DocumentType, VerificationDocumentRow>> = {};
  for (const doc of docs) {
    if (!map[doc.doc_type]) {
      map[doc.doc_type] = doc;
    }
  }
  return map;
}

export async function getHostProfileForEditor(
  userId: string
): Promise<ProfileRow | null> {
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .is('deleted_at', null)
    .maybeSingle();

  return data;
}

export async function getCompanyProfileForOwner(
  userId: string
): Promise<CompanyRow | null> {
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from('companies')
    .select('*')
    .eq('owner_id', userId)
    .is('deleted_at', null)
    .maybeSingle();

  return data;
}

export async function getVendorProfileForOwner(
  userId: string
): Promise<VendorRow | null> {
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from('vendors')
    .select('*')
    .eq('owner_id', userId)
    .is('deleted_at', null)
    .maybeSingle();

  return data;
}

export async function getActiveVendorCategories(): Promise<
  VendorCategoryRow[]
> {
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from('vendor_categories')
    .select('*')
    .eq('is_active', true)
    .order('display_order', { ascending: true });

  return data ?? [];
}

export async function getCompanyVerificationSummary(
  userId: string
): Promise<ProviderVerificationSummary | null> {
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from('companies')
    .select(
      'id, company_name, slug, verification_status, verified_at, rejection_reason'
    )
    .eq('owner_id', userId)
    .is('deleted_at', null)
    .maybeSingle();

  if (!data) {
    return null;
  }

  return {
    entityType: 'company',
    entityId: data.id,
    displayName: data.company_name,
    slug: data.slug,
    verificationStatus: data.verification_status,
    verifiedAt: data.verified_at,
    rejectionReason: data.rejection_reason,
  };
}

export async function getVendorVerificationSummary(
  userId: string
): Promise<ProviderVerificationSummary | null> {
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from('vendors')
    .select(
      'id, business_name, slug, verification_status, verified_at, rejection_reason'
    )
    .eq('owner_id', userId)
    .is('deleted_at', null)
    .maybeSingle();

  if (!data) {
    return null;
  }

  return {
    entityType: 'vendor',
    entityId: data.id,
    displayName: data.business_name,
    slug: data.slug,
    verificationStatus: data.verification_status,
    verifiedAt: data.verified_at,
    rejectionReason: data.rejection_reason,
  };
}

export async function getCompanyVerificationWorkspace(
  userId: string
): Promise<VerificationWorkspaceData | null> {
  const supabase = await createServerSupabase();
  const provider = await getCompanyVerificationSummary(userId);
  if (!provider) {
    return null;
  }

  const { data: docs } = await supabase
    .from('verification_documents')
    .select('*')
    .eq('company_id', provider.entityId)
    .eq('owner_id', userId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false });

  return {
    provider,
    latestDocumentsByType: deduplicateLatestByDocType(docs ?? []),
  };
}

export async function getVendorVerificationWorkspace(
  userId: string
): Promise<VerificationWorkspaceData | null> {
  const supabase = await createServerSupabase();
  const provider = await getVendorVerificationSummary(userId);
  if (!provider) {
    return null;
  }

  const { data: docs } = await supabase
    .from('verification_documents')
    .select('*')
    .eq('vendor_id', provider.entityId)
    .eq('owner_id', userId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false });

  return {
    provider,
    latestDocumentsByType: deduplicateLatestByDocType(docs ?? []),
  };
}

export interface PublicCompaniesSearchResult {
  items: PublicCompanyRow[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  query: string;
  division: string;
  sort: CompanyDirectorySort;
}

/**
 * Public directory search strictly reading `public.public_companies` view (Decision D1).
 * Never touches `public.companies` base table.
 */
export async function searchPublicCompanies(params: {
  q?: string;
  division?: string;
  sort?: string;
  page?: string | number;
}): Promise<PublicCompaniesSearchResult> {
  const supabase = await createServerSupabase();

  const cleanQuery = (params.q ?? '').trim().slice(0, 80);
  const cleanDivision =
    params.division && isValidDivision(params.division) ? params.division : '';
  const cleanSort: CompanyDirectorySort =
    params.sort === 'rating' || params.sort === 'events'
      ? params.sort
      : 'featured';

  const parsedPage =
    typeof params.page === 'number'
      ? params.page
      : Number.parseInt(params.page ?? '1', 10);
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
  const pageSize = PUBLIC_DIRECTORY_PAGE_SIZE;
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let queryBuilder = supabase
    .from('public_companies')
    .select('*', { count: 'exact' });

  if (cleanQuery.length > 0) {
    const escaped = escapePostgrestLikePattern(cleanQuery);
    queryBuilder = queryBuilder.ilike('company_name', `%${escaped}%`);
  }

  if (cleanDivision) {
    // Safe: cleanDivision is strictly validated against the 8-item BD_DIVISION_NAMES enum
    queryBuilder = queryBuilder.or(
      `division.eq.${cleanDivision},service_areas.cs.{${cleanDivision}}`
    );
  }

  if (cleanSort === 'rating') {
    queryBuilder = queryBuilder
      .order('avg_rating', { ascending: false })
      .order('review_count', { ascending: false })
      .order('is_featured', { ascending: false })
      .order('company_name', { ascending: true });
  } else if (cleanSort === 'events') {
    queryBuilder = queryBuilder
      .order('completed_events_count', { ascending: false })
      .order('avg_rating', { ascending: false })
      .order('is_featured', { ascending: false })
      .order('company_name', { ascending: true });
  } else {
    queryBuilder = queryBuilder
      .order('is_featured', { ascending: false })
      .order('avg_rating', { ascending: false })
      .order('completed_events_count', { ascending: false })
      .order('company_name', { ascending: true });
  }

  const { data, count } = await queryBuilder.range(from, to);
  const totalCount = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  return {
    items: data ?? [],
    totalCount,
    page,
    pageSize,
    totalPages,
    query: cleanQuery,
    division: cleanDivision,
    sort: cleanSort,
  };
}

/**
 * Public single company lookup strictly from `public.public_companies` view (Decision D1).
 */
export async function getPublicCompanyBySlug(
  rawSlug: string
): Promise<PublicCompanyRow | null> {
  const cleanSlug = rawSlug.trim().toLowerCase();
  if (!cleanSlug || cleanSlug.length > 80) {
    return null;
  }

  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from('public_companies')
    .select('*')
    .eq('slug', cleanSlug)
    .maybeSingle();

  return data;
}

export interface AdminQueueSummaryItem {
  entityType: 'company' | 'vendor';
  entityId: string;
  displayName: string;
  slug: string;
  division: string | null;
  district: string | null;
  status: VerificationStatus;
  submittedAt: string;
}

export interface AdminSignedVerificationDoc {
  id: string;
  docType: DocumentType;
  fileName: string;
  filePath: string;
  mimeType: string;
  fileSizeBytes: number;
  status: VerificationStatus;
  createdAt: string;
  signedUrl: string | null;
}

export interface AdminVerificationDetail {
  entityType: 'company' | 'vendor';
  entityId: string;
  displayName: string;
  slug: string;
  status: VerificationStatus;
  tagline: string | null;
  description: string | null;
  division: string | null;
  district: string | null;
  address: string | null;
  serviceAreas: string[];
  tradeLicenseOrNid: string | null;
  tinNo: string | null;
  establishedYear: number | null;
  teamSize: number | null;
  primaryCategoryNameEn: string | null;
  primaryCategoryNameBn: string | null;
  ownerFullName: string | null;
  ownerEmail: string | null;
  ownerPhone: string | null;
  submittedAt: string;
  documents: AdminSignedVerificationDoc[];
}

export interface AdminVerificationQueueData {
  queue: AdminQueueSummaryItem[];
  counts: {
    total: number;
    companies: number;
    vendors: number;
  };
  selectedDetail: AdminVerificationDetail | null;
}

export async function getAdminVerificationQueue(selection?: {
  type?: string;
  id?: string;
}): Promise<AdminVerificationQueueData> {
  const supabase = await createServerSupabase();

  const [companiesRes, vendorsRes] = await Promise.all([
    supabase
      .from('companies')
      .select(
        'id, owner_id, company_name, slug, tagline, description, established_year, team_size, division, district, address, service_areas, trade_license_no, tin_no, verification_status, updated_at'
      )
      .in('verification_status', ['pending', 'under_review'])
      .is('deleted_at', null)
      .order('updated_at', { ascending: true }),
    supabase
      .from('vendors')
      .select(
        'id, owner_id, business_name, slug, primary_category_id, tagline, description, division, district, address, service_areas, nid_or_trade_license_no, tin_no, verification_status, updated_at'
      )
      .in('verification_status', ['pending', 'under_review'])
      .is('deleted_at', null)
      .order('updated_at', { ascending: true }),
  ]);

  const pendingCompanies = companiesRes.data ?? [];
  const pendingVendors = vendorsRes.data ?? [];

  const queue: AdminQueueSummaryItem[] = [
    ...pendingCompanies.map((c) => ({
      entityType: 'company' as const,
      entityId: c.id,
      displayName: c.company_name,
      slug: c.slug,
      division: c.division,
      district: c.district,
      status: c.verification_status,
      submittedAt: c.updated_at,
    })),
    ...pendingVendors.map((v) => ({
      entityType: 'vendor' as const,
      entityId: v.id,
      displayName: v.business_name,
      slug: v.slug,
      division: v.division,
      district: v.district,
      status: v.verification_status,
      submittedAt: v.updated_at,
    })),
  ].sort(
    (a, b) =>
      new Date(a.submittedAt).getTime() - new Date(b.submittedAt).getTime()
  );

  const counts = {
    total: queue.length,
    companies: pendingCompanies.length,
    vendors: pendingVendors.length,
  };

  if (queue.length === 0) {
    return { queue, counts, selectedDetail: null };
  }

  const matchedItem =
    selection?.id &&
    (selection.type === 'company' || selection.type === 'vendor')
      ? (queue.find(
          (item) =>
            item.entityType === selection.type && item.entityId === selection.id
        ) ?? queue[0])
      : queue[0];

  if (!matchedItem) {
    return { queue, counts, selectedDetail: null };
  }

  if (matchedItem.entityType === 'company') {
    const comp = pendingCompanies.find((c) => c.id === matchedItem.entityId);
    if (!comp) {
      return { queue, counts, selectedDetail: null };
    }

    const [ownerRes, docsRes] = await Promise.all([
      supabase
        .from('profiles')
        .select('full_name, email, phone')
        .eq('id', comp.owner_id)
        .maybeSingle(),
      supabase
        .from('verification_documents')
        .select('*')
        .eq('company_id', comp.id)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false }),
    ]);

    const latestByType = deduplicateLatestByDocType(docsRes.data ?? []);
    const orderedDocs = Object.values(latestByType).filter(
      (d): d is VerificationDocumentRow => Boolean(d)
    );

    const signedDocs: AdminSignedVerificationDoc[] = await Promise.all(
      orderedDocs.map(async (doc) => {
        const { data: signed } = await supabase.storage
          .from('verification-docs')
          .createSignedUrl(doc.file_path, 60);

        return {
          id: doc.id,
          docType: doc.doc_type,
          fileName: doc.file_name,
          filePath: doc.file_path,
          mimeType: doc.mime_type,
          fileSizeBytes: doc.file_size_bytes,
          status: doc.status,
          createdAt: doc.created_at,
          signedUrl: signed?.signedUrl ?? null,
        };
      })
    );

    return {
      queue,
      counts,
      selectedDetail: {
        entityType: 'company',
        entityId: comp.id,
        displayName: comp.company_name,
        slug: comp.slug,
        status: comp.verification_status,
        tagline: comp.tagline,
        description: comp.description,
        division: comp.division,
        district: comp.district,
        address: comp.address,
        serviceAreas: comp.service_areas,
        tradeLicenseOrNid: comp.trade_license_no,
        tinNo: comp.tin_no,
        establishedYear: comp.established_year,
        teamSize: comp.team_size,
        primaryCategoryNameEn: null,
        primaryCategoryNameBn: null,
        ownerFullName: ownerRes.data?.full_name ?? null,
        ownerEmail: ownerRes.data?.email ?? null,
        ownerPhone: ownerRes.data?.phone ?? null,
        submittedAt: comp.updated_at,
        documents: signedDocs,
      },
    };
  }

  const vend = pendingVendors.find((v) => v.id === matchedItem.entityId);
  if (!vend) {
    return { queue, counts, selectedDetail: null };
  }

  const [ownerRes, docsRes, categoryRes] = await Promise.all([
    supabase
      .from('profiles')
      .select('full_name, email, phone')
      .eq('id', vend.owner_id)
      .maybeSingle(),
    supabase
      .from('verification_documents')
      .select('*')
      .eq('vendor_id', vend.id)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false }),
    vend.primary_category_id
      ? supabase
          .from('vendor_categories')
          .select('name_en, name_bn')
          .eq('id', vend.primary_category_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const latestByType = deduplicateLatestByDocType(docsRes.data ?? []);
  const orderedDocs = Object.values(latestByType).filter(
    (d): d is VerificationDocumentRow => Boolean(d)
  );

  const signedDocs: AdminSignedVerificationDoc[] = await Promise.all(
    orderedDocs.map(async (doc) => {
      const { data: signed } = await supabase.storage
        .from('verification-docs')
        .createSignedUrl(doc.file_path, 60);

      return {
        id: doc.id,
        docType: doc.doc_type,
        fileName: doc.file_name,
        filePath: doc.file_path,
        mimeType: doc.mime_type,
        fileSizeBytes: doc.file_size_bytes,
        status: doc.status,
        createdAt: doc.created_at,
        signedUrl: signed?.signedUrl ?? null,
      };
    })
  );

  return {
    queue,
    counts,
    selectedDetail: {
      entityType: 'vendor',
      entityId: vend.id,
      displayName: vend.business_name,
      slug: vend.slug,
      status: vend.verification_status,
      tagline: vend.tagline,
      description: vend.description,
      division: vend.division,
      district: vend.district,
      address: vend.address,
      serviceAreas: vend.service_areas,
      tradeLicenseOrNid: vend.nid_or_trade_license_no,
      tinNo: vend.tin_no,
      establishedYear: null,
      teamSize: null,
      primaryCategoryNameEn: categoryRes.data?.name_en ?? null,
      primaryCategoryNameBn: categoryRes.data?.name_bn ?? null,
      ownerFullName: ownerRes.data?.full_name ?? null,
      ownerEmail: ownerRes.data?.email ?? null,
      ownerPhone: ownerRes.data?.phone ?? null,
      submittedAt: vend.updated_at,
      documents: signedDocs,
    },
  };
}

export async function getAdminPendingKycCount(): Promise<number> {
  const supabase = await createServerSupabase();
  const [compCountRes, vendCountRes] = await Promise.all([
    supabase
      .from('companies')
      .select('id', { count: 'exact', head: true })
      .in('verification_status', ['pending', 'under_review'])
      .is('deleted_at', null),
    supabase
      .from('vendors')
      .select('id', { count: 'exact', head: true })
      .in('verification_status', ['pending', 'under_review'])
      .is('deleted_at', null),
  ]);

  return (compCountRes.count ?? 0) + (vendCountRes.count ?? 0);
}
