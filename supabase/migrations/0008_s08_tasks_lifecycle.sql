-- ============================================================================
-- PlanKori — Slice S8 Migration: Booking Lifecycle, Date Locking,
--            Execution Checklist (event_tasks) & Event Completion Sign-Off
-- File: supabase/migrations/0008_s08_tasks_lifecycle.sql
-- Prerequisite: 0001..0007 migrations applied
-- Target: Hosted Supabase PostgreSQL 15+ (Apply via Supabase SQL Editor)
-- Decisions Applied:
--   D1:  event_tasks table + task_status enum; REVOKE ALL from anon/authenticated,
--        GRANT SELECT only; zero client INSERT/UPDATE/DELETE policies/privileges.
--   D2:  Remove host branch from event_tasks_select; create owner-rights masked
--        views public.host_event_tasks and public.host_event_booking_status.
--   D3:  Booking lifecycle RPCs (start_delivery, mark_delivered,
--        confirm_booking_completed, cancel_booking) + bookings.delivery_note +
--        milestone_status 'cancelled' value + audit_logs entry on cancel.
--   D4:  Service-role-only date-locking RPCs (confirm_booking,
--        release_booking_dates); confirm_booking overwrites tentative/blocked
--        rows & clears notes, rejects conflicting booked dates atomically.
--   D5:  Fix S1/S2 guard triggers (protect_profile/company/vendor_sensitive_columns)
--        to SECURITY INVOKER testing current_user IN ('authenticated','anon') AND NOT is_admin().
--   D6:  events.ready_for_completion_at + mark_event_ready & confirm_event_completed RPCs.
--   D7:  Checklist RPCs (upsert_event_task, set_task_status, reorder_event_tasks)
--        with event row lock, 100-task cap, contact redaction, and vendor bounds.
-- ============================================================================

-- 1. TOP-LEVEL ENUM VALUE ADDITION (D3)
ALTER TYPE public.milestone_status ADD VALUE IF NOT EXISTS 'cancelled';

-- 2. S8 ENUMERATED TYPE (D1)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'task_status') THEN
    CREATE TYPE public.task_status AS ENUM (
      'todo',
      'in_progress',
      'blocked',
      'done',
      'cancelled'
    );
  END IF;
END;
$$;

-- 3. COLUMN ADDITIONS ON bookings & events (D3, D6)
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS delivery_note text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_bookings_delivery_note_len') THEN
    ALTER TABLE public.bookings
      ADD CONSTRAINT chk_bookings_delivery_note_len
      CHECK (delivery_note IS NULL OR char_length(delivery_note) <= 1000);
  END IF;
END;
$$;

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS ready_for_completion_at timestamptz NULL;

-- Protect ready_for_completion_at from direct client modification in enforce_events_rules()
CREATE OR REPLACE FUNCTION public.enforce_events_rules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_draft_count int;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'draft' AND NEW.deleted_at IS NULL THEN
      PERFORM pg_advisory_xact_lock(hashtext('events_draft_limit:' || NEW.host_id::text));
      SELECT count(*)
      INTO v_draft_count
      FROM public.events
      WHERE host_id = NEW.host_id
        AND status = 'draft'
        AND deleted_at IS NULL;

      IF v_draft_count >= 20 THEN
        RAISE EXCEPTION 'VALIDATION_ERROR: Maximum of 20 draft events allowed per host'
          USING ERRCODE = '22023';
      END IF;
    END IF;

    IF current_user IN ('authenticated', 'anon') AND NOT public.is_admin() THEN
      IF NEW.status <> 'draft'
         OR NEW.is_invite_only <> false
         OR NEW.winning_bid_id IS NOT NULL
         OR NEW.awarded_company_id IS NOT NULL
         OR NEW.agreed_total_amount IS NOT NULL
         OR NEW.cancellation_reason IS NOT NULL
         OR NEW.cancelled_by IS NOT NULL
         OR NEW.cancelled_at IS NOT NULL
         OR NEW.ready_for_completion_at IS NOT NULL
         OR NEW.completed_at IS NOT NULL
         OR NEW.deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'FORBIDDEN: Restricted event columns cannot be set directly on insert'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE'
  IF current_user IN ('authenticated', 'anon') AND NOT public.is_admin() THEN
    IF OLD.status NOT IN ('draft', 'published') THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Events can only be edited while draft or published'
        USING ERRCODE = '22023';
    END IF;

    IF NEW.host_id IS DISTINCT FROM OLD.host_id
       OR NEW.status IS DISTINCT FROM OLD.status
       OR NEW.is_invite_only IS DISTINCT FROM OLD.is_invite_only
       OR NEW.winning_bid_id IS DISTINCT FROM OLD.winning_bid_id
       OR NEW.awarded_company_id IS DISTINCT FROM OLD.awarded_company_id
       OR NEW.agreed_total_amount IS DISTINCT FROM OLD.agreed_total_amount
       OR NEW.cancellation_reason IS DISTINCT FROM OLD.cancellation_reason
       OR NEW.cancelled_by IS DISTINCT FROM OLD.cancelled_by
       OR NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at
       OR NEW.ready_for_completion_at IS DISTINCT FROM OLD.ready_for_completion_at
       OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
       OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
      RAISE EXCEPTION 'FORBIDDEN: Protected event columns cannot be modified directly'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.status = 'published' THEN
      -- S4 D6: Lock ALL content edits by non-admin host once at least one active bid exists
      IF EXISTS (
        SELECT 1 FROM public.bids b
        WHERE b.event_id = OLD.id
          AND b.status IN ('submitted', 'shortlisted')
      ) THEN
        RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Published events cannot be edited while active bids exist'
          USING ERRCODE = '22023';
      END IF;

      IF NEW.category_id IS DISTINCT FROM OLD.category_id
         OR NEW.event_date IS DISTINCT FROM OLD.event_date
         OR NEW.event_end_date IS DISTINCT FROM OLD.event_end_date
         OR NEW.division IS DISTINCT FROM OLD.division
         OR NEW.district IS DISTINCT FROM OLD.district
         OR NEW.guest_count IS DISTINCT FROM OLD.guest_count
         OR NEW.budget_min IS DISTINCT FROM OLD.budget_min
         OR NEW.budget_max IS DISTINCT FROM OLD.budget_max
         OR NEW.bidding_deadline IS DISTINCT FROM OLD.bidding_deadline THEN
        RAISE EXCEPTION 'VALIDATION_ERROR: Only title, description, venue_name, address_line, and start_time may change after publishing'
          USING ERRCODE = '22023';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_events_rules() FROM PUBLIC, anon, authenticated;

