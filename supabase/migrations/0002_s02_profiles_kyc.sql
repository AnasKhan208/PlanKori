-- ============================================================================
-- PlanKori — Slice S2 Migration: Role Profiles, Safe Public Views & KYC Upload
-- File: supabase/migrations/0002_s02_profiles_kyc.sql
-- Prerequisite: 0001_s01_auth_profiles.sql already applied
-- Target: Hosted Supabase PostgreSQL 15+ (Apply via Supabase SQL Editor)
-- Decisions Applied:
--   D1: Private base-table SELECT on companies/vendors + safe public_companies
--       and public_vendors views (fixes public KYC/PII column leak).
--   D2: Strict column guards (including rejection_reason & deleted_at, no direct
--       owner status change) + submit_verification_for_review() RPC.
--   D3: Atomic admin_review_verification() RPC with audit_logs entry.
--   D4: Storage buckets (avatars, portfolio-media, verification-docs) + strict
--       role/folder policies (admin-only DELETE on verification-docs).
--   D5: Updated handle_new_auth_user() with non-ASCII/Bangla slug fallback +
--       idempotent backfill for S1 company/vendor accounts.
-- ============================================================================

-- 1. S2 ENUMERATED TYPES
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'verification_status') THEN
    CREATE TYPE public.verification_status AS ENUM (
      'unsubmitted',
      'pending',
      'under_review',
      'verified',
      'rejected',
      'suspended'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'document_type') THEN
    CREATE TYPE public.document_type AS ENUM (
      'nid_front',
      'nid_back',
      'trade_license',
      'tin_certificate',
      'portfolio_proof',
      'other'
    );
  END IF;
END;
$$;

-- 2. S2 TABLES
CREATE TABLE IF NOT EXISTS public.vendor_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name_en text NOT NULL,
  name_bn text NOT NULL,
  description_en text,
  icon_name text DEFAULT 'briefcase',
  display_order int NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  company_name text NOT NULL,
  slug text NOT NULL UNIQUE,
  tagline text,
  description text,
  logo_url text,
  cover_url text,
  established_year int CHECK (established_year IS NULL OR (established_year >= 1971 AND established_year <= 2100)),
  team_size int CHECK (team_size IS NULL OR team_size > 0),
  division text,
  district text,
  address text,
  service_areas text[] NOT NULL DEFAULT '{}',
  portfolio_images text[] NOT NULL DEFAULT '{}',
  trade_license_no text,
  tin_no text,
  verification_status public.verification_status NOT NULL DEFAULT 'unsubmitted',
  verified_at timestamptz,
  verified_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  rejection_reason text,
  is_featured boolean NOT NULL DEFAULT false,
  avg_rating numeric(3, 2) NOT NULL DEFAULT 0.00 CHECK (avg_rating >= 0 AND avg_rating <= 5),
  review_count int NOT NULL DEFAULT 0 CHECK (review_count >= 0),
  completed_events_count int NOT NULL DEFAULT 0 CHECK (completed_events_count >= 0),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.vendors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  business_name text NOT NULL,
  slug text NOT NULL UNIQUE,
  primary_category_id uuid REFERENCES public.vendor_categories(id) ON DELETE SET NULL,
  tagline text,
  description text,
  logo_url text,
  cover_url text,
  division text,
  district text,
  address text,
  service_areas text[] NOT NULL DEFAULT '{}',
  nid_or_trade_license_no text,
  tin_no text,
  verification_status public.verification_status NOT NULL DEFAULT 'unsubmitted',
  verified_at timestamptz,
  verified_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  rejection_reason text,
  is_featured boolean NOT NULL DEFAULT false,
  avg_rating numeric(3, 2) NOT NULL DEFAULT 0.00 CHECK (avg_rating >= 0 AND avg_rating <= 5),
  review_count int NOT NULL DEFAULT 0 CHECK (review_count >= 0),
  completed_bookings_count int NOT NULL DEFAULT 0 CHECK (completed_bookings_count >= 0),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.verification_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE,
  vendor_id uuid REFERENCES public.vendors(id) ON DELETE CASCADE,
  doc_type public.document_type NOT NULL,
  file_path text NOT NULL,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  file_size_bytes int NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 5242880),
  status public.verification_status NOT NULL DEFAULT 'pending',
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  rejection_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_verif_doc_single_entity CHECK (
    (company_id IS NOT NULL)::int + (vendor_id IS NOT NULL)::int = 1
  )
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role text,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  old_values jsonb,
  new_values jsonb,
  ip_address inet,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 3. SEED 7 CANONICAL VENDOR CATEGORIES
