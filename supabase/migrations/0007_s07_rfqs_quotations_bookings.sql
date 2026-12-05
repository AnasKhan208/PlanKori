-- ============================================================================
-- PlanKori — Slice S7 Migration: Company-to-Vendor RFQs, Quotations,
--            Negotiation & Atomic Booking / Track 2 Escrow Creation
-- File: supabase/migrations/0007_s07_rfqs_quotations_bookings.sql
-- Prerequisite: 0001..0006 migrations applied
-- Target: Hosted Supabase PostgreSQL 15+ (Apply via Supabase SQL Editor)
-- Decisions Applied:
--   D1:  REVOKE ALL on rfqs, quotations, bookings from PUBLIC/anon/authenticated;
--        GRANT SELECT only; zero client INSERT/UPDATE/DELETE policies or
--        privileges; all writes via SECURITY DEFINER RPCs.
--   D2:  Fix margin leak: bookings_select allows ONLY admin, booking company,
--        or booking vendor (no host access). Fix escrow_milestones_select so
--        host branch applies strictly to track = 'host_to_company'.
--   D3:  Move booking_status, bookings, booking_ref_seq, and deferred FKs
--        (vendor_availability.booking_id, escrow_milestones.booking_id) into S7.
--   D4-D8: Atomic SECURITY DEFINER RPCs (send_rfq, cancel_rfq, decline_rfq,
--        submit_quotation, counter_quotation, revise_quotation,
--        withdraw_quotation, get_quotation_commission_rate, accept_quotation),
--        calculate_line_items_total(), max 5 quotation versions (4 counters +
--        4 revisions), contact redaction, Asia/Dhaka date/deadline bounds,
--        and Track 2 30/40/30 escrow_milestones with vendor commission snapshot.
--   D9:  Owner-rights view public.company_awarded_events + event_attachments &
--        storage.objects read policy extension for the awarded company.
-- ============================================================================

-- 1. S7 ENUMERATED TYPES (D3)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'rfq_status') THEN
    CREATE TYPE public.rfq_status AS ENUM (
      'draft',
      'sent',
      'quoted',
      'negotiating',
      'accepted',
      'declined',
      'cancelled',
      'expired'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'quotation_status') THEN
    CREATE TYPE public.quotation_status AS ENUM (
      'submitted',
      'countered_by_company',
      'revised_by_vendor',
      'accepted',
      'rejected',
      'withdrawn',
      'expired'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'booking_status') THEN
    CREATE TYPE public.booking_status AS ENUM (
      'pending_advance',
      'confirmed',
      'in_delivery',
      'delivered',
      'completed',
      'cancelled',
      'disputed'
    );
  END IF;
END;
$$;

-- 2. BOOKING REFERENCE SEQUENCE (D3)
CREATE SEQUENCE IF NOT EXISTS public.booking_ref_seq START 1;
REVOKE ALL ON SEQUENCE public.booking_ref_seq FROM PUBLIC, anon, authenticated;

