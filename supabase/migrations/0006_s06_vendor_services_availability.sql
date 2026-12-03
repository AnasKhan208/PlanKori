-- ============================================================================
-- PlanKori — Slice S6 Migration: Vendor Services, Availability Calendar & Directory
-- File: supabase/migrations/0006_s06_vendor_services_availability.sql
-- Prerequisite: 0001..0005 migrations applied
-- Target: Hosted Supabase PostgreSQL 15+ (Apply via Supabase SQL Editor)
-- Decisions Applied:
--   D1:  REVOKE ALL on vendor_services & vendor_availability; GRANT SELECT on
--        vendor_services (anon/authenticated); column-scoped INSERT/UPDATE on
--        vendor_services content columns only (no DELETE); is_active defaults
--        to false; set_vendor_service_active & archive_vendor_service RPCs;
--        policies block suspended/deleted vendors.
--   D2:  Authoritative BEFORE INSERT/UPDATE trigger & CHECK constraints on
--        vendor_services (title 3..120, description 20..3000, inclusions <=20 of
--        1..200 chars, base_price <= 99999999.99, max 30 non-deleted services,
--        portfolio_images own folder + plan cap 4/6/10).
--   D3:  Zero client write privileges on vendor_availability; all writes via
--        set_vendor_availability(p_dates, p_status, p_note) RPC protecting
--        'booked' rows atomically; booking_id plain nullable uuid until S8.
--   D4:  vendor_availability base table SELECT restricted to owner & admin;
--        safe public.public_vendor_availability view (today..+365d Dhaka,
--        verified non-deleted vendors, never exposes note/booking_id).
--   D5:  search_public_vendors() STABLE SECURITY DEFINER RPC for filtered
--        public vendor directory with date availability exclusion.
-- ============================================================================

-- 1. S6 ENUMERATED TYPES
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'pricing_unit') THEN
    CREATE TYPE public.pricing_unit AS ENUM (
      'per_event',
      'per_day',
      'per_plate',
      'per_hour',
      'custom'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'availability_status') THEN
    CREATE TYPE public.availability_status AS ENUM (
      'available',
      'tentative',
      'booked',
      'blocked'
    );
  END IF;
END;
$$;

-- 2. VENDOR SERVICES & AVAILABILITY TABLES (D1, D2, D3)
CREATE TABLE IF NOT EXISTS public.vendor_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES public.vendor_categories(id),
  title text NOT NULL,
  description text NOT NULL,
  pricing_unit public.pricing_unit NOT NULL DEFAULT 'per_event',
  base_price numeric(12, 2) NOT NULL,
  min_order_qty int NOT NULL DEFAULT 1,
  max_capacity int,
  inclusions text[] NOT NULL DEFAULT '{}',
  portfolio_images text[] NOT NULL DEFAULT '{}',
  is_active boolean NOT NULL DEFAULT false,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_vendor_services_title_len
    CHECK (char_length(btrim(title)) BETWEEN 3 AND 120),
  CONSTRAINT chk_vendor_services_desc_len
    CHECK (char_length(btrim(description)) BETWEEN 20 AND 3000),
  CONSTRAINT chk_vendor_services_base_price
    CHECK (base_price >= 0 AND base_price <= 99999999.99),
  CONSTRAINT chk_vendor_services_min_order_qty
    CHECK (min_order_qty > 0),
  CONSTRAINT chk_vendor_services_max_capacity
    CHECK (max_capacity IS NULL OR max_capacity >= min_order_qty),
  CONSTRAINT chk_vendor_services_inclusions_len
    CHECK (coalesce(array_length(inclusions, 1), 0) <= 20)
);

-- Ensure default is false even if table existed prior to migration
ALTER TABLE public.vendor_services
  ALTER COLUMN is_active SET DEFAULT false;

CREATE TABLE IF NOT EXISTS public.vendor_availability (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  available_date date NOT NULL,
  status public.availability_status NOT NULL DEFAULT 'available',
  booking_id uuid, -- Plain nullable uuid until S8 adds bookings FK
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (vendor_id, available_date),
  CONSTRAINT chk_vendor_availability_note_len
    CHECK (note IS NULL OR char_length(note) <= 300)
);