INSERT INTO public.vendor_categories (slug, name_en, name_bn, icon_name, display_order) VALUES
  ('catering', 'Catering & Bawarchi', 'ক্যাটারিং ও বাবুর্চি', 'utensils', 1),
  ('decoration-stage', 'Stage & Floral Decoration', 'স্টেজ ও ফ্লোরাল ডেকোরেশন', 'flower-2', 2),
  ('venue-convention', 'Convention Hall & Venue', 'কনভেনশন হল ও ভেন্যু', 'landmark', 3),
  ('photography-cinema', 'Photography & Cinematography', 'ফটোগ্রাফি ও সিনেমাটোগ্রাফি', 'camera', 4),
  ('sound-lighting', 'Sound, LED & Lighting', 'সাউন্ড, এলইডি ও লাইটিং', 'speaker', 5),
  ('transport-fleet', 'Wedding Cars & Guest Transport', 'গাড়ি ও অতিথি পরিবহন', 'car', 6),
  ('makeup-mehendi', 'Bridal Makeup & Mehendi Artist', 'ব্রাইডাল মেকআপ ও মেহেদি', 'palette', 7)
ON CONFLICT (slug) DO NOTHING;

-- 4. INDEXES (Search, Trigram, Case-Insensitive Slug Uniqueness & Lookups)
CREATE UNIQUE INDEX IF NOT EXISTS idx_companies_slug_lower
  ON public.companies (lower(slug));

CREATE UNIQUE INDEX IF NOT EXISTS idx_vendors_slug_lower
  ON public.vendors (lower(slug));