-- 3. TABLES: rfqs, quotations, bookings (D3, D4, D5, D6, D7)
CREATE TABLE IF NOT EXISTS public.rfqs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  vendor_service_id uuid REFERENCES public.vendor_services(id) ON DELETE SET NULL,
  category_id uuid NOT NULL REFERENCES public.vendor_categories(id),
  title text NOT NULL,
  requirements_description text NOT NULL,
  service_date date NOT NULL,
  guest_or_unit_count int NOT NULL,
  target_budget numeric(12, 2),
  delivery_location text NOT NULL,
  response_deadline timestamptz NOT NULL,
  status public.rfq_status NOT NULL DEFAULT 'sent',
  decline_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.rfqs
  ADD COLUMN IF NOT EXISTS decline_reason text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_rfqs_title_len') THEN
    ALTER TABLE public.rfqs
      ADD CONSTRAINT chk_rfqs_title_len
      CHECK (char_length(title) BETWEEN 5 AND 120);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_rfqs_requirements_len') THEN
    ALTER TABLE public.rfqs
      ADD CONSTRAINT chk_rfqs_requirements_len
      CHECK (char_length(requirements_description) BETWEEN 20 AND 3000);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_rfqs_delivery_location_len') THEN
    ALTER TABLE public.rfqs
      ADD CONSTRAINT chk_rfqs_delivery_location_len
      CHECK (char_length(delivery_location) BETWEEN 5 AND 300);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_rfqs_guest_or_unit_count') THEN
    ALTER TABLE public.rfqs
      ADD CONSTRAINT chk_rfqs_guest_or_unit_count
      CHECK (guest_or_unit_count BETWEEN 1 AND 100000);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_rfqs_target_budget') THEN
    ALTER TABLE public.rfqs
      ADD CONSTRAINT chk_rfqs_target_budget
      CHECK (target_budget IS NULL OR (target_budget > 0 AND target_budget <= 9999999999.99));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_rfqs_decline_reason_len') THEN
    ALTER TABLE public.rfqs
      ADD CONSTRAINT chk_rfqs_decline_reason_len
      CHECK (decline_reason IS NULL OR char_length(decline_reason) <= 300);
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.quotations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rfq_id uuid NOT NULL UNIQUE REFERENCES public.rfqs(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  quoted_amount numeric(12, 2) NOT NULL CHECK (quoted_amount > 0 AND quoted_amount <= 9999999999.99),
  line_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  inclusions text,
  exclusions text,
  terms_and_conditions text,
  revision_number int NOT NULL DEFAULT 1,
  negotiation_history jsonb NOT NULL DEFAULT '[]'::jsonb,
  valid_until timestamptz NOT NULL,
  status public.quotation_status NOT NULL DEFAULT 'submitted',
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_quotations_revision_range') THEN
    ALTER TABLE public.quotations
      ADD CONSTRAINT chk_quotations_revision_range
      CHECK (revision_number >= 1 AND revision_number <= 5);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_quotations_line_items') THEN
    ALTER TABLE public.quotations
      ADD CONSTRAINT chk_quotations_line_items
      CHECK (
        jsonb_typeof(line_items) = 'array'
        AND jsonb_array_length(line_items) BETWEEN 1 AND 30
        AND char_length(line_items::text) <= 20000
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_quotations_negotiation_history') THEN
    ALTER TABLE public.quotations
      ADD CONSTRAINT chk_quotations_negotiation_history
      CHECK (
        jsonb_typeof(negotiation_history) = 'array'
        AND jsonb_array_length(negotiation_history) <= 40
        AND char_length(negotiation_history::text) <= 20000
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_quotations_inclusions_len') THEN
    ALTER TABLE public.quotations
      ADD CONSTRAINT chk_quotations_inclusions_len
      CHECK (inclusions IS NULL OR char_length(inclusions) <= 2000);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_quotations_exclusions_len') THEN
    ALTER TABLE public.quotations
      ADD CONSTRAINT chk_quotations_exclusions_len
      CHECK (exclusions IS NULL OR char_length(exclusions) <= 2000);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_quotations_terms_len') THEN
    ALTER TABLE public.quotations
      ADD CONSTRAINT chk_quotations_terms_len
      CHECK (terms_and_conditions IS NULL OR char_length(terms_and_conditions) <= 3000);
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_reference text NOT NULL UNIQUE,
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE RESTRICT,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE RESTRICT,
  rfq_id uuid NOT NULL UNIQUE REFERENCES public.rfqs(id) ON DELETE RESTRICT,
  quotation_id uuid NOT NULL UNIQUE REFERENCES public.quotations(id) ON DELETE RESTRICT,
  vendor_service_id uuid REFERENCES public.vendor_services(id) ON DELETE SET NULL,
  service_date date NOT NULL,
  service_end_date date,
  agreed_amount numeric(12, 2) NOT NULL CHECK (agreed_amount > 0),
  commission_rate_pct numeric(5, 2) NOT NULL CHECK (commission_rate_pct >= 0 AND commission_rate_pct <= 100),
  delivery_address text NOT NULL,
  special_instructions text,
  status public.booking_status NOT NULL DEFAULT 'pending_advance',
  confirmed_at timestamptz,
  delivered_at timestamptz,
  completed_at timestamptz,
  cancellation_reason text,
  cancelled_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_booking_end_date CHECK (service_end_date IS NULL OR service_end_date >= service_date)
);

-- 4. DEFERRED FOREIGN KEYS (D3)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_vendor_avail_booking') THEN
    ALTER TABLE public.vendor_availability
      ADD CONSTRAINT fk_vendor_avail_booking
      FOREIGN KEY (booking_id) REFERENCES public.bookings(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_escrow_milestones_booking') THEN
    ALTER TABLE public.escrow_milestones
      ADD CONSTRAINT fk_escrow_milestones_booking
      FOREIGN KEY (booking_id) REFERENCES public.bookings(id) ON DELETE RESTRICT;
  END IF;
END;
$$;

-- 5. INDEXES & updated_at TRIGGERS (D7, D8)
CREATE INDEX IF NOT EXISTS idx_rfqs_company_status
  ON public.rfqs (company_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_rfqs_vendor_status
  ON public.rfqs (vendor_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_rfqs_event
  ON public.rfqs (event_id, status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_rfqs_unique_active
  ON public.rfqs (event_id, vendor_id, category_id)
  WHERE status IN ('sent', 'quoted', 'negotiating', 'accepted');

CREATE INDEX IF NOT EXISTS idx_quotations_vendor
  ON public.quotations (vendor_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_quotations_rfq
  ON public.quotations (rfq_id);

CREATE INDEX IF NOT EXISTS idx_bookings_company
  ON public.bookings (company_id, status, service_date);

CREATE INDEX IF NOT EXISTS idx_bookings_vendor
  ON public.bookings (vendor_id, status, service_date);

CREATE INDEX IF NOT EXISTS idx_bookings_event
  ON public.bookings (event_id, status);

CREATE INDEX IF NOT EXISTS idx_bookings_service_date
  ON public.bookings (vendor_id, service_date, service_end_date)
  WHERE status IN ('confirmed', 'in_delivery', 'delivered');

CREATE UNIQUE INDEX IF NOT EXISTS idx_escrow_milestones_company_to_vendor_unique
  ON public.escrow_milestones (booking_id, sequence_order)
  WHERE track = 'company_to_vendor';

DROP TRIGGER IF EXISTS trg_rfqs_updated_at ON public.rfqs;
CREATE TRIGGER trg_rfqs_updated_at
  BEFORE UPDATE ON public.rfqs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_quotations_updated_at ON public.quotations;
CREATE TRIGGER trg_quotations_updated_at
  BEFORE UPDATE ON public.quotations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_bookings_updated_at ON public.bookings;
CREATE TRIGGER trg_bookings_updated_at
  BEFORE UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 6. RLS, PRIVILEGES & MARGIN-LEAK FIXES (D1, D2)
ALTER TABLE public.rfqs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quotations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "rfqs_select" ON public.rfqs;
DROP POLICY IF EXISTS "rfqs_insert" ON public.rfqs;
DROP POLICY IF EXISTS "rfqs_update" ON public.rfqs;
DROP POLICY IF EXISTS "rfqs_delete_draft" ON public.rfqs;

CREATE POLICY "rfqs_select" ON public.rfqs
  FOR SELECT USING (
    public.is_admin()
    OR company_id = public.current_company_id()
    OR vendor_id = public.current_vendor_id()
  );

DROP POLICY IF EXISTS "quotations_select" ON public.quotations;
DROP POLICY IF EXISTS "quotations_insert" ON public.quotations;
DROP POLICY IF EXISTS "quotations_update" ON public.quotations;

CREATE POLICY "quotations_select" ON public.quotations
  FOR SELECT USING (
    public.is_admin()
    OR vendor_id = public.current_vendor_id()
    OR EXISTS (
      SELECT 1 FROM public.rfqs r
      WHERE r.id = quotations.rfq_id
        AND r.company_id = public.current_company_id()
    )
  );

DROP POLICY IF EXISTS "bookings_select" ON public.bookings;
DROP POLICY IF EXISTS "bookings_insert_company_or_admin" ON public.bookings;
DROP POLICY IF EXISTS "bookings_update_parties" ON public.bookings;

-- D2: Host has NO SELECT access on bookings (prevents vendor-price / margin leak)
CREATE POLICY "bookings_select" ON public.bookings
  FOR SELECT USING (
    public.is_admin()
    OR company_id = public.current_company_id()
    OR vendor_id = public.current_vendor_id()
  );

-- D2: Tighten escrow_milestones_select so Host sees ONLY Track 1 ('host_to_company')
DROP POLICY IF EXISTS "escrow_milestones_select" ON public.escrow_milestones;
CREATE POLICY "escrow_milestones_select" ON public.escrow_milestones
  FOR SELECT USING (
    public.is_admin()
    OR payer_id = auth.uid()
    OR payee_id = auth.uid()
    OR (
      track = 'host_to_company'
      AND EXISTS (
        SELECT 1 FROM public.events e
        WHERE e.id = escrow_milestones.event_id AND e.host_id = auth.uid()
      )
    )
  );

-- D1: SELECT-only privileges on rfqs, quotations, bookings; all writes via RPCs
REVOKE ALL ON TABLE public.rfqs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.rfqs TO authenticated;

REVOKE ALL ON TABLE public.quotations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.quotations TO authenticated;

REVOKE ALL ON TABLE public.bookings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.bookings TO authenticated;

-- 7. AWARDED COMPANY EVENT VIEW & ATTACHMENT POLICY EXTENSION (D9)
CREATE OR REPLACE VIEW public.company_awarded_events
WITH (security_barrier = true)
AS
SELECT
  e.id,
  e.title,
  e.description,
  e.category_id,
  e.event_date,
  e.event_end_date,
  e.start_time,
  e.division,
  e.district,
  e.venue_name,
  e.address_line,
  e.guest_count,
  e.agreed_total_amount,
  e.status,
  e.created_at
FROM public.events e
WHERE e.awarded_company_id = public.current_company_id()
  AND e.status IN ('awarded', 'in_progress', 'completed')
  AND e.deleted_at IS NULL
  AND EXISTS (
    SELECT 1
    FROM public.companies c
    JOIN public.profiles p ON p.id = c.owner_id
    WHERE c.id = public.current_company_id()
      AND c.verification_status = 'verified'
      AND c.deleted_at IS NULL
      AND p.role = 'company'
      AND p.is_active = true
      AND p.deleted_at IS NULL
  );

REVOKE ALL ON public.company_awarded_events FROM PUBLIC, anon;
GRANT SELECT ON public.company_awarded_events TO authenticated, service_role;

DROP POLICY IF EXISTS "event_attachments_select_company" ON public.event_attachments;
CREATE POLICY "event_attachments_select_company" ON public.event_attachments
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.company_open_events coe
      WHERE coe.id = event_attachments.event_id
    )
    OR EXISTS (
      SELECT 1 FROM public.company_awarded_events cae
      WHERE cae.id = event_attachments.event_id
    )
  );

DROP POLICY IF EXISTS "storage_event_attachments_read_company" ON storage.objects;
CREATE POLICY "storage_event_attachments_read_company" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'event-attachments'
    AND (storage.foldername(name))[2] IS NOT NULL
    AND (
      EXISTS (
        SELECT 1 FROM public.company_open_events coe
        WHERE coe.id::text = lower((storage.foldername(name))[2])
      )
      OR EXISTS (
        SELECT 1 FROM public.company_awarded_events cae
        WHERE cae.id::text = lower((storage.foldername(name))[2])
      )
    )
  );

-- 8. LINE-ITEM TOTAL & QUOTATION PAYLOAD VALIDATION HELPERS (D6)
CREATE OR REPLACE FUNCTION public.calculate_line_items_total(p_line_items jsonb)
RETURNS numeric(12, 2)
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_item jsonb;
  v_qty numeric;
  v_unit_price numeric;
  v_total numeric := 0;
BEGIN
  IF p_line_items IS NULL
     OR jsonb_typeof(p_line_items) <> 'array'
     OR jsonb_array_length(p_line_items) < 1
     OR jsonb_array_length(p_line_items) > 30 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Line items must contain between 1 and 30 items'
      USING ERRCODE = '22023';
  END IF;

  FOR v_item IN
    SELECT value
    FROM jsonb_array_elements(p_line_items) WITH ORDINALITY AS t(value, ord)
    ORDER BY ord
  LOOP
    IF jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Each line item must be a JSON object'
        USING ERRCODE = '22023';
    END IF;

    IF jsonb_typeof(v_item -> 'quantity') <> 'number' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Line item quantity must be an integer'
        USING ERRCODE = '22023';
    END IF;
    v_qty := (v_item ->> 'quantity')::numeric;
    IF v_qty < 1 OR v_qty > 10000 OR v_qty <> trunc(v_qty) THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Line item quantity must be an integer between 1 and 10000'
        USING ERRCODE = '22023';
    END IF;

    IF jsonb_typeof(v_item -> 'unit_price') <> 'number' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Line item unit_price must be a number'
        USING ERRCODE = '22023';
    END IF;
    v_unit_price := (v_item ->> 'unit_price')::numeric;
    IF v_unit_price < 0
       OR v_unit_price > 9999999999.99
       OR v_unit_price <> round(v_unit_price, 2) THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Line item unit_price must be >= 0 with at most 2 decimals'
        USING ERRCODE = '22023';
    END IF;

    v_total := v_total + round(v_qty * v_unit_price, 2);
  END LOOP;

  IF v_total > 9999999999.99 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Line items total exceeds maximum BDT amount'
      USING ERRCODE = '22023';
  END IF;

  RETURN round(v_total, 2);
END;
$$;

REVOKE ALL ON FUNCTION public.calculate_line_items_total(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.calculate_line_items_total(jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public._validate_and_redact_quotation_payload(
  p_amount numeric,
  p_line_items jsonb,
  p_inclusions text,
  p_exclusions text,
  p_terms text,
  p_valid_until timestamptz,
  OUT out_amount numeric(12, 2),
  OUT out_line_items jsonb,
  OUT out_inclusions text,
  OUT out_exclusions text,
  OUT out_terms text
)
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_item jsonb;
  v_arr jsonb := '[]'::jsonb;
  v_title text;
  v_desc text;
  v_qty numeric;
  v_unit_price numeric;
  v_computed_total numeric(12, 2);
  v_inc text;
  v_exc text;
  v_terms text;
BEGIN
  IF p_line_items IS NULL
     OR jsonb_typeof(p_line_items) <> 'array'
     OR jsonb_array_length(p_line_items) < 1
     OR jsonb_array_length(p_line_items) > 30 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Line items must contain between 1 and 30 items'
      USING ERRCODE = '22023';
  END IF;

  FOR v_item IN
    SELECT value
    FROM jsonb_array_elements(p_line_items) WITH ORDINALITY AS t(value, ord)
    ORDER BY ord
  LOOP
    IF jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Each line item must be a JSON object'
        USING ERRCODE = '22023';
    END IF;

    IF jsonb_typeof(v_item -> 'title') <> 'string' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Line item title is required'
        USING ERRCODE = '22023';
    END IF;
    v_title := btrim(v_item ->> 'title');
    IF char_length(v_title) < 1 OR char_length(v_title) > 120 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Line item title must be between 1 and 120 characters'
        USING ERRCODE = '22023';
    END IF;

    IF NOT (v_item ? 'description') OR jsonb_typeof(v_item -> 'description') = 'null' THEN
      v_desc := '';
    ELSIF jsonb_typeof(v_item -> 'description') = 'string' THEN
      v_desc := btrim(v_item ->> 'description');
      IF char_length(v_desc) > 500 THEN
        RAISE EXCEPTION 'VALIDATION_ERROR: Line item description must be at most 500 characters'
          USING ERRCODE = '22023';
      END IF;
    ELSE
      RAISE EXCEPTION 'VALIDATION_ERROR: Line item description must be a string'
        USING ERRCODE = '22023';
    END IF;

    IF jsonb_typeof(v_item -> 'quantity') <> 'number' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Line item quantity must be an integer'
        USING ERRCODE = '22023';
    END IF;
    v_qty := (v_item ->> 'quantity')::numeric;
    IF v_qty < 1 OR v_qty > 10000 OR v_qty <> trunc(v_qty) THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Line item quantity must be an integer between 1 and 10000'
        USING ERRCODE = '22023';
    END IF;

    IF jsonb_typeof(v_item -> 'unit_price') <> 'number' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Line item unit_price must be a number'
        USING ERRCODE = '22023';
    END IF;
    v_unit_price := (v_item ->> 'unit_price')::numeric;
    IF v_unit_price < 0
       OR v_unit_price > 9999999999.99
       OR v_unit_price <> round(v_unit_price, 2) THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Line item unit_price must be >= 0 with at most 2 decimals'
        USING ERRCODE = '22023';
    END IF;

    v_arr := v_arr || jsonb_build_array(
      jsonb_build_object(
        'title', v_title,
        'description', v_desc,
        'quantity', v_qty::int,
        'unit_price', round(v_unit_price, 2)
      )
    );
  END LOOP;

  v_computed_total := public.calculate_line_items_total(v_arr);

  IF p_amount IS NULL
     OR p_amount <= 0
     OR p_amount > 9999999999.99
     OR p_amount <> round(p_amount, 2) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Quoted amount must be > 0 with at most 2 decimal places'
      USING ERRCODE = '22023';
  END IF;

  out_amount := round(p_amount, 2);
  IF out_amount <> v_computed_total THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Quoted amount (%) must equal line items total (%)', out_amount, v_computed_total
      USING ERRCODE = '22023';
  END IF;

  out_line_items := public.redact_jsonb_strings(v_arr);
  IF char_length(out_line_items::text) > 20000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Line items exceed maximum serialized size of 20000 characters'
      USING ERRCODE = '22023';
  END IF;

  v_inc := NULLIF(btrim(COALESCE(p_inclusions, '')), '');
  IF v_inc IS NOT NULL THEN
    IF char_length(v_inc) > 2000 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Inclusions must be at most 2000 characters'
        USING ERRCODE = '22023';
    END IF;
    v_inc := public.redact_contact_info(v_inc);
    IF char_length(v_inc) > 2000 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Inclusions exceed 2000 characters after contact redaction'
        USING ERRCODE = '22023';
    END IF;
  END IF;
  out_inclusions := v_inc;

  v_exc := NULLIF(btrim(COALESCE(p_exclusions, '')), '');
  IF v_exc IS NOT NULL THEN
    IF char_length(v_exc) > 2000 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Exclusions must be at most 2000 characters'
        USING ERRCODE = '22023';
    END IF;
    v_exc := public.redact_contact_info(v_exc);
    IF char_length(v_exc) > 2000 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Exclusions exceed 2000 characters after contact redaction'
        USING ERRCODE = '22023';
    END IF;
  END IF;
  out_exclusions := v_exc;

  v_terms := NULLIF(btrim(COALESCE(p_terms, '')), '');
  IF v_terms IS NOT NULL THEN
    IF char_length(v_terms) > 3000 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Terms and conditions must be at most 3000 characters'
        USING ERRCODE = '22023';
    END IF;
    v_terms := public.redact_contact_info(v_terms);
    IF char_length(v_terms) > 3000 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Terms and conditions exceed 3000 characters after contact redaction'
        USING ERRCODE = '22023';
    END IF;
  END IF;
  out_terms := v_terms;

  IF p_valid_until IS NULL
     OR p_valid_until <= now()
     OR p_valid_until > now() + interval '30 days' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Quotation valid_until must be in the future and at most 30 days ahead'
      USING ERRCODE = '22023';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public._validate_and_redact_quotation_payload(numeric, jsonb, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;

-- 9. SECURITY DEFINER RFQ, QUOTATION & BOOKING RPCs (D4..D8)
-- Consistent deadlock-free lock order: events -> rfqs -> quotations -> vendors -> subscription_usage

CREATE OR REPLACE FUNCTION public.send_rfq(
  p_event_id uuid,
  p_vendor_id uuid,
  p_vendor_service_id uuid,
  p_category_id uuid,
  p_title text,
  p_requirements text,
  p_service_date date,
  p_guest_or_unit_count int,
  p_target_budget numeric,
  p_delivery_location text,
  p_response_deadline timestamptz
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_company public.companies%ROWTYPE;
  v_event public.events%ROWTYPE;
  v_vendor public.vendors%ROWTYPE;
  v_vendor_active boolean := false;
  v_today_dhaka date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_min_service_date date;
  v_max_service_date date;
  v_service_midnight_dhaka timestamptz;
  v_title text;
  v_requirements text;
  v_location text;
  v_budget numeric(12, 2);
  v_active_rfq_count int;
  v_rfq_id uuid;
  v_quota_ok boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'company' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active company accounts may send RFQs'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_company
  FROM public.companies
  WHERE owner_id = v_uid AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND OR v_company.verification_status <> 'verified' THEN
    RAISE EXCEPTION 'VERIFICATION_REQUIRED: Company KYC verification is required to send RFQs'
      USING ERRCODE = '42501';
  END IF;

  -- Lock event row first to serialize per-event 30-RFQ cap and concurrent sends
  SELECT *
  INTO v_event
  FROM public.events
  WHERE id = p_event_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Target event not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_event.awarded_company_id IS DISTINCT FROM v_company.id THEN
    RAISE EXCEPTION 'FORBIDDEN: Your company did not win this event' USING ERRCODE = '42501';
  END IF;

  IF v_event.status NOT IN ('awarded', 'in_progress') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: RFQs can only be sent for awarded or in-progress events'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_vendor
  FROM public.vendors
  WHERE id = p_vendor_id AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Target vendor not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = v_vendor.owner_id AND p.role = 'vendor' AND p.is_active = true AND p.deleted_at IS NULL
  ) INTO v_vendor_active;

  IF NOT v_vendor_active OR v_vendor.verification_status <> 'verified' THEN
    RAISE EXCEPTION 'VERIFICATION_REQUIRED: Target vendor must be verified and active'
      USING ERRCODE = '42501';
  END IF;

  IF p_category_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.vendor_categories vc
    WHERE vc.id = p_category_id AND vc.is_active = true
  ) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Selected vendor category is invalid or inactive'
      USING ERRCODE = '22023';
  END IF;

  IF p_vendor_service_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.vendor_services vs
      WHERE vs.id = p_vendor_service_id
        AND vs.vendor_id = p_vendor_id
        AND vs.category_id = p_category_id
        AND vs.is_active = true
        AND vs.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Selected vendor service is invalid, inactive, or does not match the category'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  v_min_service_date := GREATEST(v_today_dhaka, v_event.event_date - 3);
  v_max_service_date := COALESCE(v_event.event_end_date, v_event.event_date);

  IF p_service_date IS NULL
     OR p_service_date < v_today_dhaka
     OR p_service_date < v_event.event_date - 3
     OR p_service_date > v_max_service_date THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Service date must be between % and % in Asia/Dhaka', v_min_service_date, v_max_service_date
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.vendor_availability va
    WHERE va.vendor_id = p_vendor_id
      AND va.available_date = p_service_date
      AND va.status IN ('booked', 'blocked')
  ) THEN
    RAISE EXCEPTION 'DATE_UNAVAILABLE: Vendor is unavailable (booked or blocked) on the selected service date'
      USING ERRCODE = 'P0001';
  END IF;

  v_service_midnight_dhaka := (p_service_date::timestamp AT TIME ZONE 'Asia/Dhaka');
  IF p_response_deadline IS NULL
     OR p_response_deadline < now() + interval '24 hours'
     OR p_response_deadline > now() + interval '14 days'
     OR p_response_deadline >= v_service_midnight_dhaka THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Response deadline must be 24 hours to 14 days from now and before 00:00 Asia/Dhaka of service date'
      USING ERRCODE = '22023';
  END IF;

  IF p_guest_or_unit_count IS NULL OR p_guest_or_unit_count < 1 OR p_guest_or_unit_count > 100000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Guest or unit count must be between 1 and 100000'
      USING ERRCODE = '22023';
  END IF;

  v_budget := NULL;
  IF p_target_budget IS NOT NULL THEN
    IF p_target_budget <= 0
       OR p_target_budget > 9999999999.99
       OR p_target_budget <> round(p_target_budget, 2) THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Target budget must be > 0 with at most 2 decimals'
        USING ERRCODE = '22023';
    END IF;
    v_budget := round(p_target_budget, 2);
  END IF;

  v_title := btrim(COALESCE(p_title, ''));
  IF char_length(v_title) < 5 OR char_length(v_title) > 120 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: RFQ title must be between 5 and 120 characters'
      USING ERRCODE = '22023';
  END IF;
  v_title := public.redact_contact_info(v_title);
  IF char_length(v_title) < 5 OR char_length(v_title) > 120 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: RFQ title must be between 5 and 120 characters after contact redaction'
      USING ERRCODE = '22023';
  END IF;

  v_requirements := btrim(COALESCE(p_requirements, ''));
  IF char_length(v_requirements) < 20 OR char_length(v_requirements) > 3000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Requirements description must be between 20 and 3000 characters'
      USING ERRCODE = '22023';
  END IF;
  v_requirements := public.redact_contact_info(v_requirements);
  IF char_length(v_requirements) < 20 OR char_length(v_requirements) > 3000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Requirements description must be between 20 and 3000 characters after contact redaction'
      USING ERRCODE = '22023';
  END IF;

  v_location := btrim(COALESCE(p_delivery_location, ''));
  IF char_length(v_location) < 5 OR char_length(v_location) > 300 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Delivery location must be between 5 and 300 characters'
      USING ERRCODE = '22023';
  END IF;
  v_location := public.redact_contact_info(v_location);
  IF char_length(v_location) < 5 OR char_length(v_location) > 300 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Delivery location must be between 5 and 300 characters after contact redaction'
      USING ERRCODE = '22023';
  END IF;

  SELECT count(*)::int
  INTO v_active_rfq_count
  FROM public.rfqs
  WHERE event_id = p_event_id
    AND status IN ('sent', 'quoted', 'negotiating', 'accepted');

  IF v_active_rfq_count >= 30 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Maximum of 30 active RFQs reached for this event'
      USING ERRCODE = '22023';
  END IF;

  -- INSERT first so duplicate_rfq / validation errors never burn quota
  BEGIN
    INSERT INTO public.rfqs (
      event_id,
      company_id,
      vendor_id,
      vendor_service_id,
      category_id,
      title,
      requirements_description,
      service_date,
      guest_or_unit_count,
      target_budget,
      delivery_location,
      response_deadline,
      status
    ) VALUES (
      p_event_id,
      v_company.id,
      p_vendor_id,
      p_vendor_service_id,
      p_category_id,
      v_title,
      v_requirements,
      p_service_date,
      p_guest_or_unit_count,
      v_budget,
      v_location,
      p_response_deadline,
      'sent'
    )
    RETURNING id INTO v_rfq_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'DUPLICATE_RFQ: An active RFQ already exists for this event, vendor, and category'
      USING ERRCODE = '23505';
  END;

  v_quota_ok := public.consume_monthly_quota(v_uid, 'rfq');
  IF NOT v_quota_ok THEN
    RAISE EXCEPTION 'QUOTA_EXCEEDED: Monthly RFQ quota reached'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN v_rfq_id;
END;
$$;

REVOKE ALL ON FUNCTION public.send_rfq(uuid, uuid, uuid, uuid, text, text, date, int, numeric, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_rfq(uuid, uuid, uuid, uuid, text, text, date, int, numeric, text, timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_rfq(
  p_rfq_id uuid,
  p_note text DEFAULT NULL
)
RETURNS public.rfq_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_company_id uuid;
  v_rfq public.rfqs%ROWTYPE;
  v_q public.quotations%ROWTYPE;
  v_note text;
  v_seq int;
  v_entry jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'company' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active company accounts may cancel RFQs'
      USING ERRCODE = '42501';
  END IF;

  SELECT id INTO v_company_id
  FROM public.companies
  WHERE owner_id = v_uid AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN: Company profile not found' USING ERRCODE = '42501';
  END IF;

  v_note := NULLIF(btrim(COALESCE(p_note, '')), '');
  IF v_note IS NOT NULL THEN
    IF char_length(v_note) > 300 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Cancellation note must be at most 300 characters'
        USING ERRCODE = '22023';
    END IF;
    v_note := public.redact_contact_info(v_note);
    IF char_length(v_note) > 300 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Cancellation note exceeds 300 characters after contact redaction'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  SELECT *
  INTO v_rfq
  FROM public.rfqs
  WHERE id = p_rfq_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: RFQ not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_rfq.company_id <> v_company_id THEN
    RAISE EXCEPTION 'FORBIDDEN: You do not own this RFQ' USING ERRCODE = '42501';
  END IF;

  IF v_rfq.status NOT IN ('sent', 'quoted', 'negotiating') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: RFQ cannot be cancelled in its current status'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.rfqs
  SET status = 'cancelled'
  WHERE id = p_rfq_id;

  SELECT *
  INTO v_q
  FROM public.quotations
  WHERE rfq_id = p_rfq_id
  FOR UPDATE;

  IF FOUND AND v_q.status IN ('submitted', 'countered_by_company', 'revised_by_vendor') THEN
    v_seq := jsonb_array_length(v_q.negotiation_history) + 1;
    v_entry := jsonb_build_object(
      'seq', v_seq,
      'actor', 'company',
      'action', 'cancel',
      'amount', NULL,
      'note', v_note,
      'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    );
    UPDATE public.quotations
    SET
      status = 'rejected',
      negotiation_history = negotiation_history || jsonb_build_array(v_entry)
    WHERE id = v_q.id;
  END IF;

  RETURN 'cancelled'::public.rfq_status;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_rfq(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_rfq(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.decline_rfq(
  p_rfq_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS public.rfq_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_vendor_id uuid;
  v_rfq public.rfqs%ROWTYPE;
  v_reason text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'vendor' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active vendor accounts may decline RFQs'
      USING ERRCODE = '42501';
  END IF;

  SELECT id INTO v_vendor_id
  FROM public.vendors
  WHERE owner_id = v_uid AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN: Vendor profile not found' USING ERRCODE = '42501';
  END IF;

  v_reason := NULLIF(btrim(COALESCE(p_reason, '')), '');
  IF v_reason IS NOT NULL THEN
    IF char_length(v_reason) > 300 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Decline reason must be at most 300 characters'
        USING ERRCODE = '22023';
    END IF;
    v_reason := public.redact_contact_info(v_reason);
    IF char_length(v_reason) > 300 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Decline reason exceeds 300 characters after contact redaction'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  SELECT *
  INTO v_rfq
  FROM public.rfqs
  WHERE id = p_rfq_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: RFQ not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_rfq.vendor_id <> v_vendor_id THEN
    RAISE EXCEPTION 'FORBIDDEN: This RFQ was not sent to your vendor account' USING ERRCODE = '42501';
  END IF;

  IF v_rfq.status <> 'sent' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Only open sent RFQs can be declined'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.rfqs
  SET
    status = 'declined',
    decline_reason = v_reason
  WHERE id = p_rfq_id;

  RETURN 'declined'::public.rfq_status;
END;
$$;

REVOKE ALL ON FUNCTION public.decline_rfq(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decline_rfq(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_quotation(
  p_rfq_id uuid,
  p_quoted_amount numeric,
  p_line_items jsonb,
  p_inclusions text DEFAULT NULL,
  p_exclusions text DEFAULT NULL,
  p_terms text DEFAULT NULL,
  p_valid_until timestamptz DEFAULT NULL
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
  v_rfq public.rfqs%ROWTYPE;
  v_event_status public.event_status;
  v_event_deleted timestamptz;
  v_valid_until timestamptz;
  v_amount numeric(12, 2);
  v_line_items jsonb;
  v_inc text;
  v_exc text;
  v_terms text;
  v_entry jsonb;
  v_quotation_id uuid;
  v_quota_ok boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'vendor' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active vendor accounts may submit quotations'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_vendor
  FROM public.vendors
  WHERE owner_id = v_uid AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND OR v_vendor.verification_status <> 'verified' THEN
    RAISE EXCEPTION 'VERIFICATION_REQUIRED: Vendor KYC verification is required to submit quotations'
      USING ERRCODE = '42501';
  END IF;

  -- Lock RFQ row to serialize concurrent quotation submissions for the same RFQ
  SELECT *
  INTO v_rfq
  FROM public.rfqs
  WHERE id = p_rfq_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: RFQ not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_rfq.vendor_id <> v_vendor.id THEN
    RAISE EXCEPTION 'FORBIDDEN: This RFQ was not sent to your vendor account' USING ERRCODE = '42501';
  END IF;

  IF v_rfq.status <> 'sent' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Quotation can only be submitted for a sent RFQ'
      USING ERRCODE = '22023';
  END IF;

  IF now() > v_rfq.response_deadline THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: RFQ expired after response deadline'
      USING ERRCODE = '22023';
  END IF;

  SELECT status, deleted_at
  INTO v_event_status, v_event_deleted
  FROM public.events
  WHERE id = v_rfq.event_id;

  IF NOT FOUND OR v_event_deleted IS NOT NULL OR v_event_status NOT IN ('awarded', 'in_progress') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Parent event is no longer active for sourcing'
      USING ERRCODE = '22023';
  END IF;

  v_valid_until := COALESCE(p_valid_until, now() + interval '7 days');

  SELECT out_amount, out_line_items, out_inclusions, out_exclusions, out_terms
  INTO v_amount, v_line_items, v_inc, v_exc, v_terms
  FROM public._validate_and_redact_quotation_payload(
    p_quoted_amount,
    p_line_items,
    p_inclusions,
    p_exclusions,
    p_terms,
    v_valid_until
  );

  v_entry := jsonb_build_object(
    'seq', 1,
    'actor', 'vendor',
    'action', 'quote',
    'amount', v_amount,
    'note', NULL,
    'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );

  BEGIN
    INSERT INTO public.quotations (
      rfq_id,
      vendor_id,
      quoted_amount,
      line_items,
      inclusions,
      exclusions,
      terms_and_conditions,
      revision_number,
      negotiation_history,
      valid_until,
      status
    ) VALUES (
      p_rfq_id,
      v_vendor.id,
      v_amount,
      v_line_items,
      v_inc,
      v_exc,
      v_terms,
      1,
      jsonb_build_array(v_entry),
      v_valid_until,
      'submitted'
    )
    RETURNING id INTO v_quotation_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: A quotation has already been submitted for this RFQ'
      USING ERRCODE = '22023';
  END;

  v_quota_ok := public.consume_monthly_quota(v_uid, 'quotation');
  IF NOT v_quota_ok THEN
    RAISE EXCEPTION 'QUOTA_EXCEEDED: Monthly quotation quota reached'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.rfqs
  SET status = 'quoted'
  WHERE id = p_rfq_id;

  RETURN v_quotation_id;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_quotation(uuid, numeric, jsonb, text, text, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_quotation(uuid, numeric, jsonb, text, text, text, timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.counter_quotation(
  p_quotation_id uuid,
  p_counter_amount numeric,
  p_note text DEFAULT NULL
)
RETURNS public.quotation_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_company_id uuid;
  v_rfq_id uuid;
  v_rfq public.rfqs%ROWTYPE;
  v_q public.quotations%ROWTYPE;
  v_amount numeric(12, 2);
  v_note text;
  v_seq int;
  v_entry jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'company' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active company accounts may counter quotations'
      USING ERRCODE = '42501';
  END IF;

  SELECT id INTO v_company_id
  FROM public.companies
  WHERE owner_id = v_uid AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN: Company profile not found' USING ERRCODE = '42501';
  END IF;

  IF p_counter_amount IS NULL
     OR p_counter_amount <= 0
     OR p_counter_amount > 9999999999.99
     OR p_counter_amount <> round(p_counter_amount, 2) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Counter amount must be > 0 with at most 2 decimals'
      USING ERRCODE = '22023';
  END IF;
  v_amount := round(p_counter_amount, 2);

  v_note := NULLIF(btrim(COALESCE(p_note, '')), '');
  IF v_note IS NOT NULL THEN
    IF char_length(v_note) > 1000 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Counter note must be at most 1000 characters'
        USING ERRCODE = '22023';
    END IF;
    v_note := public.redact_contact_info(v_note);
    IF char_length(v_note) > 1000 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Counter note exceeds 1000 characters after contact redaction'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  SELECT rfq_id INTO v_rfq_id
  FROM public.quotations
  WHERE id = p_quotation_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Quotation not found' USING ERRCODE = 'P0002';
  END IF;

  -- Lock rfq first, then quotation (matches cancel_rfq / revise_quotation / withdraw_quotation / accept_quotation)
  SELECT *
  INTO v_rfq
  FROM public.rfqs
  WHERE id = v_rfq_id
  FOR UPDATE;

  SELECT *
  INTO v_q
  FROM public.quotations
  WHERE id = p_quotation_id
  FOR UPDATE;

  IF v_rfq.company_id <> v_company_id THEN
    RAISE EXCEPTION 'FORBIDDEN: You do not own this RFQ' USING ERRCODE = '42501';
  END IF;

  IF v_rfq.status NOT IN ('quoted', 'negotiating')
     OR v_q.status NOT IN ('submitted', 'revised_by_vendor') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Quotation cannot be countered in its current state'
      USING ERRCODE = '22023';
  END IF;

  IF v_q.revision_number >= 5 THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Maximum of 5 negotiation versions reached'
      USING ERRCODE = '22023';
  END IF;

  IF now() > v_q.valid_until THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Quotation validity has expired'
      USING ERRCODE = '22023';
  END IF;

  v_seq := jsonb_array_length(v_q.negotiation_history) + 1;
  v_entry := jsonb_build_object(
    'seq', v_seq,
    'actor', 'company',
    'action', 'counter',
    'amount', v_amount,
    'note', v_note,
    'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );

  UPDATE public.quotations
  SET
    status = 'countered_by_company',
    negotiation_history = negotiation_history || jsonb_build_array(v_entry)
  WHERE id = p_quotation_id;

  UPDATE public.rfqs
  SET status = 'negotiating'
  WHERE id = v_rfq.id;

  RETURN 'countered_by_company'::public.quotation_status;
END;
$$;

REVOKE ALL ON FUNCTION public.counter_quotation(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.counter_quotation(uuid, numeric, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.revise_quotation(
  p_quotation_id uuid,
  p_revised_amount numeric,
  p_line_items jsonb,
  p_note text DEFAULT NULL,
  p_valid_until timestamptz DEFAULT NULL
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
  v_rfq_id uuid;
  v_rfq public.rfqs%ROWTYPE;
  v_q public.quotations%ROWTYPE;
  v_event_status public.event_status;
  v_event_deleted timestamptz;
  v_valid_until timestamptz;
  v_amount numeric(12, 2);
  v_line_items jsonb;
  v_unused_inc text;
  v_unused_exc text;
  v_unused_terms text;
  v_note text;
  v_seq int;
  v_next_rev int;
  v_entry jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'vendor' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active vendor accounts may revise quotations'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_vendor
  FROM public.vendors
  WHERE owner_id = v_uid AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND OR v_vendor.verification_status <> 'verified' THEN
    RAISE EXCEPTION 'VERIFICATION_REQUIRED: Vendor KYC verification is required to revise quotations'
      USING ERRCODE = '42501';
  END IF;

  v_note := NULLIF(btrim(COALESCE(p_note, '')), '');
  IF v_note IS NOT NULL THEN
    IF char_length(v_note) > 1000 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Revision note must be at most 1000 characters'
        USING ERRCODE = '22023';
    END IF;
    v_note := public.redact_contact_info(v_note);
    IF char_length(v_note) > 1000 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Revision note exceeds 1000 characters after contact redaction'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  SELECT rfq_id INTO v_rfq_id
  FROM public.quotations
  WHERE id = p_quotation_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Quotation not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT *
  INTO v_rfq
  FROM public.rfqs
  WHERE id = v_rfq_id
  FOR UPDATE;

  SELECT *
  INTO v_q
  FROM public.quotations
  WHERE id = p_quotation_id
  FOR UPDATE;

  IF v_q.vendor_id <> v_vendor.id THEN
    RAISE EXCEPTION 'FORBIDDEN: You do not own this quotation' USING ERRCODE = '42501';
  END IF;

  IF v_rfq.status <> 'negotiating' OR v_q.status <> 'countered_by_company' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Quotation can only be revised after a company counter-offer'
      USING ERRCODE = '22023';
  END IF;

  IF v_q.revision_number >= 5 THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Maximum of 5 negotiation versions reached'
      USING ERRCODE = '22023';
  END IF;

  SELECT status, deleted_at
  INTO v_event_status, v_event_deleted
  FROM public.events
  WHERE id = v_rfq.event_id;

  IF NOT FOUND OR v_event_deleted IS NOT NULL OR v_event_status NOT IN ('awarded', 'in_progress') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Parent event is no longer active for sourcing'
      USING ERRCODE = '22023';
  END IF;

  v_valid_until := COALESCE(p_valid_until, now() + interval '7 days');

  SELECT out_amount, out_line_items, out_inclusions, out_exclusions, out_terms
  INTO v_amount, v_line_items, v_unused_inc, v_unused_exc, v_unused_terms
  FROM public._validate_and_redact_quotation_payload(
    p_revised_amount,
    p_line_items,
    NULL,
    NULL,
    NULL,
    v_valid_until
  );

  v_next_rev := v_q.revision_number + 1;
  v_seq := jsonb_array_length(v_q.negotiation_history) + 1;
  v_entry := jsonb_build_object(
    'seq', v_seq,
    'actor', 'vendor',
    'action', 'revise',
    'amount', v_amount,
    'note', v_note,
    'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );

  -- Revision consumes NO extra monthly quotation quota (D4)
  UPDATE public.quotations
  SET
    quoted_amount = v_amount,
    line_items = v_line_items,
    revision_number = v_next_rev,
    status = 'revised_by_vendor',
    valid_until = v_valid_until,
    negotiation_history = negotiation_history || jsonb_build_array(v_entry)
  WHERE id = p_quotation_id;

  RETURN v_next_rev;
END;
$$;

REVOKE ALL ON FUNCTION public.revise_quotation(uuid, numeric, jsonb, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revise_quotation(uuid, numeric, jsonb, text, timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.withdraw_quotation(
  p_quotation_id uuid,
  p_note text DEFAULT NULL
)
RETURNS public.quotation_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_vendor_id uuid;
  v_rfq_id uuid;
  v_rfq public.rfqs%ROWTYPE;
  v_q public.quotations%ROWTYPE;
  v_note text;
  v_seq int;
  v_entry jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'vendor' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active vendor accounts may withdraw quotations'
      USING ERRCODE = '42501';
  END IF;

  SELECT id INTO v_vendor_id
  FROM public.vendors
  WHERE owner_id = v_uid AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN: Vendor profile not found' USING ERRCODE = '42501';
  END IF;

  v_note := NULLIF(btrim(COALESCE(p_note, '')), '');
  IF v_note IS NOT NULL THEN
    IF char_length(v_note) > 300 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Withdrawal note must be at most 300 characters'
        USING ERRCODE = '22023';
    END IF;
    v_note := public.redact_contact_info(v_note);
    IF char_length(v_note) > 300 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Withdrawal note exceeds 300 characters after contact redaction'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  SELECT rfq_id INTO v_rfq_id
  FROM public.quotations
  WHERE id = p_quotation_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Quotation not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT *
  INTO v_rfq
  FROM public.rfqs
  WHERE id = v_rfq_id
  FOR UPDATE;

  SELECT *
  INTO v_q
  FROM public.quotations
  WHERE id = p_quotation_id
  FOR UPDATE;

  IF v_q.vendor_id <> v_vendor_id THEN
    RAISE EXCEPTION 'FORBIDDEN: You do not own this quotation' USING ERRCODE = '42501';
  END IF;

  IF v_q.status NOT IN ('submitted', 'countered_by_company', 'revised_by_vendor')
     OR v_rfq.status NOT IN ('quoted', 'negotiating') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Quotation cannot be withdrawn in its current state'
      USING ERRCODE = '22023';
  END IF;

  v_seq := jsonb_array_length(v_q.negotiation_history) + 1;
  v_entry := jsonb_build_object(
    'seq', v_seq,
    'actor', 'vendor',
    'action', 'withdraw',
    'amount', NULL,
    'note', v_note,
    'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );

  UPDATE public.quotations
  SET
    status = 'withdrawn',
    negotiation_history = negotiation_history || jsonb_build_array(v_entry)
  WHERE id = p_quotation_id;

  UPDATE public.rfqs
  SET
    status = 'declined',
    decline_reason = v_note
  WHERE id = v_rfq.id;

  RETURN 'withdrawn'::public.quotation_status;
END;
$$;

REVOKE ALL ON FUNCTION public.withdraw_quotation(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.withdraw_quotation(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_quotation_commission_rate(p_quotation_id uuid)
RETURNS numeric(5, 2)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_company_id uuid;
  v_vendor_owner_id uuid;
  v_rate numeric(5, 2);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  v_company_id := public.current_company_id();
  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active company accounts may inspect quotation fee preview'
      USING ERRCODE = '42501';
  END IF;

  SELECT v.owner_id
  INTO v_vendor_owner_id
  FROM public.quotations q
  JOIN public.rfqs r ON r.id = q.rfq_id
  JOIN public.vendors v ON v.id = q.vendor_id
  WHERE q.id = p_quotation_id
    AND r.company_id = v_company_id
    AND v.deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Quotation not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT sp.commission_rate_pct
  INTO v_rate
  FROM public.subscriptions s
  JOIN public.subscription_plans sp ON sp.id = s.plan_id
  WHERE s.subscriber_id = v_vendor_owner_id
    AND (
      s.status IN ('trialing', 'active')
      OR (s.status = 'past_due' AND (s.grace_period_end IS NULL OR s.grace_period_end >= now()))
    )
  LIMIT 1;

  IF NOT FOUND THEN
    SELECT sp.commission_rate_pct
    INTO v_rate
    FROM public.subscription_plans sp
    WHERE sp.code = 'vendor_free'
    LIMIT 1;
  END IF;

  RETURN COALESCE(v_rate, 5.00);
END;
$$;

REVOKE ALL ON FUNCTION public.get_quotation_commission_rate(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_quotation_commission_rate(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.accept_quotation(p_quotation_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_company public.companies%ROWTYPE;
  v_rfq_id uuid;
  v_event_id uuid;
  v_event public.events%ROWTYPE;
  v_rfq public.rfqs%ROWTYPE;
  v_q public.quotations%ROWTYPE;
  v_vendor public.vendors%ROWTYPE;
  v_vendor_active boolean := false;
  v_commission_rate_pct numeric(5, 2);
  v_today_dhaka date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_seq_val bigint;
  v_seq_str text;
  v_booking_ref text;
  v_delivery_address text;
  v_booking_id uuid;
  v_hist_seq int;
  v_accept_entry jsonb;
  v_milestones jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'company' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active company accounts may accept quotations'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_company
  FROM public.companies
  WHERE owner_id = v_uid AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND OR v_company.verification_status <> 'verified' THEN
    RAISE EXCEPTION 'VERIFICATION_REQUIRED: Company KYC verification is required to accept quotations'
      USING ERRCODE = '42501';
  END IF;

  SELECT q.rfq_id, r.event_id
  INTO v_rfq_id, v_event_id
  FROM public.quotations q
  JOIN public.rfqs r ON r.id = q.rfq_id
  WHERE q.id = p_quotation_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Quotation not found' USING ERRCODE = 'P0002';
  END IF;

  -- Deadlock-free lock order: events -> rfqs -> quotations -> vendors
  SELECT *
  INTO v_event
  FROM public.events
  WHERE id = v_event_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Parent event not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT *
  INTO v_rfq
  FROM public.rfqs
  WHERE id = v_rfq_id
  FOR UPDATE;

  SELECT *
  INTO v_q
  FROM public.quotations
  WHERE id = p_quotation_id
  FOR UPDATE;

  IF v_rfq.company_id <> v_company.id OR v_event.awarded_company_id IS DISTINCT FROM v_company.id THEN
    RAISE EXCEPTION 'FORBIDDEN: You do not own this RFQ or awarded event' USING ERRCODE = '42501';
  END IF;

  IF v_event.status NOT IN ('awarded', 'in_progress') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Parent event is not awarded or in progress'
      USING ERRCODE = '22023';
  END IF;

  IF v_rfq.status NOT IN ('quoted', 'negotiating')
     OR v_q.status NOT IN ('submitted', 'revised_by_vendor') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Only submitted or revised quotations on active RFQs can be accepted'
      USING ERRCODE = '22023';
  END IF;

  IF v_q.valid_until <= now() THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Quotation validity has expired'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_vendor
  FROM public.vendors
  WHERE id = v_rfq.vendor_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'VERIFICATION_REQUIRED: Vendor account is deleted or unavailable'
      USING ERRCODE = '42501';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = v_vendor.owner_id AND p.role = 'vendor' AND p.is_active = true AND p.deleted_at IS NULL
  ) INTO v_vendor_active;

  IF NOT v_vendor_active OR v_vendor.verification_status <> 'verified' THEN
    RAISE EXCEPTION 'VERIFICATION_REQUIRED: Vendor must still be verified and active'
      USING ERRCODE = '42501';
  END IF;

  -- Check vendor availability & confirmed/in_delivery/delivered booking conflicts
  -- (pending_advance bookings of other companies intentionally do NOT block per D8)
  IF EXISTS (
    SELECT 1 FROM public.vendor_availability va
    WHERE va.vendor_id = v_vendor.id
      AND va.available_date = v_rfq.service_date
      AND va.status IN ('booked', 'blocked')
  ) THEN
    RAISE EXCEPTION 'DATE_UNAVAILABLE: Vendor calendar is booked or blocked on %', v_rfq.service_date
      USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.bookings b
    WHERE b.vendor_id = v_vendor.id
      AND b.status IN ('confirmed', 'in_delivery', 'delivered')
      AND v_rfq.service_date BETWEEN b.service_date AND COALESCE(b.service_end_date, b.service_date)
  ) THEN
    RAISE EXCEPTION 'DATE_UNAVAILABLE: Vendor already has a confirmed booking covering %', v_rfq.service_date
      USING ERRCODE = 'P0001';
  END IF;

  -- Snapshot commission rate from the VENDOR owner's current subscription plan (past_due grace included, fallback vendor_free)
  SELECT sp.commission_rate_pct
  INTO v_commission_rate_pct
  FROM public.subscriptions s
  JOIN public.subscription_plans sp ON sp.id = s.plan_id
  WHERE s.subscriber_id = v_vendor.owner_id
    AND (
      s.status IN ('trialing', 'active')
      OR (s.status = 'past_due' AND (s.grace_period_end IS NULL OR s.grace_period_end >= now()))
    )
  LIMIT 1;

  IF NOT FOUND THEN
    SELECT sp.commission_rate_pct
    INTO v_commission_rate_pct
    FROM public.subscription_plans sp
    WHERE sp.code = 'vendor_free'
    LIMIT 1;
  END IF;

  v_commission_rate_pct := COALESCE(v_commission_rate_pct, 5.00);

  v_seq_val := nextval('public.booking_ref_seq');
  v_seq_str := CASE
    WHEN v_seq_val < 100000 THEN lpad(v_seq_val::text, 5, '0')
    ELSE v_seq_val::text
  END;
  v_booking_ref := 'BK-' || to_char(v_today_dhaka, 'YYMMDD') || '-' || v_seq_str;

  v_delivery_address := COALESCE(
    NULLIF(btrim(v_event.address_line), ''),
    NULLIF(
      concat_ws(
        ', ',
        NULLIF(btrim(v_event.venue_name), ''),
        NULLIF(btrim(v_event.district), ''),
        NULLIF(btrim(v_event.division), '')
      ),
      ''
    ),
    v_rfq.delivery_location
  );

  v_hist_seq := jsonb_array_length(v_q.negotiation_history) + 1;
  v_accept_entry := jsonb_build_object(
    'seq', v_hist_seq,
    'actor', 'company',
    'action', 'accept',
    'amount', v_q.quoted_amount,
    'note', NULL,
    'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );

  -- 1) Accept quotation
  UPDATE public.quotations
  SET
    status = 'accepted',
    accepted_at = now(),
    negotiation_history = negotiation_history || jsonb_build_array(v_accept_entry)
  WHERE id = v_q.id;

  -- 2) Accept RFQ
  UPDATE public.rfqs
  SET status = 'accepted'
  WHERE id = v_rfq.id;

  -- 3) Create booking in pending_advance (vendor_availability lock happens when advance is funded in S8/S11)
  INSERT INTO public.bookings (
    booking_reference,
    event_id,
    company_id,
    vendor_id,
    rfq_id,
    quotation_id,
    vendor_service_id,
    service_date,
    service_end_date,
    agreed_amount,
    commission_rate_pct,
    delivery_address,
    special_instructions,
    status
  ) VALUES (
    v_booking_ref,
    v_rfq.event_id,
    v_rfq.company_id,
    v_rfq.vendor_id,
    v_rfq.id,
    v_q.id,
    v_rfq.vendor_service_id,
    v_rfq.service_date,
    NULL,
    v_q.quoted_amount,
    v_commission_rate_pct,
    v_delivery_address,
    NULL,
    'pending_advance'
  )
  RETURNING id INTO v_booking_id;

  -- 4) Generate 3 Track 2 company_to_vendor escrow milestones
  WITH inserted AS (
    INSERT INTO public.escrow_milestones (
      track,
      event_id,
      bid_id,
      booking_id,
      payer_id,
      payee_id,
      milestone_type,
      title,
      sequence_order,
      percentage,
      gross_amount,
      commission_rate_pct,
      commission_amount,
      net_payout_amount,
      due_date,
      status
    )
    SELECT
      'company_to_vendor'::public.escrow_track,
      v_rfq.event_id,
      NULL,
      v_booking_id,
      v_company.owner_id,
      v_vendor.owner_id,
      sched.milestone_type,
      sched.title,
      sched.sequence_order,
      sched.percentage,
      sched.gross_amount,
      sched.commission_rate_pct,
      sched.commission_amount,
      sched.net_payout_amount,
      sched.due_date,
      'pending'::public.milestone_status
    FROM public.calculate_milestone_schedule(
      v_q.quoted_amount,
      v_commission_rate_pct,
      v_rfq.service_date,
      NULL,
      v_today_dhaka
    ) AS sched
    RETURNING
      id,
      track,
      event_id,
      booking_id,
      milestone_type,
      title,
      sequence_order,
      percentage,
      gross_amount,
      commission_rate_pct,
      commission_amount,
      net_payout_amount,
      due_date,
      status
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(inserted) ORDER BY inserted.sequence_order), '[]'::jsonb)
  INTO v_milestones
  FROM inserted;

  RETURN jsonb_build_object(
    'booking_id', v_booking_id,
    'booking_reference', v_booking_ref,
    'agreed_amount', v_q.quoted_amount,
    'commission_rate_pct', v_commission_rate_pct,
    'delivery_address', v_delivery_address,
    'service_date', v_rfq.service_date,
    'status', 'pending_advance',
    'milestones', v_milestones
  );
END;
$$;

REVOKE ALL ON FUNCTION public.accept_quotation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_quotation(uuid) TO authenticated;