-- 3. INDEXES & updated_at TRIGGERS
CREATE INDEX IF NOT EXISTS idx_vendor_services_active
  ON public.vendor_services (vendor_id, category_id, base_price)
  WHERE is_active = true AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_vendor_services_vendor
  ON public.vendor_services (vendor_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_vendor_services_title_trgm
  ON public.vendor_services USING gin (title gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_vendor_avail_lookup
  ON public.vendor_availability (vendor_id, available_date, status);

DROP TRIGGER IF EXISTS trg_vendor_services_updated_at ON public.vendor_services;
CREATE TRIGGER trg_vendor_services_updated_at
  BEFORE UPDATE ON public.vendor_services
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_vendor_availability_updated_at ON public.vendor_availability;
CREATE TRIGGER trg_vendor_availability_updated_at
  BEFORE UPDATE ON public.vendor_availability
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. BEFORE INSERT / UPDATE INTEGRITY TRIGGER ON vendor_services (D1, D2, D7)
CREATE OR REPLACE FUNCTION public.enforce_vendor_services_rules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_vendor public.vendors%ROWTYPE;
  v_owner_str text;
  v_max_images int;
  v_non_deleted_count int;
  v_clean_inclusions text[] := '{}';
  v_item text;
  v_trimmed_item text;
  v_img text;
  v_skip_image_cap boolean := false;
BEGIN
  NEW.title := btrim(COALESCE(NEW.title, ''));
  NEW.description := btrim(COALESCE(NEW.description, ''));

  IF char_length(NEW.title) < 3 OR char_length(NEW.title) > 120 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Service title must be between 3 and 120 characters'
      USING ERRCODE = '22023';
  END IF;

  IF char_length(NEW.description) < 20 OR char_length(NEW.description) > 3000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Service description must be between 20 and 3000 characters'
      USING ERRCODE = '22023';
  END IF;

  IF NEW.base_price IS NULL OR NEW.base_price < 0 OR NEW.base_price > 99999999.99 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Base price must be between 0 and 99999999.99 BDT'
      USING ERRCODE = '22023';
  END IF;

  IF NEW.min_order_qty IS NULL OR NEW.min_order_qty < 1 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Minimum order quantity must be at least 1'
      USING ERRCODE = '22023';
  END IF;

  IF NEW.max_capacity IS NOT NULL AND NEW.max_capacity < NEW.min_order_qty THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Maximum capacity must be at least minimum order quantity'
      USING ERRCODE = '22023';
  END IF;

  IF NEW.inclusions IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Inclusions cannot be null'
      USING ERRCODE = '22023';
  END IF;

  IF coalesce(array_length(NEW.inclusions, 1), 0) > 20 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: At most 20 inclusions are allowed per service'
      USING ERRCODE = '22023';
  END IF;

  FOREACH v_item IN ARRAY NEW.inclusions LOOP
    IF v_item IS NULL THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Inclusion items cannot be null'
        USING ERRCODE = '22023';
    END IF;
    v_trimmed_item := btrim(v_item);
    IF char_length(v_trimmed_item) < 1 OR char_length(v_trimmed_item) > 200 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Each inclusion must be between 1 and 200 characters'
        USING ERRCODE = '22023';
    END IF;
    v_clean_inclusions := array_append(v_clean_inclusions, v_trimmed_item);
  END LOOP;
  NEW.inclusions := v_clean_inclusions;

  IF NEW.portfolio_images IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: portfolio_images cannot be null'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_vendor
  FROM public.vendors
  WHERE id = NEW.vendor_id AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Vendor profile not found or deleted'
      USING ERRCODE = 'P0002';
  END IF;

  IF current_user IN ('authenticated', 'anon') AND NOT public.is_admin() THEN
    IF v_vendor.verification_status = 'suspended' THEN
      RAISE EXCEPTION 'FORBIDDEN: Suspended vendors cannot create or modify services'
        USING ERRCODE = '42501';
    END IF;

    IF TG_OP = 'INSERT' THEN
      IF NEW.is_active <> false OR NEW.deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'FORBIDDEN: Restricted service columns cannot be set directly on insert'
          USING ERRCODE = '42501';
      END IF;
    ELSE
      IF OLD.deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'NOT_FOUND: Archived services cannot be edited'
          USING ERRCODE = 'P0002';
      END IF;
      IF NEW.vendor_id IS DISTINCT FROM OLD.vendor_id
         OR NEW.is_active IS DISTINCT FROM OLD.is_active
         OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
        RAISE EXCEPTION 'FORBIDDEN: Protected service columns cannot be modified directly'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'INSERT' OR NEW.category_id IS DISTINCT FROM OLD.category_id THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.vendor_categories vc
      WHERE vc.id = NEW.category_id AND vc.is_active = true
    ) THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Selected service category is invalid or inactive'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Storage-abuse guard: at most 30 non-deleted services per vendor
  IF (TG_OP = 'INSERT' AND NEW.deleted_at IS NULL)
     OR (TG_OP = 'UPDATE' AND OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL) THEN
    PERFORM pg_advisory_xact_lock(hashtext('vendor_services_limit:' || NEW.vendor_id::text));
    SELECT count(*)::int
    INTO v_non_deleted_count
    FROM public.vendor_services
    WHERE vendor_id = NEW.vendor_id AND deleted_at IS NULL;

    IF v_non_deleted_count >= 30 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Maximum of 30 non-deleted services allowed per vendor'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Allow archiving or deactivating without failing if vendor downgraded plans (D7)
  IF TG_OP = 'UPDATE'
     AND NEW.portfolio_images IS NOT DISTINCT FROM OLD.portfolio_images
     AND (
       (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
       OR (OLD.is_active = true AND NEW.is_active = false)
     ) THEN
    v_skip_image_cap := true;
  END IF;

  IF NOT v_skip_image_cap THEN
    SELECT sp.max_portfolio_images
    INTO v_max_images
    FROM public.subscriptions s
    JOIN public.subscription_plans sp ON sp.id = s.plan_id
    WHERE s.subscriber_id = v_vendor.owner_id
      AND s.status IN ('trialing', 'active', 'past_due')
    LIMIT 1;

    IF NOT FOUND THEN
      SELECT sp.max_portfolio_images
      INTO v_max_images
      FROM public.subscription_plans sp
      WHERE sp.code = 'vendor_free'
      LIMIT 1;
    END IF;

    v_max_images := COALESCE(v_max_images, 4);

    IF coalesce(array_length(NEW.portfolio_images, 1), 0) > v_max_images THEN
      RAISE EXCEPTION 'QUOTA_EXCEEDED: Portfolio images exceed current plan limit of % per service', v_max_images
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Enforce strict portfolio-media/{owner_id}/ ownership on every element
  v_owner_str := lower(v_vendor.owner_id::text);
  FOREACH v_img IN ARRAY NEW.portfolio_images LOOP
    IF v_img IS NULL
       OR v_img = ''
       OR v_img <> btrim(v_img)
       OR position('..' in v_img) > 0
       OR position(chr(92) in v_img) > 0
       OR position('%' in v_img) > 0
       OR position('?' in v_img) > 0
       OR position('#' in v_img) > 0
       OR right(v_img, 1) = '.' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Invalid portfolio image reference'
        USING ERRCODE = '22023';
    END IF;

    IF NOT (
      v_img ~ ('^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/portfolio-media/' || v_owner_str || '/[A-Za-z0-9][A-Za-z0-9._-]{0,140}$')
      OR
      v_img ~ ('^(/storage/v1/object/public)?/portfolio-media/' || v_owner_str || '/[A-Za-z0-9][A-Za-z0-9._-]{0,140}$')
    ) THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Portfolio images must point into your own portfolio-media folder'
        USING ERRCODE = '22023';
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_vendor_services_rules() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_vendor_services_rules ON public.vendor_services;
CREATE TRIGGER trg_enforce_vendor_services_rules
  BEFORE INSERT OR UPDATE ON public.vendor_services
  FOR EACH ROW EXECUTE FUNCTION public.enforce_vendor_services_rules();

-- 5. RLS & NATIVE PRIVILEGES (D1, D3, D4)
ALTER TABLE public.vendor_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendor_availability ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vendor_services_select" ON public.vendor_services;
DROP POLICY IF EXISTS "vendor_services_insert" ON public.vendor_services;
DROP POLICY IF EXISTS "vendor_services_update" ON public.vendor_services;
DROP POLICY IF EXISTS "vendor_services_delete" ON public.vendor_services;

CREATE POLICY "vendor_services_select" ON public.vendor_services
  FOR SELECT USING (
    public.is_admin()
    OR vendor_id = public.current_vendor_id()
    OR (
      is_active = true
      AND deleted_at IS NULL
      AND EXISTS (
        SELECT 1 FROM public.public_vendors pv
        WHERE pv.id = vendor_services.vendor_id
      )
    )
  );

CREATE POLICY "vendor_services_insert" ON public.vendor_services
  FOR INSERT WITH CHECK (
    vendor_id = public.current_vendor_id()
    AND EXISTS (
      SELECT 1 FROM public.vendors v
      WHERE v.id = vendor_services.vendor_id
        AND v.owner_id = auth.uid()
        AND v.deleted_at IS NULL
        AND v.verification_status <> 'suspended'
    )
  );

CREATE POLICY "vendor_services_update" ON public.vendor_services
  FOR UPDATE USING (
    public.is_admin()
    OR (
      vendor_id = public.current_vendor_id()
      AND deleted_at IS NULL
      AND EXISTS (
        SELECT 1 FROM public.vendors v
        WHERE v.id = vendor_services.vendor_id
          AND v.owner_id = auth.uid()
          AND v.deleted_at IS NULL
          AND v.verification_status <> 'suspended'
      )
    )
  )
  WITH CHECK (
    public.is_admin()
    OR (
      vendor_id = public.current_vendor_id()
      AND deleted_at IS NULL
      AND EXISTS (
        SELECT 1 FROM public.vendors v
        WHERE v.id = vendor_services.vendor_id
          AND v.owner_id = auth.uid()
          AND v.deleted_at IS NULL
          AND v.verification_status <> 'suspended'
      )
    )
  );

REVOKE ALL ON TABLE public.vendor_services FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.vendor_services TO anon, authenticated;
GRANT INSERT (
  vendor_id, category_id, title, description, pricing_unit, base_price,
  min_order_qty, max_capacity, inclusions, portfolio_images
) ON TABLE public.vendor_services TO authenticated;
GRANT UPDATE (
  category_id, title, description, pricing_unit, base_price,
  min_order_qty, max_capacity, inclusions, portfolio_images
) ON TABLE public.vendor_services TO authenticated;

-- vendor_availability: base table readable ONLY by owner vendor & admin; ZERO client write privileges
DROP POLICY IF EXISTS "vendor_availability_select" ON public.vendor_availability;
DROP POLICY IF EXISTS "vendor_availability_insert" ON public.vendor_availability;
DROP POLICY IF EXISTS "vendor_availability_update" ON public.vendor_availability;
DROP POLICY IF EXISTS "vendor_availability_delete" ON public.vendor_availability;

CREATE POLICY "vendor_availability_select" ON public.vendor_availability
  FOR SELECT USING (
    public.is_admin()
    OR vendor_id = public.current_vendor_id()
  );

REVOKE ALL ON TABLE public.vendor_availability FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.vendor_availability TO authenticated;

-- 6. SAFE PUBLIC AVAILABILITY VIEW (D4)
-- Owner-rights view exposing strictly vendor_id, available_date, status
-- for verified, non-deleted vendors within [today_dhaka, today_dhaka + 365].
-- Never exposes note, booking_id, or timestamps.
CREATE OR REPLACE VIEW public.public_vendor_availability
WITH (security_barrier = true)
AS
SELECT
  va.vendor_id,
  va.available_date,
  va.status
FROM public.vendor_availability va
JOIN public.vendors v ON v.id = va.vendor_id
WHERE v.verification_status = 'verified'
  AND v.deleted_at IS NULL
  AND va.available_date >= (now() AT TIME ZONE 'Asia/Dhaka')::date
  AND va.available_date <= (now() AT TIME ZONE 'Asia/Dhaka')::date + 365;

REVOKE ALL ON public.public_vendor_availability FROM PUBLIC;
GRANT SELECT ON public.public_vendor_availability TO anon, authenticated, service_role;

-- 7. SECURITY DEFINER SERVICE LIFECYCLE RPCs (D1)
CREATE OR REPLACE FUNCTION public.set_vendor_service_active(
  p_service_id uuid,
  p_active boolean
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_vendor public.vendors%ROWTYPE;
  v_service public.vendor_services%ROWTYPE;
  v_max_active int;
  v_active_count int;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'vendor' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active vendor accounts may manage services'
      USING ERRCODE = '42501';
  END IF;

  IF p_service_id IS NULL OR p_active IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Service ID and target status are required'
      USING ERRCODE = '22023';
  END IF;

  -- Lock vendor row to serialize concurrent activation checks against max_active_services
  SELECT *
  INTO v_vendor
  FROM public.vendors
  WHERE owner_id = v_uid AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN: Vendor profile not found' USING ERRCODE = '42501';
  END IF;

  IF v_vendor.verification_status = 'suspended' THEN
    RAISE EXCEPTION 'FORBIDDEN: Suspended vendors cannot modify service status'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_service
  FROM public.vendor_services
  WHERE id = p_service_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Vendor service not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_service.vendor_id <> v_vendor.id THEN
    RAISE EXCEPTION 'FORBIDDEN: You do not own this service' USING ERRCODE = '42501';
  END IF;

  IF p_active = false THEN
    IF v_service.is_active THEN
      UPDATE public.vendor_services
      SET is_active = false
      WHERE id = p_service_id;
    END IF;
    RETURN false;
  END IF;

  -- Activating
  IF v_service.is_active THEN
    RETURN true;
  END IF;

  SELECT sp.max_active_services
  INTO v_max_active
  FROM public.subscriptions s
  JOIN public.subscription_plans sp ON sp.id = s.plan_id
  WHERE s.subscriber_id = v_uid
    AND s.status IN ('trialing', 'active', 'past_due')
  LIMIT 1;

  IF NOT FOUND THEN
    SELECT sp.max_active_services
    INTO v_max_active
    FROM public.subscription_plans sp
    WHERE sp.code = 'vendor_free'
    LIMIT 1;
  END IF;

  SELECT count(*)::int
  INTO v_active_count
  FROM public.vendor_services
  WHERE vendor_id = v_vendor.id
    AND is_active = true
    AND deleted_at IS NULL;

  IF v_max_active IS NOT NULL AND v_active_count >= v_max_active THEN
    RAISE EXCEPTION 'SERVICE_LIMIT_REACHED: Active service limit of % reached for your current plan', v_max_active
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.vendor_services
  SET is_active = true
  WHERE id = p_service_id;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.set_vendor_service_active(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_vendor_service_active(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.archive_vendor_service(
  p_service_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_vendor public.vendors%ROWTYPE;
  v_service public.vendor_services%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'vendor' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active vendor accounts may archive services'
      USING ERRCODE = '42501';
  END IF;

  IF p_service_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Service ID is required' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_vendor
  FROM public.vendors
  WHERE owner_id = v_uid AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN: Vendor profile not found' USING ERRCODE = '42501';
  END IF;

  IF v_vendor.verification_status = 'suspended' THEN
    RAISE EXCEPTION 'FORBIDDEN: Suspended vendors cannot archive services'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_service
  FROM public.vendor_services
  WHERE id = p_service_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Vendor service not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_service.vendor_id <> v_vendor.id THEN
    RAISE EXCEPTION 'FORBIDDEN: You do not own this service' USING ERRCODE = '42501';
  END IF;

  UPDATE public.vendor_services
  SET
    is_active = false,
    deleted_at = now()
  WHERE id = p_service_id;

  RETURN p_service_id;
END;
$$;

REVOKE ALL ON FUNCTION public.archive_vendor_service(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.archive_vendor_service(uuid) TO authenticated;

-- 8. SECURITY DEFINER AVAILABILITY RPC (D3)
CREATE OR REPLACE FUNCTION public.set_vendor_availability(
  p_dates date[],
  p_status public.availability_status,
  p_note text DEFAULT NULL
)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_vendor public.vendors%ROWTYPE;
  v_today_dhaka date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_max_date date := ((now() AT TIME ZONE 'Asia/Dhaka')::date + 365);
  v_dates date[];
  v_d date;
  v_note text;
  v_changed int := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'vendor' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active vendor accounts may update availability'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_vendor
  FROM public.vendors
  WHERE owner_id = v_uid AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN: Vendor profile not found' USING ERRCODE = '42501';
  END IF;

  IF v_vendor.verification_status = 'suspended' THEN
    RAISE EXCEPTION 'FORBIDDEN: Suspended vendors cannot update availability'
      USING ERRCODE = '42501';
  END IF;

  IF p_status IS NULL OR p_status NOT IN ('available', 'tentative', 'blocked') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Availability status must be available, tentative, or blocked'
      USING ERRCODE = '22023';
  END IF;

  IF p_dates IS NULL OR coalesce(array_length(p_dates, 1), 0) = 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Select at least one date'
      USING ERRCODE = '22023';
  END IF;

  IF array_length(p_dates, 1) > 366 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: At most 366 dates may be updated in a single request'
      USING ERRCODE = '22023';
  END IF;

  FOREACH v_d IN ARRAY p_dates LOOP
    IF v_d IS NULL THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Dates array cannot contain null values'
        USING ERRCODE = '22023';
    END IF;
    IF v_d < v_today_dhaka OR v_d > v_max_date THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Dates must be between today (%) and 365 days ahead in Asia/Dhaka', v_today_dhaka
        USING ERRCODE = '22023';
    END IF;
  END LOOP;

  SELECT ARRAY(
    SELECT DISTINCT d
    FROM unnest(p_dates) AS d
    ORDER BY d
  )
  INTO v_dates;

  v_note := NULLIF(btrim(COALESCE(p_note, '')), '');
  IF v_note IS NOT NULL AND char_length(v_note) > 300 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Availability note must be at most 300 characters'
      USING ERRCODE = '22023';
  END IF;

  -- Lock & reject if ANY requested date is currently booked
  IF EXISTS (
    SELECT 1
    FROM public.vendor_availability va
    WHERE va.vendor_id = v_vendor.id
      AND va.available_date = ANY(v_dates)
      AND va.status = 'booked'
  ) THEN
    RAISE EXCEPTION 'DATE_UNAVAILABLE: One or more selected dates are locked by a confirmed booking'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_status = 'available' THEN
    DELETE FROM public.vendor_availability
    WHERE vendor_id = v_vendor.id
      AND available_date = ANY(v_dates);
    GET DIAGNOSTICS v_changed = ROW_COUNT;
    RETURN v_changed;
  END IF;

  INSERT INTO public.vendor_availability (
    vendor_id,
    available_date,
    status,
    note
  )
  SELECT
    v_vendor.id,
    d,
    p_status,
    v_note
  FROM unnest(v_dates) AS d
  ON CONFLICT (vendor_id, available_date)
  DO UPDATE SET
    status = EXCLUDED.status,
    note = EXCLUDED.note,
    updated_at = now()
  WHERE public.vendor_availability.status <> 'booked';

  GET DIAGNOSTICS v_changed = ROW_COUNT;
  RETURN v_changed;
END;
$$;

REVOKE ALL ON FUNCTION public.set_vendor_availability(date[], public.availability_status, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_vendor_availability(date[], public.availability_status, text) TO authenticated;

-- 9. PUBLIC VENDOR DIRECTORY SEARCH FUNCTION (D5)
CREATE OR REPLACE FUNCTION public.search_public_vendors(
  p_category_slug text DEFAULT NULL,
  p_division text DEFAULT NULL,
  p_district text DEFAULT NULL,
  p_price_min numeric DEFAULT NULL,
  p_price_max numeric DEFAULT NULL,
  p_pricing_unit public.pricing_unit DEFAULT NULL,
  p_min_rating numeric DEFAULT NULL,
  p_date date DEFAULT NULL,
  p_q text DEFAULT NULL,
  p_sort text DEFAULT 'relevance',
  p_limit int DEFAULT 12,
  p_offset int DEFAULT 0
)
RETURNS TABLE (
  id uuid,
  business_name text,
  slug text,
  primary_category_id uuid,
  tagline text,
  description text,
  logo_url text,
  cover_url text,
  division text,
  district text,
  service_areas text[],
  avg_rating numeric(3, 2),
  review_count int,
  completed_bookings_count int,
  is_featured boolean,
  verified_at timestamptz,
  min_base_price numeric(12, 2),
  active_services_count int,
  tentative_on_date boolean,
  total_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today_dhaka date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_cat_slug text := NULLIF(lower(btrim(COALESCE(p_category_slug, ''))), '');
  v_category_id uuid := NULL;
  v_division text := NULLIF(btrim(COALESCE(p_division, '')), '');
  v_district text := NULLIF(btrim(COALESCE(p_district, '')), '');
  v_q text := NULLIF(btrim(COALESCE(p_q, '')), '');
  v_q_escaped text;
  v_sort text := COALESCE(NULLIF(btrim(COALESCE(p_sort, '')), ''), 'relevance');
  v_limit int := LEAST(GREATEST(COALESCE(p_limit, 12), 1), 50);
  v_offset int := GREATEST(COALESCE(p_offset, 0), 0);
  v_has_price_filter boolean := (
    p_price_min IS NOT NULL OR p_price_max IS NOT NULL OR p_pricing_unit IS NOT NULL
  );
BEGIN
  IF p_date IS NOT NULL AND p_date < v_today_dhaka THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Search date cannot be in the past in Asia/Dhaka'
      USING ERRCODE = '22023';
  END IF;

  IF p_price_min IS NOT NULL AND p_price_max IS NOT NULL AND p_price_max < p_price_min THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Maximum price cannot be less than minimum price'
      USING ERRCODE = '22023';
  END IF;

  IF v_sort NOT IN ('relevance', 'rating', 'price_asc') THEN
    v_sort := 'relevance';
  END IF;

  IF v_cat_slug IS NOT NULL THEN
    SELECT vc.id
    INTO v_category_id
    FROM public.vendor_categories vc
    WHERE lower(vc.slug) = v_cat_slug
      AND vc.is_active = true
    LIMIT 1;

    IF NOT FOUND THEN
      RETURN;
    END IF;
  END IF;

  IF v_q IS NOT NULL THEN
    v_q_escaped := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_');
  END IF;

  RETURN QUERY
  SELECT
    pv.id,
    pv.business_name,
    pv.slug,
    pv.primary_category_id,
    pv.tagline,
    pv.description,
    pv.logo_url,
    pv.cover_url,
    pv.division,
    pv.district,
    pv.service_areas,
    pv.avg_rating,
    pv.review_count,
    pv.completed_bookings_count,
    pv.is_featured,
    pv.verified_at,
    COALESCE(svc_stats.filtered_min_price, svc_stats.overall_min_price)::numeric(12, 2) AS min_base_price,
    COALESCE(svc_stats.total_active_count, 0)::int AS active_services_count,
    CASE
      WHEN p_date IS NULL THEN false
      ELSE EXISTS (
        SELECT 1
        FROM public.vendor_availability va_t
        WHERE va_t.vendor_id = pv.id
          AND va_t.available_date = p_date
          AND va_t.status = 'tentative'
      )
    END AS tentative_on_date,
    count(*) OVER () AS total_count
  FROM public.public_vendors pv
  LEFT JOIN LATERAL (
    SELECT
      count(*)::int AS total_active_count,
      min(vs.base_price) AS overall_min_price,
      min(vs.base_price) FILTER (
        WHERE (v_category_id IS NULL OR vs.category_id = v_category_id)
          AND (p_pricing_unit IS NULL OR vs.pricing_unit = p_pricing_unit)
          AND (p_price_min IS NULL OR vs.base_price >= p_price_min)
          AND (p_price_max IS NULL OR vs.base_price <= p_price_max)
      ) AS filtered_min_price
    FROM public.vendor_services vs
    WHERE vs.vendor_id = pv.id
      AND vs.is_active = true
      AND vs.deleted_at IS NULL
  ) svc_stats ON true
  WHERE
    -- Category: primary category OR any active non-deleted service in that category
    (
      v_category_id IS NULL
      OR pv.primary_category_id = v_category_id
      OR EXISTS (
        SELECT 1
        FROM public.vendor_services vs_cat
        WHERE vs_cat.vendor_id = pv.id
          AND vs_cat.is_active = true
          AND vs_cat.deleted_at IS NULL
          AND vs_cat.category_id = v_category_id
      )
    )
    -- Division / District
    AND (
      v_division IS NULL
      OR (v_district IS NOT NULL AND pv.division = v_division)
      OR (v_district IS NULL AND (pv.division = v_division OR v_division = ANY(pv.service_areas)))
    )
    AND (
      v_district IS NULL
      OR pv.district = v_district
    )
    -- Rating
    AND (
      p_min_rating IS NULL
      OR pv.avg_rating >= p_min_rating
    )
    -- Price & pricing unit against active services (within optional category)
    AND (
      NOT v_has_price_filter
      OR EXISTS (
        SELECT 1
        FROM public.vendor_services vs_p
        WHERE vs_p.vendor_id = pv.id
          AND vs_p.is_active = true
          AND vs_p.deleted_at IS NULL
          AND (v_category_id IS NULL OR vs_p.category_id = v_category_id)
          AND (p_pricing_unit IS NULL OR vs_p.pricing_unit = p_pricing_unit)
          AND (p_price_min IS NULL OR vs_p.base_price >= p_price_min)
          AND (p_price_max IS NULL OR vs_p.base_price <= p_price_max)
      )
    )
    -- Keyword match on business_name or active service title (ILIKE or pg_trgm)
    AND (
      v_q IS NULL
      OR pv.business_name ILIKE ('%' || v_q_escaped || '%') ESCAPE '\'
      OR similarity(pv.business_name, v_q) >= 0.25
      OR EXISTS (
        SELECT 1
        FROM public.vendor_services vs_q
        WHERE vs_q.vendor_id = pv.id
          AND vs_q.is_active = true
          AND vs_q.deleted_at IS NULL
          AND (
            vs_q.title ILIKE ('%' || v_q_escaped || '%') ESCAPE '\'
            OR similarity(vs_q.title, v_q) >= 0.25
          )
      )
    )
    -- Date availability exclusion (booked and blocked excluded; tentative stays)
    AND (
      p_date IS NULL
      OR NOT EXISTS (
        SELECT 1
        FROM public.vendor_availability va_x
        WHERE va_x.vendor_id = pv.id
          AND va_x.available_date = p_date
          AND va_x.status IN ('booked', 'blocked')
      )
    )
  ORDER BY
    CASE WHEN v_sort = 'relevance' THEN (CASE WHEN pv.is_featured THEN 0 ELSE 1 END) END ASC,
    CASE WHEN v_sort = 'relevance' THEN pv.avg_rating END DESC,
    CASE WHEN v_sort = 'relevance' THEN pv.completed_bookings_count END DESC,
    CASE WHEN v_sort = 'rating' THEN pv.avg_rating END DESC,
    CASE WHEN v_sort = 'rating' THEN pv.review_count END DESC,
    CASE WHEN v_sort = 'rating' THEN (CASE WHEN pv.is_featured THEN 0 ELSE 1 END) END ASC,
    CASE WHEN v_sort = 'price_asc' THEN COALESCE(svc_stats.filtered_min_price, svc_stats.overall_min_price) END ASC NULLS LAST,
    CASE WHEN v_sort = 'price_asc' THEN (CASE WHEN pv.is_featured THEN 0 ELSE 1 END) END ASC,
    CASE WHEN v_sort = 'price_asc' THEN pv.avg_rating END DESC,
    pv.business_name ASC
  LIMIT v_limit
  OFFSET v_offset;
END;
$$;

REVOKE ALL ON FUNCTION public.search_public_vendors(
  text, text, text, numeric, numeric, public.pricing_unit, numeric, date, text, text, int, int
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_public_vendors(
  text, text, text, numeric, numeric, public.pricing_unit, numeric, date, text, text, int, int
) TO anon, authenticated, service_role;