-- Extend company_awarded_events view (append ready_for_completion_at, completed_at at the end)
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
  e.created_at,
  e.ready_for_completion_at,
  e.completed_at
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

-- 4. EVENT TASKS TABLE, INDEXES, TRIGGER, RLS & PRIVILEGES (D1, D2)
CREATE TABLE IF NOT EXISTS public.event_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  booking_id uuid REFERENCES public.bookings(id) ON DELETE SET NULL,
  assigned_to_profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  title text NOT NULL,
  description text,
  due_at timestamptz,
  status public.task_status NOT NULL DEFAULT 'todo',
  is_visible_to_host boolean NOT NULL DEFAULT true,
  display_order int NOT NULL DEFAULT 0,
  completed_at timestamptz,
  completed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_event_tasks_title_len') THEN
    ALTER TABLE public.event_tasks
      ADD CONSTRAINT chk_event_tasks_title_len
      CHECK (char_length(btrim(title)) BETWEEN 3 AND 150);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_event_tasks_description_len') THEN
    ALTER TABLE public.event_tasks
      ADD CONSTRAINT chk_event_tasks_description_len
      CHECK (description IS NULL OR char_length(description) <= 1000);
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_event_tasks_event
  ON public.event_tasks (event_id, display_order);

CREATE INDEX IF NOT EXISTS idx_event_tasks_company
  ON public.event_tasks (company_id, event_id, display_order);

CREATE INDEX IF NOT EXISTS idx_event_tasks_booking
  ON public.event_tasks (booking_id)
  WHERE booking_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_event_tasks_updated_at ON public.event_tasks;
CREATE TRIGGER trg_event_tasks_updated_at
  BEFORE UPDATE ON public.event_tasks
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.event_tasks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "event_tasks_select" ON public.event_tasks;
DROP POLICY IF EXISTS "event_tasks_insert_company" ON public.event_tasks;
DROP POLICY IF EXISTS "event_tasks_update" ON public.event_tasks;
DROP POLICY IF EXISTS "event_tasks_delete" ON public.event_tasks;

-- D2: NO host branch on base event_tasks table; host reads strictly via public.host_event_tasks
CREATE POLICY "event_tasks_select" ON public.event_tasks
  FOR SELECT USING (
    public.is_admin()
    OR company_id = public.current_company_id()
    OR (
      booking_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.bookings bk
        WHERE bk.id = event_tasks.booking_id
          AND bk.vendor_id = public.current_vendor_id()
      )
    )
  );

-- D1: SELECT-only for authenticated; zero direct INSERT/UPDATE/DELETE privileges
REVOKE ALL ON TABLE public.event_tasks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.event_tasks TO authenticated;

-- 5. SAFE HOST MASKED VIEWS (D2)
CREATE OR REPLACE VIEW public.host_event_tasks
WITH (security_barrier = true)
AS
SELECT
  et.id,
  et.event_id,
  et.title,
  et.description,
  et.due_at,
  et.status,
  et.display_order,
  et.completed_at
FROM public.event_tasks et
JOIN public.events e ON e.id = et.event_id
WHERE e.host_id = auth.uid()
  AND e.deleted_at IS NULL
  AND et.is_visible_to_host = true
  AND et.status <> 'cancelled';

REVOKE ALL ON public.host_event_tasks FROM PUBLIC, anon;
GRANT SELECT ON public.host_event_tasks TO authenticated, service_role;

CREATE OR REPLACE VIEW public.host_event_booking_status
WITH (security_barrier = true)
AS
SELECT
  bk.event_id,
  r.category_id AS vendor_category_id,
  bk.status,
  bk.service_date