CREATE INDEX IF NOT EXISTS idx_companies_search
  ON public.companies (verification_status, is_featured DESC, avg_rating DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_companies_name_trgm
  ON public.companies USING gin (company_name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_companies_division
  ON public.companies (division, district)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_vendors_search
  ON public.vendors (verification_status, primary_category_id, is_featured DESC, avg_rating DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_vendors_name_trgm
  ON public.vendors USING gin (business_name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_vendors_division
  ON public.vendors (division, district)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_verification_docs_company_type
  ON public.verification_documents (company_id, doc_type, created_at DESC)
  WHERE company_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_verification_docs_vendor_type
  ON public.verification_documents (vendor_id, doc_type, created_at DESC)
  WHERE vendor_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_audit_logs_entity
  ON public.audit_logs (entity_type, entity_id, created_at DESC);

-- 5. ATTACH updated_at TRIGGERS
DROP TRIGGER IF EXISTS trg_companies_updated_at ON public.companies;
CREATE TRIGGER trg_companies_updated_at
  BEFORE UPDATE ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_vendors_updated_at ON public.vendors;
CREATE TRIGGER trg_vendors_updated_at
  BEFORE UPDATE ON public.vendors
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_verification_documents_updated_at ON public.verification_documents;
CREATE TRIGGER trg_verification_documents_updated_at
  BEFORE UPDATE ON public.verification_documents
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 6. RLS HELPER FUNCTIONS
CREATE OR REPLACE FUNCTION public.current_company_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM public.companies WHERE owner_id = auth.uid() AND deleted_at IS NULL LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_vendor_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM public.vendors WHERE owner_id = auth.uid() AND deleted_at IS NULL LIMIT 1;
$$;

-- 7. SLUG HELPER, UPDATED handle_new_auth_user() & S1 BACKFILL (Decision D5)
CREATE OR REPLACE FUNCTION public.build_provider_slug(
  p_name text,
  p_fallback_prefix text,
  p_user_id uuid
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_cleaned text;
  v_suffix text;
BEGIN
  v_cleaned := btrim(lower(regexp_replace(COALESCE(p_name, ''), '[^a-zA-Z0-9]+', '-', 'g')), '-');
  IF v_cleaned = '' OR v_cleaned !~ '[a-z]' THEN
    v_cleaned := lower(COALESCE(NULLIF(btrim(p_fallback_prefix), ''), 'provider'));
  END IF;
  v_cleaned := btrim(left(v_cleaned, 53), '-');
  v_suffix := lower(substr(replace(p_user_id::text, '-', ''), 1, 6));
  RETURN v_cleaned || '-' || v_suffix;
END;
$$;

REVOKE ALL ON FUNCTION public.build_provider_slug(text, text, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_raw_role text;
  v_role public.user_role;
  v_full_name text;
  v_entity_name text;
  v_locale text;
  v_slug text;
  v_free_plan_id uuid;
BEGIN
  v_raw_role := COALESCE(NEW.raw_user_meta_data ->> 'role', 'host');
  IF v_raw_role NOT IN ('host', 'company', 'vendor') THEN
    v_role := 'host';
  ELSE
    v_role := v_raw_role::public.user_role;
  END IF;

  v_full_name := COALESCE(
    NULLIF(btrim(NEW.raw_user_meta_data ->> 'full_name'), ''),
    split_part(COALESCE(NEW.email, 'user'), '@', 1)
  );
  v_locale := COALESCE(NULLIF(NEW.raw_user_meta_data ->> 'preferred_locale', ''), 'en');
  IF v_locale NOT IN ('en', 'bn') THEN
    v_locale := 'en';
  END IF;

  INSERT INTO public.profiles (id, role, full_name, email, preferred_locale)
  VALUES (NEW.id, v_role, v_full_name, COALESCE(NEW.email, ''), v_locale);

  IF v_role = 'company' THEN
    v_entity_name := COALESCE(NULLIF(btrim(NEW.raw_user_meta_data ->> 'business_name'), ''), v_full_name);
    v_slug := public.build_provider_slug(v_entity_name, 'company', NEW.id);

    INSERT INTO public.companies (owner_id, company_name, slug)
    VALUES (NEW.id, v_entity_name, v_slug)
    ON CONFLICT (owner_id) DO NOTHING;
  ELSIF v_role = 'vendor' THEN
    v_entity_name := COALESCE(NULLIF(btrim(NEW.raw_user_meta_data ->> 'business_name'), ''), v_full_name);
    v_slug := public.build_provider_slug(v_entity_name, 'vendor', NEW.id);

    INSERT INTO public.vendors (owner_id, business_name, slug)
    VALUES (NEW.id, v_entity_name, v_slug)
    ON CONFLICT (owner_id) DO NOTHING;
  END IF;

  SELECT id INTO v_free_plan_id
  FROM public.subscription_plans
  WHERE target_role = v_role AND tier = 'free' AND is_active = true
  LIMIT 1;

  IF v_free_plan_id IS NOT NULL THEN
    INSERT INTO public.subscriptions (
      subscriber_id, plan_id, billing_cycle, status, current_period_start, current_period_end
    )
    VALUES (NEW.id, v_free_plan_id, 'monthly', 'active', now(), now() + interval '100 years');
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;

-- Backfill missing 1:1 companies and vendors stub rows for existing S1 accounts (idempotent)
INSERT INTO public.companies (owner_id, company_name, slug)
SELECT
  p.id,
  COALESCE(NULLIF(btrim(u.raw_user_meta_data ->> 'business_name'), ''), p.full_name),
  public.build_provider_slug(
    COALESCE(NULLIF(btrim(u.raw_user_meta_data ->> 'business_name'), ''), p.full_name),
    'company',
    p.id
  )
FROM public.profiles p
LEFT JOIN auth.users u ON u.id = p.id
WHERE p.role = 'company'
  AND NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.owner_id = p.id)
ON CONFLICT (owner_id) DO NOTHING;

INSERT INTO public.vendors (owner_id, business_name, slug)
SELECT
  p.id,
  COALESCE(NULLIF(btrim(u.raw_user_meta_data ->> 'business_name'), ''), p.full_name),
  public.build_provider_slug(
    COALESCE(NULLIF(btrim(u.raw_user_meta_data ->> 'business_name'), ''), p.full_name),
    'vendor',
    p.id
  )
FROM public.profiles p
LEFT JOIN auth.users u ON u.id = p.id
WHERE p.role = 'vendor'
  AND NOT EXISTS (SELECT 1 FROM public.vendors v WHERE v.owner_id = p.id)
ON CONFLICT (owner_id) DO NOTHING;

-- 8. STRICT COLUMN-PROTECTION GUARD TRIGGERS (Decision D2)
-- Executed as SECURITY INVOKER so direct client queries (current_user IN ('authenticated', 'anon'))
-- are strictly blocked unless public.is_admin() is true, while trusted SECURITY DEFINER RPCs
-- (submit_verification_for_review, admin_review_verification, future refresh_entity_ratings)
-- execute under the migration owner role and perform validated state transitions safely.
CREATE OR REPLACE FUNCTION public.protect_company_sensitive_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') AND NOT public.is_admin() THEN
    IF NEW.owner_id IS DISTINCT FROM OLD.owner_id
       OR NEW.verification_status IS DISTINCT FROM OLD.verification_status
       OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
       OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
       OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
       OR NEW.is_featured IS DISTINCT FROM OLD.is_featured
       OR NEW.avg_rating IS DISTINCT FROM OLD.avg_rating
       OR NEW.review_count IS DISTINCT FROM OLD.review_count
       OR NEW.completed_events_count IS DISTINCT FROM OLD.completed_events_count
       OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
      RAISE EXCEPTION 'Protected company columns cannot be modified by non-admin';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_company_sensitive_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_companies_columns ON public.companies;
CREATE TRIGGER trg_protect_companies_columns
  BEFORE UPDATE ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.protect_company_sensitive_columns();

CREATE OR REPLACE FUNCTION public.protect_vendor_sensitive_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') AND NOT public.is_admin() THEN
    IF NEW.owner_id IS DISTINCT FROM OLD.owner_id
       OR NEW.verification_status IS DISTINCT FROM OLD.verification_status
       OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
       OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
       OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
       OR NEW.is_featured IS DISTINCT FROM OLD.is_featured
       OR NEW.avg_rating IS DISTINCT FROM OLD.avg_rating
       OR NEW.review_count IS DISTINCT FROM OLD.review_count
       OR NEW.completed_bookings_count IS DISTINCT FROM OLD.completed_bookings_count
       OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
      RAISE EXCEPTION 'Protected vendor columns cannot be modified by non-admin';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_vendor_sensitive_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_vendors_columns ON public.vendors;
CREATE TRIGGER trg_protect_vendors_columns
  BEFORE UPDATE ON public.vendors
  FOR EACH ROW EXECUTE FUNCTION public.protect_vendor_sensitive_columns();

-- 9. ENABLE ROW LEVEL SECURITY & POLICIES (Decision D1)
ALTER TABLE public.vendor_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Vendor Categories
DROP POLICY IF EXISTS "vendor_categories_select" ON public.vendor_categories;
CREATE POLICY "vendor_categories_select" ON public.vendor_categories
  FOR SELECT USING (is_active = true OR public.is_admin());

DROP POLICY IF EXISTS "vendor_categories_admin_all" ON public.vendor_categories;
CREATE POLICY "vendor_categories_admin_all" ON public.vendor_categories
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Companies (Decision D1: base table SELECT restricted strictly to owner or admin)
DROP POLICY IF EXISTS "companies_select" ON public.companies;
CREATE POLICY "companies_select" ON public.companies
  FOR SELECT USING (
    owner_id = auth.uid()
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "companies_update" ON public.companies;
CREATE POLICY "companies_update" ON public.companies
  FOR UPDATE USING (owner_id = auth.uid() OR public.is_admin())
  WITH CHECK (owner_id = auth.uid() OR public.is_admin());

-- Vendors (Decision D1: base table SELECT restricted strictly to owner or admin)
DROP POLICY IF EXISTS "vendors_select" ON public.vendors;
CREATE POLICY "vendors_select" ON public.vendors
  FOR SELECT USING (
    owner_id = auth.uid()
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "vendors_update" ON public.vendors;
CREATE POLICY "vendors_update" ON public.vendors
  FOR UPDATE USING (owner_id = auth.uid() OR public.is_admin())
  WITH CHECK (owner_id = auth.uid() OR public.is_admin());

-- Verification Documents
DROP POLICY IF EXISTS "verification_docs_select" ON public.verification_documents;
CREATE POLICY "verification_docs_select" ON public.verification_documents
  FOR SELECT USING (owner_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "verification_docs_insert" ON public.verification_documents;
CREATE POLICY "verification_docs_insert" ON public.verification_documents
  FOR INSERT WITH CHECK (
    owner_id = auth.uid()
    AND (
      (company_id IS NOT NULL AND company_id = public.current_company_id())
      OR (vendor_id IS NOT NULL AND vendor_id = public.current_vendor_id())
    )
  );

DROP POLICY IF EXISTS "verification_docs_update_admin" ON public.verification_documents;
CREATE POLICY "verification_docs_update_admin" ON public.verification_documents
  FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "verification_docs_delete" ON public.verification_documents;
CREATE POLICY "verification_docs_delete" ON public.verification_documents
  FOR DELETE USING ((owner_id = auth.uid() AND status = 'pending') OR public.is_admin());

-- Audit Logs (Admin SELECT only; append-only via SECURITY DEFINER RPCs)
DROP POLICY IF EXISTS "audit_logs_select_admin" ON public.audit_logs;
CREATE POLICY "audit_logs_select_admin" ON public.audit_logs
  FOR SELECT USING (public.is_admin());

-- 10. PUBLIC SAFE DIRECTORY VIEWS (Decision D1)
-- Views intentionally run with definer ownership + security_barrier = true so anon and
-- authenticated callers can browse ONLY verified, non-deleted providers and ONLY safe columns
-- while sensitive columns (owner_id, address, trade_license_no, tin_no, nid_or_trade_license_no,
-- rejection_reason) remain completely unreachable.
CREATE OR REPLACE VIEW public.public_companies
WITH (security_barrier = true)
AS
SELECT
  id,
  company_name,
  slug,
  tagline,
  description,
  logo_url,
  cover_url,
  established_year,
  team_size,
  division,
  district,
  service_areas,
  portfolio_images,
  avg_rating,
  review_count,
  completed_events_count,
  is_featured,
  verified_at
FROM public.companies
WHERE verification_status = 'verified'
  AND deleted_at IS NULL;

CREATE OR REPLACE VIEW public.public_vendors
WITH (security_barrier = true)
AS
SELECT
  id,
  business_name,
  slug,
  primary_category_id,
  tagline,
  description,
  logo_url,
  cover_url,
  division,
  district,
  service_areas,
  avg_rating,
  review_count,
  completed_bookings_count,
  is_featured,
  verified_at
FROM public.vendors
WHERE verification_status = 'verified'
  AND deleted_at IS NULL;

REVOKE ALL ON public.public_companies FROM PUBLIC;
GRANT SELECT ON public.public_companies TO anon, authenticated, service_role;

REVOKE ALL ON public.public_vendors FROM PUBLIC;
GRANT SELECT ON public.public_vendors TO anon, authenticated, service_role;

-- 11. KYC SUBMISSION & ADMIN REVIEW SECURITY DEFINER RPCs (Decisions D2 & D3)
CREATE OR REPLACE FUNCTION public.submit_verification_for_review()
RETURNS public.verification_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_entity_id uuid;
  v_status public.verification_status;
  v_required_types public.document_type[];
  v_req_type public.document_type;
  v_has_doc boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role NOT IN ('company', 'vendor') THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active company or vendor accounts may submit verification'
      USING ERRCODE = '42501';
  END IF;

  IF v_role = 'company' THEN
    SELECT id, verification_status
    INTO v_entity_id, v_status
    FROM public.companies
    WHERE owner_id = v_uid AND deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Company profile not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_status NOT IN ('unsubmitted', 'rejected') THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Verification can only be submitted when unsubmitted or rejected'
        USING ERRCODE = '22023';
    END IF;

    v_required_types := ARRAY['nid_front', 'nid_back', 'trade_license']::public.document_type[];
    FOREACH v_req_type IN ARRAY v_required_types LOOP
      SELECT EXISTS (
        SELECT 1
        FROM public.verification_documents vd
        WHERE vd.company_id = v_entity_id
          AND vd.owner_id = v_uid
          AND vd.doc_type = v_req_type
      ) INTO v_has_doc;

      IF NOT v_has_doc THEN
        RAISE EXCEPTION 'VALIDATION_ERROR: Missing required document type %', v_req_type
          USING ERRCODE = '22023';
      END IF;
    END LOOP;

    -- Ensure the newest row of each uploaded document type is queued as pending for this review cycle
    UPDATE public.verification_documents vd
    SET
      status = 'pending',
      reviewed_by = NULL,
      reviewed_at = NULL,
      rejection_reason = NULL
    WHERE vd.id IN (
      SELECT DISTINCT ON (doc_type) id
      FROM public.verification_documents
      WHERE company_id = v_entity_id AND owner_id = v_uid
      ORDER BY doc_type, created_at DESC, id DESC
    )
    AND vd.status <> 'pending';

    UPDATE public.companies
    SET
      verification_status = 'pending',
      rejection_reason = NULL
    WHERE id = v_entity_id;
  ELSE
    SELECT id, verification_status
    INTO v_entity_id, v_status
    FROM public.vendors
    WHERE owner_id = v_uid AND deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Vendor profile not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_status NOT IN ('unsubmitted', 'rejected') THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Verification can only be submitted when unsubmitted or rejected'
        USING ERRCODE = '22023';
    END IF;

    v_required_types := ARRAY['nid_front', 'nid_back']::public.document_type[];
    FOREACH v_req_type IN ARRAY v_required_types LOOP
      SELECT EXISTS (
        SELECT 1
        FROM public.verification_documents vd
        WHERE vd.vendor_id = v_entity_id
          AND vd.owner_id = v_uid
          AND vd.doc_type = v_req_type
      ) INTO v_has_doc;

      IF NOT v_has_doc THEN
        RAISE EXCEPTION 'VALIDATION_ERROR: Missing required document type %', v_req_type
          USING ERRCODE = '22023';
      END IF;
    END LOOP;

    UPDATE public.verification_documents vd
    SET
      status = 'pending',
      reviewed_by = NULL,
      reviewed_at = NULL,
      rejection_reason = NULL
    WHERE vd.id IN (
      SELECT DISTINCT ON (doc_type) id
      FROM public.verification_documents
      WHERE vendor_id = v_entity_id AND owner_id = v_uid
      ORDER BY doc_type, created_at DESC, id DESC
    )
    AND vd.status <> 'pending';

    UPDATE public.vendors
    SET
      verification_status = 'pending',
      rejection_reason = NULL
    WHERE id = v_entity_id;
  END IF;

  RETURN 'pending'::public.verification_status;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_verification_for_review() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_verification_for_review() TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_review_verification(
  p_target_type text,
  p_target_id uuid,
  p_decision text,
  p_reason text DEFAULT NULL
)
RETURNS public.verification_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_now timestamptz := now();
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_decision public.verification_status;
  v_old_status public.verification_status;
  v_old_verified_at timestamptz;
  v_old_verified_by uuid;
  v_old_rejection_reason text;
  v_new_verified_at timestamptz;
  v_new_verified_by uuid;
  v_new_rejection_reason text;
BEGIN
  IF v_admin_id IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: Admin privileges required' USING ERRCODE = '42501';
  END IF;

  IF p_target_type NOT IN ('company', 'vendor') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_target_type must be company or vendor' USING ERRCODE = '22023';
  END IF;

  IF p_decision NOT IN ('verified', 'rejected') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_decision must be verified or rejected' USING ERRCODE = '22023';
  END IF;

  IF p_decision = 'rejected' AND v_reason IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Rejection reason is required' USING ERRCODE = '22023';
  END IF;

  v_decision := p_decision::public.verification_status;
  v_new_verified_at := CASE WHEN v_decision = 'verified' THEN v_now ELSE NULL END;
  v_new_verified_by := CASE WHEN v_decision = 'verified' THEN v_admin_id ELSE NULL END;
  v_new_rejection_reason := CASE WHEN v_decision = 'rejected' THEN v_reason ELSE NULL END;

  IF p_target_type = 'company' THEN
    SELECT verification_status, verified_at, verified_by, rejection_reason
    INTO v_old_status, v_old_verified_at, v_old_verified_by, v_old_rejection_reason
    FROM public.companies
    WHERE id = p_target_id AND deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Company not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_old_status NOT IN ('pending', 'under_review') THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Target company must be pending or under_review'
        USING ERRCODE = '22023';
    END IF;

    UPDATE public.companies
    SET
      verification_status = v_decision,
      verified_at = v_new_verified_at,
      verified_by = v_new_verified_by,
      rejection_reason = v_new_rejection_reason
    WHERE id = p_target_id;

    UPDATE public.verification_documents vd
    SET
      status = v_decision,
      reviewed_by = v_admin_id,
      reviewed_at = v_now,
      rejection_reason = v_new_rejection_reason
    WHERE vd.company_id = p_target_id
      AND (
        vd.status IN ('pending', 'under_review')
        OR vd.id IN (
          SELECT DISTINCT ON (doc_type) id
          FROM public.verification_documents
          WHERE company_id = p_target_id
          ORDER BY doc_type, created_at DESC, id DESC
        )
      );
  ELSE
    SELECT verification_status, verified_at, verified_by, rejection_reason
    INTO v_old_status, v_old_verified_at, v_old_verified_by, v_old_rejection_reason
    FROM public.vendors
    WHERE id = p_target_id AND deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Vendor not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_old_status NOT IN ('pending', 'under_review') THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Target vendor must be pending or under_review'
        USING ERRCODE = '22023';
    END IF;

    UPDATE public.vendors
    SET
      verification_status = v_decision,
      verified_at = v_new_verified_at,
      verified_by = v_new_verified_by,
      rejection_reason = v_new_rejection_reason
    WHERE id = p_target_id;

    UPDATE public.verification_documents vd
    SET
      status = v_decision,
      reviewed_by = v_admin_id,
      reviewed_at = v_now,
      rejection_reason = v_new_rejection_reason
    WHERE vd.vendor_id = p_target_id
      AND (
        vd.status IN ('pending', 'under_review')
        OR vd.id IN (
          SELECT DISTINCT ON (doc_type) id
          FROM public.verification_documents
          WHERE vendor_id = p_target_id
          ORDER BY doc_type, created_at DESC, id DESC
        )
      );
  END IF;

  INSERT INTO public.audit_logs (
    actor_id,
    actor_role,
    action,
    entity_type,
    entity_id,
    old_values,
    new_values
  )
  VALUES (
    v_admin_id,
    'admin',
    CASE WHEN v_decision = 'verified' THEN 'verification_approved' ELSE 'verification_rejected' END,
    p_target_type,
    p_target_id,
    jsonb_build_object(
      'verification_status', v_old_status,
      'verified_at', v_old_verified_at,
      'verified_by', v_old_verified_by,
      'rejection_reason', v_old_rejection_reason
    ),
    jsonb_build_object(
      'verification_status', v_decision,
      'verified_at', v_new_verified_at,
      'verified_by', v_new_verified_by,
      'rejection_reason', v_new_rejection_reason
    )
  );

  RETURN v_decision;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_review_verification(text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_review_verification(text, uuid, text, text) TO authenticated;

-- 12. STORAGE BUCKETS & POLICIES (Decision D4: S2 Buckets Only)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('avatars', 'avatars', true, 1048576, ARRAY['image/webp', 'image/jpeg', 'image/png']),
  ('portfolio-media', 'portfolio-media', true, 2097152, ARRAY['image/webp', 'image/jpeg', 'image/png']),
  ('verification-docs', 'verification-docs', false, 5242880, ARRAY['image/webp', 'image/jpeg', 'image/png', 'application/pdf'])
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Clean up any pre-existing combined policies before creating exact D4 policies
DROP POLICY IF EXISTS "storage_public_read_avatars_portfolio" ON storage.objects;
DROP POLICY IF EXISTS "storage_owner_write_avatars_portfolio" ON storage.objects;
DROP POLICY IF EXISTS "storage_avatars_insert" ON storage.objects;
DROP POLICY IF EXISTS "storage_portfolio_media_insert" ON storage.objects;
DROP POLICY IF EXISTS "storage_owner_delete_avatars_portfolio" ON storage.objects;
DROP POLICY IF EXISTS "storage_verification_docs_read" ON storage.objects;
DROP POLICY IF EXISTS "storage_verification_docs_write" ON storage.objects;
DROP POLICY IF EXISTS "storage_verification_docs_insert" ON storage.objects;
DROP POLICY IF EXISTS "storage_verification_docs_delete_admin" ON storage.objects;

-- Public Read: avatars & portfolio-media
CREATE POLICY "storage_public_read_avatars_portfolio" ON storage.objects
  FOR SELECT USING (bucket_id IN ('avatars', 'portfolio-media'));

-- Avatars INSERT: any authenticated user into own {auth.uid()}/ folder
CREATE POLICY "storage_avatars_insert" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'avatars'
    AND auth.uid() IS NOT NULL
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- Portfolio Media INSERT: only company or vendor into own {auth.uid()}/ folder
CREATE POLICY "storage_portfolio_media_insert" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'portfolio-media'
    AND public.current_user_role() IN ('company', 'vendor')
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- Avatars & Portfolio Media DELETE: owner folder or admin
CREATE POLICY "storage_owner_delete_avatars_portfolio" ON storage.objects
  FOR DELETE USING (
    bucket_id IN ('avatars', 'portfolio-media')
    AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin())
  );

-- Verification Docs SELECT: owner folder or admin ONLY
CREATE POLICY "storage_verification_docs_read" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'verification-docs'
    AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin())
  );

-- Verification Docs INSERT: company or vendor into own {auth.uid()}/ folder
CREATE POLICY "storage_verification_docs_insert" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'verification-docs'
    AND public.current_user_role() IN ('company', 'vendor')
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- Verification Docs DELETE: admin ONLY (no owner delete per Decision D4)
CREATE POLICY "storage_verification_docs_delete_admin" ON storage.objects
  FOR DELETE USING (
    bucket_id = 'verification-docs'
    AND public.is_admin()
  );