FROM public.bookings bk
JOIN public.events e ON e.id = bk.event_id
JOIN public.rfqs r ON r.id = bk.rfq_id
WHERE e.host_id = auth.uid()
  AND e.deleted_at IS NULL
  AND bk.status <> 'cancelled';

REVOKE ALL ON public.host_event_booking_status FROM PUBLIC, anon;
GRANT SELECT ON public.host_event_booking_status TO authenticated, service_role;

-- 6. FIX S1/S2 GUARD TRIGGERS (D5)
-- SECURITY INVOKER so direct client writes (current_user IN ('authenticated', 'anon'))
-- are blocked while trusted SECURITY DEFINER RPCs (running as function owner) succeed.
CREATE OR REPLACE FUNCTION public.protect_profile_sensitive_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') AND NOT public.is_admin() THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Only admin may change profile role';
    END IF;
    IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION 'Only admin may change is_active';
    END IF;
    IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
      RAISE EXCEPTION 'Only admin may change deleted_at directly';
    END IF;
    IF NEW.email IS DISTINCT FROM OLD.email THEN
      RAISE EXCEPTION 'Only admin may change profile email directly';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_profile_sensitive_columns() FROM PUBLIC, anon, authenticated;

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

-- 7. SERVICE-ROLE-ONLY DATE LOCKING & RELEASE RPCs (D4)
CREATE OR REPLACE FUNCTION public.confirm_booking(p_booking_id uuid)
RETURNS public.booking_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_booking public.bookings%ROWTYPE;
  v_vendor public.vendors%ROWTYPE;
  v_start_date date;
  v_end_date date;
  v_expected_days int;
  v_written_days int;
BEGIN
  IF p_booking_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Booking ID is required' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_booking
  FROM public.bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Booking not found' USING ERRCODE = 'P0002';
  END IF;

  -- Idempotent on already confirmed bookings
  IF v_booking.status = 'confirmed' THEN
    RETURN 'confirmed'::public.booking_status;
  END IF;

  IF v_booking.status <> 'pending_advance' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Booking can only be confirmed from pending_advance'
      USING ERRCODE = '22023';
  END IF;

  -- Lock vendor row to serialize concurrent date locks and set_vendor_availability
  SELECT *
  INTO v_vendor
  FROM public.vendors
  WHERE id = v_booking.vendor_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Vendor not found' USING ERRCODE = 'P0002';
  END IF;

  v_start_date := v_booking.service_date;
  v_end_date := COALESCE(v_booking.service_end_date, v_booking.service_date);
  v_expected_days := (v_end_date - v_start_date) + 1;

  INSERT INTO public.vendor_availability (
    vendor_id,
    available_date,
    status,
    booking_id,
    note
  )
  SELECT
    v_booking.vendor_id,
    d::date,
    'booked'::public.availability_status,
    v_booking.id,
    NULL
  FROM generate_series(v_start_date, v_end_date, interval '1 day') AS d
  ON CONFLICT (vendor_id, available_date)
  DO UPDATE SET
    status = 'booked'::public.availability_status,
    booking_id = EXCLUDED.booking_id,
    note = NULL,
    updated_at = now()
  WHERE NOT (
    public.vendor_availability.status = 'booked'
    AND public.vendor_availability.booking_id IS DISTINCT FROM EXCLUDED.booking_id
  );

  GET DIAGNOSTICS v_written_days = ROW_COUNT;

  IF v_written_days <> v_expected_days THEN
    RAISE EXCEPTION 'DATE_UNAVAILABLE: One or more service dates are already booked by another booking'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.bookings
  SET
    status = 'confirmed'::public.booking_status,
    confirmed_at = now()
  WHERE id = v_booking.id;

  RETURN 'confirmed'::public.booking_status;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_booking(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_booking(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.release_booking_dates(p_booking_id uuid)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_booking public.bookings%ROWTYPE;
  v_deleted_count int := 0;
BEGIN
  IF p_booking_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Booking ID is required' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_booking
  FROM public.bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Booking not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM 1
  FROM public.vendors
  WHERE id = v_booking.vendor_id
  FOR UPDATE;

  DELETE FROM public.vendor_availability
  WHERE vendor_id = v_booking.vendor_id
    AND booking_id = p_booking_id;

  GET DIAGNOSTICS v_deleted_count = ROW_COUNT;
  RETURN v_deleted_count;
END;
$$;

REVOKE ALL ON FUNCTION public.release_booking_dates(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_booking_dates(uuid) TO service_role;

-- 8. BOOKING LIFECYCLE RPCs (D3)
CREATE OR REPLACE FUNCTION public.start_delivery(p_booking_id uuid)
RETURNS public.booking_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_vendor public.vendors%ROWTYPE;
  v_booking public.bookings%ROWTYPE;
  v_today_dhaka date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'vendor' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active vendor accounts may start delivery'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_vendor
  FROM public.vendors
  WHERE owner_id = v_uid AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN: Vendor profile not found' USING ERRCODE = '42501';
  END IF;

  IF v_vendor.verification_status = 'suspended' THEN
    RAISE EXCEPTION 'FORBIDDEN: Suspended vendors cannot manage deliveries'
      USING ERRCODE = '42501';
  END IF;

  IF p_booking_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Booking ID is required' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_booking
  FROM public.bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Booking not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_booking.vendor_id <> v_vendor.id THEN
    RAISE EXCEPTION 'FORBIDDEN: You do not own this booking' USING ERRCODE = '42501';
  END IF;

  IF v_booking.status <> 'confirmed' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Delivery can only start from confirmed status'
      USING ERRCODE = '22023';
  END IF;

  IF v_today_dhaka < (v_booking.service_date - 1) THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Delivery can only start from one day before service date (%) in Asia/Dhaka', (v_booking.service_date - 1)
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.bookings
  SET status = 'in_delivery'::public.booking_status
  WHERE id = v_booking.id;

  RETURN 'in_delivery'::public.booking_status;
END;
$$;

REVOKE ALL ON FUNCTION public.start_delivery(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_delivery(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_delivered(
  p_booking_id uuid,
  p_note text DEFAULT NULL
)
RETURNS public.booking_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_vendor public.vendors%ROWTYPE;
  v_booking public.bookings%ROWTYPE;
  v_note text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'vendor' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active vendor accounts may mark bookings delivered'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_vendor
  FROM public.vendors
  WHERE owner_id = v_uid AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN: Vendor profile not found' USING ERRCODE = '42501';
  END IF;

  IF v_vendor.verification_status = 'suspended' THEN
    RAISE EXCEPTION 'FORBIDDEN: Suspended vendors cannot mark deliveries'
      USING ERRCODE = '42501';
  END IF;

  IF p_booking_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Booking ID is required' USING ERRCODE = '22023';
  END IF;

  v_note := NULLIF(btrim(COALESCE(p_note, '')), '');
  IF v_note IS NOT NULL THEN
    IF char_length(v_note) > 1000 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Delivery note must be at most 1000 characters'
        USING ERRCODE = '22023';
    END IF;
    v_note := public.redact_contact_info(v_note);
    IF char_length(v_note) > 1000 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Delivery note exceeds 1000 characters after contact redaction'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  SELECT *
  INTO v_booking
  FROM public.bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Booking not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_booking.vendor_id <> v_vendor.id THEN
    RAISE EXCEPTION 'FORBIDDEN: You do not own this booking' USING ERRCODE = '42501';
  END IF;

  IF v_booking.status <> 'in_delivery' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Booking must be in_delivery before marking delivered'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.bookings
  SET
    status = 'delivered'::public.booking_status,
    delivered_at = now(),
    delivery_note = v_note
  WHERE id = v_booking.id;

  RETURN 'delivered'::public.booking_status;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_delivered(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_delivered(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_booking_completed(p_booking_id uuid)
RETURNS public.booking_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_company public.companies%ROWTYPE;
  v_booking public.bookings%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'company' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active company accounts may confirm booking completion'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_company
  FROM public.companies
  WHERE owner_id = v_uid AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN: Company profile not found' USING ERRCODE = '42501';
  END IF;

  IF v_company.verification_status = 'suspended' THEN
    RAISE EXCEPTION 'FORBIDDEN: Suspended companies cannot complete bookings'
      USING ERRCODE = '42501';
  END IF;

  IF p_booking_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Booking ID is required' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_booking
  FROM public.bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Booking not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_booking.company_id <> v_company.id THEN
    RAISE EXCEPTION 'FORBIDDEN: You do not own this booking' USING ERRCODE = '42501';
  END IF;

  IF v_booking.status <> 'delivered' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Booking must be delivered before confirming completion'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.escrow_milestones m
    WHERE m.booking_id = v_booking.id
      AND m.status = 'disputed'
  ) THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Cannot complete a booking with a disputed escrow milestone'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.bookings
  SET
    status = 'completed'::public.booking_status,
    completed_at = now()
  WHERE id = v_booking.id;

  -- Guard trigger protect_vendor_sensitive_columns allows SECURITY DEFINER owner writes (D5)
  UPDATE public.vendors
  SET completed_bookings_count = completed_bookings_count + 1
  WHERE id = v_booking.vendor_id;

  RETURN 'completed'::public.booking_status;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_booking_completed(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_booking_completed(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_booking(
  p_booking_id uuid,
  p_reason text
)
RETURNS public.booking_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_company public.companies%ROWTYPE;
  v_vendor public.vendors%ROWTYPE;
  v_booking public.bookings%ROWTYPE;
  v_reason text;
  v_now timestamptz := now();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role NOT IN ('company', 'vendor') THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active company or vendor accounts may cancel bookings'
      USING ERRCODE = '42501';
  END IF;

  IF p_booking_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Booking ID is required' USING ERRCODE = '22023';
  END IF;

  v_reason := NULLIF(btrim(COALESCE(p_reason, '')), '');
  IF v_reason IS NULL OR char_length(v_reason) < 10 OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Cancellation reason must be between 10 and 500 characters'
      USING ERRCODE = '22023';
  END IF;
  v_reason := public.redact_contact_info(v_reason);
  IF char_length(v_reason) < 10 OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Cancellation reason must be between 10 and 500 characters after contact redaction'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_booking
  FROM public.bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Booking not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_role = 'company' THEN
    SELECT * INTO v_company
    FROM public.companies
    WHERE owner_id = v_uid AND deleted_at IS NULL
    LIMIT 1;

    IF NOT FOUND OR v_company.id <> v_booking.company_id THEN
      RAISE EXCEPTION 'FORBIDDEN: You are not a party to this booking' USING ERRCODE = '42501';
    END IF;
    IF v_company.verification_status = 'suspended' THEN
      RAISE EXCEPTION 'FORBIDDEN: Suspended companies cannot cancel bookings' USING ERRCODE = '42501';
    END IF;
  ELSE
    SELECT * INTO v_vendor
    FROM public.vendors
    WHERE owner_id = v_uid AND deleted_at IS NULL
    LIMIT 1;

    IF NOT FOUND OR v_vendor.id <> v_booking.vendor_id THEN
      RAISE EXCEPTION 'FORBIDDEN: You are not a party to this booking' USING ERRCODE = '42501';
    END IF;
    IF v_vendor.verification_status = 'suspended' THEN
      RAISE EXCEPTION 'FORBIDDEN: Suspended vendors cannot cancel bookings' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_booking.status IN ('confirmed', 'in_delivery', 'delivered') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Cancelling funded bookings with refunds arrives with payments in Slice S11'
      USING ERRCODE = '22023';
  END IF;

  IF v_booking.status <> 'pending_advance' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Booking cannot be cancelled from its current status'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.bookings
  SET
    status = 'cancelled'::public.booking_status,
    cancelled_by = v_uid,
    cancelled_at = v_now,
    cancellation_reason = v_reason
  WHERE id = v_booking.id;

  UPDATE public.escrow_milestones
  SET status = 'cancelled'::public.milestone_status
  WHERE booking_id = v_booking.id
    AND track = 'company_to_vendor';

  INSERT INTO public.audit_logs (
    actor_id,
    actor_role,
    action,
    entity_type,
    entity_id,
    old_values,
    new_values
  ) VALUES (
    v_uid,
    v_role::text,
    'booking_cancelled',
    'booking',
    v_booking.id,
    jsonb_build_object('status', v_booking.status),
    jsonb_build_object(
      'status', 'cancelled',
      'cancelled_by', v_uid,
      'cancelled_at', v_now,
      'cancellation_reason', v_reason
    )
  );

  RETURN 'cancelled'::public.booking_status;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_booking(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_booking(uuid, text) TO authenticated;

-- 9. EVENT COMPLETION SIGN-OFF RPCs (D6)
CREATE OR REPLACE FUNCTION public.mark_event_ready(p_event_id uuid)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_company public.companies%ROWTYPE;
  v_event public.events%ROWTYPE;
  v_today_dhaka date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_effective_end date;
  v_ready_at timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'company' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active company accounts may mark events ready for completion'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_company
  FROM public.companies
  WHERE owner_id = v_uid AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN: Company profile not found' USING ERRCODE = '42501';
  END IF;

  IF v_company.verification_status = 'suspended' THEN
    RAISE EXCEPTION 'FORBIDDEN: Suspended companies cannot mark events ready'
      USING ERRCODE = '42501';
  END IF;

  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Event ID is required' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_event
  FROM public.events
  WHERE id = p_event_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Event not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_event.awarded_company_id IS DISTINCT FROM v_company.id THEN
    RAISE EXCEPTION 'FORBIDDEN: Your company is not the awarded company for this event'
      USING ERRCODE = '42501';
  END IF;

  IF v_event.status <> 'in_progress' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Event must be in_progress to mark ready for completion'
      USING ERRCODE = '22023';
  END IF;

  v_effective_end := COALESCE(v_event.event_end_date, v_event.event_date);
  IF v_effective_end > v_today_dhaka THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Event date (%) has not passed yet in Asia/Dhaka', v_effective_end
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.bookings b
    WHERE b.event_id = v_event.id
      AND b.status NOT IN ('completed', 'cancelled')
  ) THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: All event bookings must be completed or cancelled before marking ready'
      USING ERRCODE = '22023';
  END IF;

  v_ready_at := COALESCE(v_event.ready_for_completion_at, now());
  IF v_event.ready_for_completion_at IS NULL THEN
    UPDATE public.events
    SET ready_for_completion_at = v_ready_at
    WHERE id = v_event.id;
  END IF;

  RETURN v_ready_at;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_event_ready(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_event_ready(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_event_completed(p_event_id uuid)
RETURNS public.event_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_event public.events%ROWTYPE;
  v_today_dhaka date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'host' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active host accounts may confirm event completion'
      USING ERRCODE = '42501';
  END IF;

  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Event ID is required' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_event
  FROM public.events
  WHERE id = p_event_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Event not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_event.host_id <> v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: You do not own this event' USING ERRCODE = '42501';
  END IF;

  IF v_event.status <> 'in_progress' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Event must be in_progress to confirm completion'
      USING ERRCODE = '22023';
  END IF;

  IF v_event.ready_for_completion_at IS NULL THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Awarded company must mark the event ready before completion sign-off'
      USING ERRCODE = '22023';
  END IF;

  IF COALESCE(v_event.event_end_date, v_event.event_date) > v_today_dhaka THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Event date has not passed yet in Asia/Dhaka'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.bookings b
    WHERE b.event_id = v_event.id
      AND b.status NOT IN ('completed', 'cancelled')
  ) THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: All event bookings must be completed or cancelled before confirming event completion'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.events
  SET
    status = 'completed'::public.event_status,
    completed_at = now()
  WHERE id = v_event.id;

  IF v_event.awarded_company_id IS NOT NULL THEN
    -- Guard trigger protect_company_sensitive_columns allows SECURITY DEFINER owner writes (D5)
    UPDATE public.companies
    SET completed_events_count = completed_events_count + 1
    WHERE id = v_event.awarded_company_id;
  END IF;

  RETURN 'completed'::public.event_status;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_event_completed(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_event_completed(uuid) TO authenticated;

-- 10. CHECKLIST RPCs (D7)
-- Deadlock-free lock order: events FOR UPDATE -> event_tasks FOR UPDATE
CREATE OR REPLACE FUNCTION public.upsert_event_task(
  p_event_id uuid,
  p_task_id uuid DEFAULT NULL,
  p_title text DEFAULT NULL,
  p_description text DEFAULT NULL,
  p_due_at timestamptz DEFAULT NULL,
  p_booking_id uuid DEFAULT NULL,
  p_assigned_to_profile_id uuid DEFAULT NULL,
  p_is_visible_to_host boolean DEFAULT true,
  p_status public.task_status DEFAULT 'todo'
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
  v_booking public.bookings%ROWTYPE;
  v_task public.event_tasks%ROWTYPE;
  v_vendor_owner_id uuid;
  v_title text;
  v_desc text;
  v_status public.task_status := COALESCE(p_status, 'todo'::public.task_status);
  v_visible boolean := COALESCE(p_is_visible_to_host, true);
  v_active_count int;
  v_next_order int;
  v_completed_at timestamptz;
  v_completed_by uuid;
  v_task_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'company' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active company accounts may manage event tasks'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_company
  FROM public.companies
  WHERE owner_id = v_uid AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN: Company profile not found' USING ERRCODE = '42501';
  END IF;

  IF v_company.verification_status = 'suspended' THEN
    RAISE EXCEPTION 'FORBIDDEN: Suspended companies cannot manage event tasks'
      USING ERRCODE = '42501';
  END IF;

  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Event ID is required' USING ERRCODE = '22023';
  END IF;

  v_title := btrim(COALESCE(p_title, ''));
  IF char_length(v_title) < 3 OR char_length(v_title) > 150 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Task title must be between 3 and 150 characters'
      USING ERRCODE = '22023';
  END IF;
  v_title := public.redact_contact_info(v_title);
  IF char_length(v_title) < 3 OR char_length(v_title) > 150 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Task title must be between 3 and 150 characters after contact redaction'
      USING ERRCODE = '22023';
  END IF;

  v_desc := NULLIF(btrim(COALESCE(p_description, '')), '');
  IF v_desc IS NOT NULL THEN
    IF char_length(v_desc) > 1000 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Task description must be at most 1000 characters'
        USING ERRCODE = '22023';
    END IF;
    v_desc := public.redact_contact_info(v_desc);
    IF char_length(v_desc) > 1000 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Task description exceeds 1000 characters after contact redaction'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Lock parent event first to serialize task-cap checks and concurrent task writes
  SELECT *
  INTO v_event
  FROM public.events
  WHERE id = p_event_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Event not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_event.awarded_company_id IS DISTINCT FROM v_company.id THEN
    RAISE EXCEPTION 'FORBIDDEN: Your company did not win this event' USING ERRCODE = '42501';
  END IF;

  IF v_event.status NOT IN ('awarded', 'in_progress') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Checklist tasks can only be edited while event is awarded or in_progress'
      USING ERRCODE = '22023';
  END IF;

  IF p_booking_id IS NOT NULL THEN
    SELECT *
    INTO v_booking
    FROM public.bookings
    WHERE id = p_booking_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Linked booking not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_booking.event_id <> p_event_id OR v_booking.company_id <> v_company.id THEN
      RAISE EXCEPTION 'FORBIDDEN: Linked booking does not belong to this event and company'
        USING ERRCODE = '42501';
    END IF;

    IF v_booking.status = 'cancelled' THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Cannot link a task to a cancelled booking'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF p_assigned_to_profile_id IS NOT NULL THEN
    IF p_booking_id IS NOT NULL THEN
      SELECT v.owner_id
      INTO v_vendor_owner_id
      FROM public.vendors v
      WHERE v.id = v_booking.vendor_id AND v.deleted_at IS NULL;
    END IF;

    IF p_assigned_to_profile_id <> v_company.owner_id
       AND (v_vendor_owner_id IS NULL OR p_assigned_to_profile_id <> v_vendor_owner_id) THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Assignee must be the company owner or the linked booking vendor owner'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF p_task_id IS NULL THEN
    IF v_status <> 'cancelled' THEN
      SELECT count(*)::int
      INTO v_active_count
      FROM public.event_tasks
      WHERE event_id = p_event_id
        AND status <> 'cancelled';

      IF v_active_count >= 100 THEN
        RAISE EXCEPTION 'VALIDATION_ERROR: Maximum of 100 non-cancelled checklist tasks allowed per event'
          USING ERRCODE = '22023';
      END IF;
    END IF;

    SELECT COALESCE(MAX(display_order), -1) + 1
    INTO v_next_order
    FROM public.event_tasks
    WHERE event_id = p_event_id;

    v_completed_at := CASE WHEN v_status = 'done' THEN now() ELSE NULL END;
    v_completed_by := CASE WHEN v_status = 'done' THEN v_uid ELSE NULL END;

    INSERT INTO public.event_tasks (
      event_id,
      company_id,
      booking_id,
      assigned_to_profile_id,
      title,
      description,
      due_at,
      status,
      is_visible_to_host,
      display_order,
      completed_at,
      completed_by
    ) VALUES (
      p_event_id,
      v_company.id,
      p_booking_id,
      p_assigned_to_profile_id,
      v_title,
      v_desc,
      p_due_at,
      v_status,
      v_visible,
      v_next_order,
      v_completed_at,
      v_completed_by
    )
    RETURNING id INTO v_task_id;

    RETURN v_task_id;
  END IF;

  -- Update existing task
  SELECT *
  INTO v_task
  FROM public.event_tasks
  WHERE id = p_task_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Task not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_task.event_id <> p_event_id OR v_task.company_id <> v_company.id THEN
    RAISE EXCEPTION 'FORBIDDEN: Task does not belong to this event and company'
      USING ERRCODE = '42501';
  END IF;

  IF v_task.status = 'cancelled' AND v_status <> 'cancelled' THEN
    SELECT count(*)::int
    INTO v_active_count
    FROM public.event_tasks
    WHERE event_id = p_event_id
      AND status <> 'cancelled';

    IF v_active_count >= 100 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Maximum of 100 non-cancelled checklist tasks allowed per event'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_status = 'done' THEN
    IF v_task.status = 'done' THEN
      v_completed_at := v_task.completed_at;
      v_completed_by := v_task.completed_by;
    ELSE
      v_completed_at := now();
      v_completed_by := v_uid;
    END IF;
  ELSE
    v_completed_at := NULL;
    v_completed_by := NULL;
  END IF;

  UPDATE public.event_tasks
  SET
    booking_id = p_booking_id,
    assigned_to_profile_id = p_assigned_to_profile_id,
    title = v_title,
    description = v_desc,
    due_at = p_due_at,
    status = v_status,
    is_visible_to_host = v_visible,
    completed_at = v_completed_at,
    completed_by = v_completed_by
  WHERE id = p_task_id;

  RETURN p_task_id;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_event_task(uuid, uuid, text, text, timestamptz, uuid, uuid, boolean, public.task_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_event_task(uuid, uuid, text, text, timestamptz, uuid, uuid, boolean, public.task_status) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_task_status(
  p_task_id uuid,
  p_status public.task_status,
  p_note text DEFAULT NULL
)
RETURNS public.task_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_company public.companies%ROWTYPE;
  v_vendor public.vendors%ROWTYPE;
  v_event_id uuid;
  v_event public.events%ROWTYPE;
  v_task public.event_tasks%ROWTYPE;
  v_note text;
  v_active_count int;
  v_completed_at timestamptz;
  v_completed_by uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role NOT IN ('company', 'vendor') THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active company or vendor accounts may update task status'
      USING ERRCODE = '42501';
  END IF;

  IF p_task_id IS NULL OR p_status IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Task ID and target status are required'
      USING ERRCODE = '22023';
  END IF;

  v_note := NULLIF(btrim(COALESCE(p_note, '')), '');
  IF v_note IS NOT NULL AND char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Note must be at most 500 characters'
      USING ERRCODE = '22023';
  END IF;

  SELECT event_id INTO v_event_id
  FROM public.event_tasks
  WHERE id = p_task_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Task not found' USING ERRCODE = 'P0002';
  END IF;

  -- Same lock order as upsert_event_task / reorder_event_tasks: events -> event_tasks
  SELECT *
  INTO v_event
  FROM public.events
  WHERE id = v_event_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Parent event not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT *
  INTO v_task
  FROM public.event_tasks
  WHERE id = p_task_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Task not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_event.status NOT IN ('awarded', 'in_progress') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Task statuses can only change while event is awarded or in_progress'
      USING ERRCODE = '22023';
  END IF;

  IF v_role = 'company' THEN
    SELECT * INTO v_company
    FROM public.companies
    WHERE owner_id = v_uid AND deleted_at IS NULL
    LIMIT 1;

    IF NOT FOUND OR v_task.company_id <> v_company.id OR v_event.awarded_company_id IS DISTINCT FROM v_company.id THEN
      RAISE EXCEPTION 'FORBIDDEN: You do not own this task' USING ERRCODE = '42501';
    END IF;

    IF v_company.verification_status = 'suspended' THEN
      RAISE EXCEPTION 'FORBIDDEN: Suspended companies cannot update tasks' USING ERRCODE = '42501';
    END IF;

    IF v_task.status = 'cancelled' AND p_status <> 'cancelled' THEN
      SELECT count(*)::int
      INTO v_active_count
      FROM public.event_tasks
      WHERE event_id = v_event.id
        AND status <> 'cancelled';

      IF v_active_count >= 100 THEN
        RAISE EXCEPTION 'VALIDATION_ERROR: Maximum of 100 non-cancelled checklist tasks allowed per event'
          USING ERRCODE = '22023';
      END IF;
    END IF;
  ELSE
    SELECT * INTO v_vendor
    FROM public.vendors
    WHERE owner_id = v_uid AND deleted_at IS NULL
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'FORBIDDEN: Vendor profile not found' USING ERRCODE = '42501';
    END IF;

    IF v_vendor.verification_status = 'suspended' THEN
      RAISE EXCEPTION 'FORBIDDEN: Suspended vendors cannot update tasks' USING ERRCODE = '42501';
    END IF;

    IF v_task.booking_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.bookings bk
      WHERE bk.id = v_task.booking_id
        AND bk.vendor_id = v_vendor.id
        AND bk.status <> 'cancelled'
    ) THEN
      RAISE EXCEPTION 'FORBIDDEN: Vendors can only update tasks linked to their own active booking'
        USING ERRCODE = '42501';
    END IF;

    IF v_task.status = 'cancelled' THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Cancelled tasks cannot be updated by a vendor'
        USING ERRCODE = '22023';
    END IF;

    IF p_status NOT IN ('todo', 'in_progress', 'blocked', 'done') THEN
      RAISE EXCEPTION 'FORBIDDEN: Vendors can only set task status to todo, in_progress, blocked, or done'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_status = 'done' THEN
    IF v_task.status = 'done' THEN
      v_completed_at := v_task.completed_at;
      v_completed_by := v_task.completed_by;
    ELSE
      v_completed_at := now();
      v_completed_by := v_uid;
    END IF;
  ELSE
    v_completed_at := NULL;
    v_completed_by := NULL;
  END IF;

  UPDATE public.event_tasks
  SET
    status = p_status,
    completed_at = v_completed_at,
    completed_by = v_completed_by
  WHERE id = v_task.id;

  RETURN p_status;
END;
$$;

REVOKE ALL ON FUNCTION public.set_task_status(uuid, public.task_status, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_task_status(uuid, public.task_status, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.reorder_event_tasks(
  p_event_id uuid,
  p_task_ids uuid[]
)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_company public.companies%ROWTYPE;
  v_event public.events%ROWTYPE;
  v_len int;
  v_distinct_len int;
  v_updated_count int := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'company' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active company accounts may reorder event tasks'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_company
  FROM public.companies
  WHERE owner_id = v_uid AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN: Company profile not found' USING ERRCODE = '42501';
  END IF;

  IF v_company.verification_status = 'suspended' THEN
    RAISE EXCEPTION 'FORBIDDEN: Suspended companies cannot reorder tasks'
      USING ERRCODE = '42501';
  END IF;

  IF p_event_id IS NULL OR p_task_ids IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Event ID and task IDs are required'
      USING ERRCODE = '22023';
  END IF;

  v_len := COALESCE(array_length(p_task_ids, 1), 0);
  IF v_len < 1 OR v_len > 200 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Task IDs must contain between 1 and 200 items'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (SELECT 1 FROM unnest(p_task_ids) AS u(id) WHERE u.id IS NULL) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Task IDs cannot contain null values'
      USING ERRCODE = '22023';
  END IF;

  SELECT count(DISTINCT u.id)::int INTO v_distinct_len
  FROM unnest(p_task_ids) AS u(id);

  IF v_distinct_len <> v_len THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Task IDs must not contain duplicates'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_event
  FROM public.events
  WHERE id = p_event_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Event not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_event.awarded_company_id IS DISTINCT FROM v_company.id THEN
    RAISE EXCEPTION 'FORBIDDEN: Your company did not win this event' USING ERRCODE = '42501';
  END IF;

  IF v_event.status NOT IN ('awarded', 'in_progress') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Checklist tasks can only be reordered while event is awarded or in_progress'
      USING ERRCODE = '22023';
  END IF;

  PERFORM 1
  FROM public.event_tasks
  WHERE event_id = p_event_id
    AND company_id = v_company.id
  FOR UPDATE;

  UPDATE public.event_tasks et
  SET display_order = ord.pos - 1
  FROM unnest(p_task_ids) WITH ORDINALITY AS ord(task_id, pos)
  WHERE et.id = ord.task_id
    AND et.event_id = p_event_id
    AND et.company_id = v_company.id;

  GET DIAGNOSTICS v_updated_count = ROW_COUNT;

  IF v_updated_count <> v_len THEN
    RAISE EXCEPTION 'FORBIDDEN: One or more task IDs do not belong to this event'
      USING ERRCODE = '42501';
  END IF;

  RETURN v_updated_count;
END;
$$;

REVOKE ALL ON FUNCTION public.reorder_event_tasks(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reorder_event_tasks(uuid, uuid[]) TO authenticated;
