-- ============================================================================
-- PlanKori — Slice S4 Migration: Company Job Board, Bidding & Authoritative Sanitization
-- File: supabase/migrations/0004_s04_bids.sql
-- Prerequisite: 0001_s01_auth_profiles.sql, 0002_s02_profiles_kyc.sql, 0003_s03_events.sql applied
-- Target: Hosted Supabase PostgreSQL 15+ (Apply via Supabase SQL Editor)
-- Decisions Applied:
--   D1: REVOKE ALL on public.bids from anon/authenticated; GRANT SELECT on all
--       columns EXCEPT host_notes. No direct INSERT/UPDATE/DELETE for clients.
--   D2: Atomic SECURITY DEFINER RPCs: submit_bid, update_bid, withdraw_bid.
--   D3: Authoritative DB contact redaction: redact_contact_info(text) and
--       redact_jsonb_strings(jsonb) enforced inside submit_bid & update_bid.
--   D4: Safe views company_open_events & company_bidded_events (no host_id,
--       address_line, awarded, or cancellation columns); events base table stays
--       host/admin only; attachment & storage policies via company_open_events.
--   D5: Bid validation rules, JSONB type/length/size CHECKs, valid_until bounds.
--   D6: events.winning_bid_id FK, published-event edit lock when active bids
--       exist, and cancel_event atomically expiring active bids.
--   D9: Non-invite-only events only in S4 (S5 extends view & submit_bid).
-- ============================================================================

-- 1. S4 ENUMERATED TYPE
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'bid_status') THEN
    CREATE TYPE public.bid_status AS ENUM (
      'submitted',
      'shortlisted',
      'accepted',
      'rejected',
      'withdrawn',
      'expired'
    );
  END IF;
END;
$$;

-- 2. S4 BIDS TABLE & CHECK CONSTRAINTS (D5)
CREATE TABLE IF NOT EXISTS public.bids (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  proposed_amount numeric(12, 2) NOT NULL CHECK (proposed_amount > 0),
  cover_letter text NOT NULL,
  package_details jsonb NOT NULL DEFAULT '[]'::jsonb,
  proposed_timeline jsonb NOT NULL DEFAULT '[]'::jsonb,
  valid_until timestamptz NOT NULL,
  status public.bid_status NOT NULL DEFAULT 'submitted',
  host_notes text,
  withdrawn_at timestamptz,
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, company_id)
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_bids_cover_letter_len'
  ) THEN
    ALTER TABLE public.bids
      ADD CONSTRAINT chk_bids_cover_letter_len
      CHECK (char_length(cover_letter) BETWEEN 50 AND 3000);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_bids_package_details_array'
  ) THEN
    ALTER TABLE public.bids
      ADD CONSTRAINT chk_bids_package_details_array
      CHECK (
        jsonb_typeof(package_details) = 'array'
        AND jsonb_array_length(package_details) BETWEEN 1 AND 30
        AND char_length(package_details::text) <= 20000
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_bids_proposed_timeline_array'
  ) THEN
    ALTER TABLE public.bids
      ADD CONSTRAINT chk_bids_proposed_timeline_array
      CHECK (
        jsonb_typeof(proposed_timeline) = 'array'
        AND jsonb_array_length(proposed_timeline) BETWEEN 0 AND 15
        AND char_length(proposed_timeline::text) <= 20000
      );
  END IF;
END;
$$;

-- Deferred FK on events.winning_bid_id (D6)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_events_winning_bid'
  ) THEN
    ALTER TABLE public.events
      ADD CONSTRAINT fk_events_winning_bid
      FOREIGN KEY (winning_bid_id) REFERENCES public.bids(id) ON DELETE SET NULL;
  END IF;
END;
$$;

-- 3. INDEXES & updated_at TRIGGER
CREATE INDEX IF NOT EXISTS idx_bids_event
  ON public.bids (event_id, status);

CREATE INDEX IF NOT EXISTS idx_bids_company_status
  ON public.bids (company_id, status);

CREATE INDEX IF NOT EXISTS idx_bids_company
  ON public.bids (company_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_bids_updated_at ON public.bids;
CREATE TRIGGER trg_bids_updated_at
  BEFORE UPDATE ON public.bids
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. AUTHORITATIVE PRE-AWARD CONTACT REDACTION FUNCTIONS (D3)
CREATE OR REPLACE FUNCTION public.redact_contact_info(p_input text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_placeholder constant text := '[Contact shared automatically after booking/award]';
  v_result text;
  v_next text;
  v_pass int;
BEGIN
  IF p_input IS NULL OR p_input = '' THEN
    RETURN p_input;
  END IF;

  v_result := p_input;

  -- 1) wa.me / t.me links
  FOR v_pass IN 1..4 LOOP
    v_next := regexp_replace(
      v_result,
      '(^|[^a-zA-Z0-9])((?:https?://)?(?:www\.)?(?:wa\.me|t\.me)/[^ \t\r\n<>()\[\]"'',;]*[^ \t\r\n<>()\[\]"'',;.!?])',
      '\1' || v_placeholder,
      'gi'
    );
    EXIT WHEN v_next = v_result;
    v_result := v_next;
  END LOOP;

  -- 2) Email addresses
  FOR v_pass IN 1..4 LOOP
    v_next := regexp_replace(
      v_result,
      '(^|[^a-zA-Z0-9._%+-])([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})(?![a-zA-Z0-9])',
      '\1' || v_placeholder,
      'gi'
    );
    EXIT WHEN v_next = v_result;
    v_result := v_next;
  END LOOP;

  -- 3) Bangladeshi mobile numbers (ASCII and Bengali digits ০-৯, optional +88/88 prefix, spaces/dashes)
  FOR v_pass IN 1..4 LOOP
    v_next := regexp_replace(
      v_result,
      '(^|[^0-9০-৯+])((?:\+?[8৮]{2}[ \t\r\n\-]?[0০][ \t\r\n\-]?|[0০])[1১][3-9৩-৯](?:[ \t\r\n\-]?[0-9০-৯]){8})(?![0-9০-৯])',
      '\1' || v_placeholder,
      'g'
    );
    EXIT WHEN v_next = v_result;
    v_result := v_next;
  END LOOP;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.redact_contact_info(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redact_contact_info(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.redact_jsonb_strings(p_input jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
BEGIN
  IF p_input IS NULL THEN
    RETURN NULL;
  END IF;

  CASE jsonb_typeof(p_input)
    WHEN 'string' THEN
      RETURN to_jsonb(public.redact_contact_info(p_input #>> '{}'));
    WHEN 'array' THEN
      RETURN COALESCE(
        (
          SELECT jsonb_agg(public.redact_jsonb_strings(elem) ORDER BY ord)
          FROM jsonb_array_elements(p_input) WITH ORDINALITY AS t(elem, ord)
        ),
        '[]'::jsonb
      );
    WHEN 'object' THEN
      RETURN COALESCE(
        (
          SELECT jsonb_object_agg(kv.key, public.redact_jsonb_strings(kv.value))
          FROM jsonb_each(p_input) AS kv(key, value)
        ),
        '{}'::jsonb
      );
    ELSE
      RETURN p_input;
  END CASE;
END;
$$;

REVOKE ALL ON FUNCTION public.redact_jsonb_strings(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redact_jsonb_strings(jsonb) TO authenticated, service_role;

-- 5. INTERNAL BID PAYLOAD VALIDATION & REDACTION HELPER (D3 + D5)
CREATE OR REPLACE FUNCTION public._validate_and_redact_bid_payload(
  p_proposed_amount numeric,
  p_cover_letter text,
  p_package_details jsonb,
  p_proposed_timeline jsonb,
  p_valid_until timestamptz,
  p_bidding_deadline timestamptz,
  p_event_date date,
  OUT out_amount numeric(12, 2),
  OUT out_cover_letter text,
  OUT out_package_details jsonb,
  OUT out_proposed_timeline jsonb
)
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_cover text;
  v_item jsonb;
  v_pkg_arr jsonb := '[]'::jsonb;
  v_tl_arr jsonb := '[]'::jsonb;
  v_title text;
  v_desc text;
  v_qty_num numeric;
  v_unit_price numeric;
  v_due_str text;
  v_due_date date;
  v_notes text;
  v_event_midnight_dhaka timestamptz;
BEGIN
  -- Proposed amount > 0, <= 9,999,999,999.99, max 2 decimals
  IF p_proposed_amount IS NULL
     OR p_proposed_amount <= 0
     OR p_proposed_amount > 9999999999.99
     OR p_proposed_amount <> round(p_proposed_amount, 2) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Proposed amount must be > 0 with at most 2 decimal places'
      USING ERRCODE = '22023';
  END IF;
  out_amount := round(p_proposed_amount, 2);

  -- Cover letter 50..3000 chars (validate pre- and post-redaction)
  v_cover := btrim(COALESCE(p_cover_letter, ''));
  IF char_length(v_cover) < 50 OR char_length(v_cover) > 3000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Cover letter must be between 50 and 3000 characters'
      USING ERRCODE = '22023';
  END IF;
  v_cover := public.redact_contact_info(v_cover);
  IF char_length(v_cover) < 50 OR char_length(v_cover) > 3000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Cover letter must be between 50 and 3000 characters after contact redaction'
      USING ERRCODE = '22023';
  END IF;
  out_cover_letter := v_cover;

  -- Package details: JSON array of 1..30 items
  IF p_package_details IS NULL
     OR jsonb_typeof(p_package_details) <> 'array'
     OR jsonb_array_length(p_package_details) < 1
     OR jsonb_array_length(p_package_details) > 30 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Package details must contain between 1 and 30 items'
      USING ERRCODE = '22023';
  END IF;

  FOR v_item IN
    SELECT value
    FROM jsonb_array_elements(p_package_details) WITH ORDINALITY AS t(value, ord)
    ORDER BY ord
  LOOP
    IF jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Each package item must be a JSON object'
        USING ERRCODE = '22023';
    END IF;

    IF jsonb_typeof(v_item -> 'title') <> 'string' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Package item title is required'
        USING ERRCODE = '22023';
    END IF;
    v_title := btrim(v_item ->> 'title');
    IF char_length(v_title) < 1 OR char_length(v_title) > 120 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Package item title must be between 1 and 120 characters'
        USING ERRCODE = '22023';
    END IF;

    IF NOT (v_item ? 'description') OR jsonb_typeof(v_item -> 'description') = 'null' THEN
      v_desc := '';
    ELSIF jsonb_typeof(v_item -> 'description') = 'string' THEN
      v_desc := btrim(v_item ->> 'description');
      IF char_length(v_desc) > 500 THEN
        RAISE EXCEPTION 'VALIDATION_ERROR: Package item description must be at most 500 characters'
          USING ERRCODE = '22023';
      END IF;
    ELSE
      RAISE EXCEPTION 'VALIDATION_ERROR: Package item description must be a string'
        USING ERRCODE = '22023';
    END IF;

    IF jsonb_typeof(v_item -> 'quantity') <> 'number' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Package item quantity must be an integer'
        USING ERRCODE = '22023';
    END IF;
    v_qty_num := (v_item ->> 'quantity')::numeric;
    IF v_qty_num < 1 OR v_qty_num > 10000 OR v_qty_num <> trunc(v_qty_num) THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Package item quantity must be an integer between 1 and 10000'
        USING ERRCODE = '22023';
    END IF;

    IF jsonb_typeof(v_item -> 'unit_price') <> 'number' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Package item unit_price must be a number'
        USING ERRCODE = '22023';
    END IF;
    v_unit_price := (v_item ->> 'unit_price')::numeric;
    IF v_unit_price < 0
       OR v_unit_price > 9999999999.99
       OR v_unit_price <> round(v_unit_price, 2) THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Package item unit_price must be >= 0 with at most 2 decimals'
        USING ERRCODE = '22023';
    END IF;

    v_pkg_arr := v_pkg_arr || jsonb_build_array(
      jsonb_build_object(
        'title', v_title,
        'description', v_desc,
        'quantity', v_qty_num::int,
        'unit_price', round(v_unit_price, 2)
      )
    );
  END LOOP;

  out_package_details := public.redact_jsonb_strings(v_pkg_arr);
  IF char_length(out_package_details::text) > 20000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Package details exceed maximum serialized size of 20000 characters'
      USING ERRCODE = '22023';
  END IF;

  -- Proposed timeline: JSON array of 0..15 items
  IF p_proposed_timeline IS NULL
     OR jsonb_typeof(p_proposed_timeline) <> 'array'
     OR jsonb_array_length(p_proposed_timeline) > 15 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Proposed timeline must contain between 0 and 15 items'
      USING ERRCODE = '22023';
  END IF;

  FOR v_item IN
    SELECT value
    FROM jsonb_array_elements(p_proposed_timeline) WITH ORDINALITY AS t(value, ord)
    ORDER BY ord
  LOOP
    IF jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Each timeline item must be a JSON object'
        USING ERRCODE = '22023';
    END IF;

    IF jsonb_typeof(v_item -> 'title') <> 'string' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Timeline item title is required'
        USING ERRCODE = '22023';
    END IF;
    v_title := btrim(v_item ->> 'title');
    IF char_length(v_title) < 1 OR char_length(v_title) > 120 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Timeline item title must be between 1 and 120 characters'
        USING ERRCODE = '22023';
    END IF;

    v_due_str := NULL;
    IF (v_item ? 'due_date') AND jsonb_typeof(v_item -> 'due_date') <> 'null' THEN
      IF jsonb_typeof(v_item -> 'due_date') <> 'string' THEN
        RAISE EXCEPTION 'VALIDATION_ERROR: Timeline item due_date must be an ISO date string'
          USING ERRCODE = '22023';
      END IF;
      v_due_str := NULLIF(btrim(v_item ->> 'due_date'), '');
      IF v_due_str IS NOT NULL THEN
        IF v_due_str !~ '^\d{4}-\d{2}-\d{2}$' THEN
          RAISE EXCEPTION 'VALIDATION_ERROR: Timeline item due_date must match YYYY-MM-DD'
            USING ERRCODE = '22023';
        END IF;
        BEGIN
          v_due_date := to_date(v_due_str, 'YYYY-MM-DD');
          IF to_char(v_due_date, 'YYYY-MM-DD') <> v_due_str THEN
            RAISE EXCEPTION 'VALIDATION_ERROR: Invalid calendar date in timeline due_date'
              USING ERRCODE = '22023';
          END IF;
        EXCEPTION WHEN OTHERS THEN
          RAISE EXCEPTION 'VALIDATION_ERROR: Invalid calendar date in timeline due_date'
            USING ERRCODE = '22023';
        END;
      END IF;
    END IF;

    IF NOT (v_item ? 'notes') OR jsonb_typeof(v_item -> 'notes') = 'null' THEN
      v_notes := '';
    ELSIF jsonb_typeof(v_item -> 'notes') = 'string' THEN
      v_notes := btrim(v_item ->> 'notes');
      IF char_length(v_notes) > 300 THEN
        RAISE EXCEPTION 'VALIDATION_ERROR: Timeline item notes must be at most 300 characters'
          USING ERRCODE = '22023';
      END IF;
    ELSE
      RAISE EXCEPTION 'VALIDATION_ERROR: Timeline item notes must be a string'
        USING ERRCODE = '22023';
    END IF;

    v_tl_arr := v_tl_arr || jsonb_build_array(
      jsonb_build_object(
        'title', v_title,
        'due_date', v_due_str,
        'notes', v_notes
      )
    );
  END LOOP;

  out_proposed_timeline := public.redact_jsonb_strings(v_tl_arr);
  IF char_length(out_proposed_timeline::text) > 20000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Proposed timeline exceeds maximum serialized size of 20000 characters'
      USING ERRCODE = '22023';
  END IF;

  -- Valid until: strictly after event bidding_deadline and <= 00:00 Asia/Dhaka of event_date
  v_event_midnight_dhaka := (p_event_date::timestamp AT TIME ZONE 'Asia/Dhaka');
  IF p_valid_until IS NULL
     OR p_valid_until <= p_bidding_deadline
     OR p_valid_until > v_event_midnight_dhaka THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Bid validity must be after bidding deadline and not later than 00:00 Asia/Dhaka on event date'
      USING ERRCODE = '22023';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public._validate_and_redact_bid_payload(numeric, text, jsonb, jsonb, timestamptz, timestamptz, date) FROM PUBLIC, anon, authenticated;

-- 6. SECURITY DEFINER BID LIFECYCLE RPCs (D2)
CREATE OR REPLACE FUNCTION public.submit_bid(
  p_event_id uuid,
  p_proposed_amount numeric,
  p_cover_letter text,
  p_package_details jsonb,
  p_proposed_timeline jsonb,
  p_valid_until timestamptz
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
  v_amount numeric(12, 2);
  v_cover text;
  v_pkg jsonb;
  v_timeline jsonb;
  v_bid_id uuid;
  v_quota_ok boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'company' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active company accounts may submit bids'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_company
  FROM public.companies
  WHERE owner_id = v_uid AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND OR v_company.verification_status <> 'verified' THEN
    RAISE EXCEPTION 'VERIFICATION_REQUIRED: Company KYC verification is required to submit bids'
      USING ERRCODE = '42501';
  END IF;

  -- Lock event row to serialize concurrent submissions on the same event
  SELECT *
  INTO v_event
  FROM public.events
  WHERE id = p_event_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Target event is not available for bidding'
      USING ERRCODE = '22023';
  END IF;

  -- S5 will extend this check for invited companies when is_invite_only = true
  IF v_event.status <> 'published'
     OR v_event.bidding_deadline <= now()
     OR v_event.is_invite_only = true THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Event is closed, expired, draft, or invite-only'
      USING ERRCODE = '22023';
  END IF;

  SELECT out_amount, out_cover_letter, out_package_details, out_proposed_timeline
  INTO v_amount, v_cover, v_pkg, v_timeline
  FROM public._validate_and_redact_bid_payload(
    p_proposed_amount,
    p_cover_letter,
    p_package_details,
    p_proposed_timeline,
    p_valid_until,
    v_event.bidding_deadline,
    v_event.event_date
  );

  -- INSERT first so duplicate_bid / validation failures never consume a quota slot (D2)
  BEGIN
    INSERT INTO public.bids (
      event_id,
      company_id,
      proposed_amount,
      cover_letter,
      package_details,
      proposed_timeline,
      valid_until,
      status
    ) VALUES (
      p_event_id,
      v_company.id,
      v_amount,
      v_cover,
      v_pkg,
      v_timeline,
      p_valid_until,
      'submitted'
    )
    RETURNING id INTO v_bid_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'DUPLICATE_BID: Your company has already placed a bid on this event'
      USING ERRCODE = '23505';
  END;

  v_quota_ok := public.consume_monthly_quota(v_uid, 'bid');
  IF NOT v_quota_ok THEN
    -- Raising rolls back the entire transaction including the inserted bid row
    RAISE EXCEPTION 'QUOTA_EXCEEDED: Monthly bid quota reached'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN v_bid_id;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_bid(uuid, numeric, text, jsonb, jsonb, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_bid(uuid, numeric, text, jsonb, jsonb, timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_bid(
  p_bid_id uuid,
  p_proposed_amount numeric,
  p_cover_letter text,
  p_package_details jsonb,
  p_proposed_timeline jsonb,
  p_valid_until timestamptz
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
  v_bid public.bids%ROWTYPE;
  v_event public.events%ROWTYPE;
  v_amount numeric(12, 2);
  v_cover text;
  v_pkg jsonb;
  v_timeline jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'company' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active company accounts may update bids'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_company
  FROM public.companies
  WHERE owner_id = v_uid AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND OR v_company.verification_status <> 'verified' THEN
    RAISE EXCEPTION 'VERIFICATION_REQUIRED: Company KYC verification is required to update bids'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_bid
  FROM public.bids
  WHERE id = p_bid_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Bid not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_bid.company_id <> v_company.id THEN
    RAISE EXCEPTION 'FORBIDDEN: You do not own this bid' USING ERRCODE = '42501';
  END IF;

  IF v_bid.status <> 'submitted' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Only submitted bids can be edited'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_event
  FROM public.events
  WHERE id = v_bid.event_id AND deleted_at IS NULL
  FOR SHARE;

  IF NOT FOUND OR v_event.status <> 'published' OR v_event.bidding_deadline <= now() THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Bids cannot be edited after bidding closes or deadline passes'
      USING ERRCODE = '22023';
  END IF;

  SELECT out_amount, out_cover_letter, out_package_details, out_proposed_timeline
  INTO v_amount, v_cover, v_pkg, v_timeline
  FROM public._validate_and_redact_bid_payload(
    p_proposed_amount,
    p_cover_letter,
    p_package_details,
    p_proposed_timeline,
    p_valid_until,
    v_event.bidding_deadline,
    v_event.event_date
  );

  UPDATE public.bids
  SET
    proposed_amount = v_amount,
    cover_letter = v_cover,
    package_details = v_pkg,
    proposed_timeline = v_timeline,
    valid_until = p_valid_until
  WHERE id = p_bid_id;

  RETURN p_bid_id;
END;
$$;

REVOKE ALL ON FUNCTION public.update_bid(uuid, numeric, text, jsonb, jsonb, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_bid(uuid, numeric, text, jsonb, jsonb, timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.withdraw_bid(p_bid_id uuid)
RETURNS public.bid_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_company public.companies%ROWTYPE;
  v_bid public.bids%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'company' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active company accounts may withdraw bids'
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

  SELECT *
  INTO v_bid
  FROM public.bids
  WHERE id = p_bid_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Bid not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_bid.company_id <> v_company.id THEN
    RAISE EXCEPTION 'FORBIDDEN: You do not own this bid' USING ERRCODE = '42501';
  END IF;

  IF v_bid.status NOT IN ('submitted', 'shortlisted') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Only submitted or shortlisted bids can be withdrawn'
      USING ERRCODE = '22023';
  END IF;

  -- Withdrawing does NOT refund monthly bid quota (docs/05 §1.2)
  UPDATE public.bids
  SET
    status = 'withdrawn',
    withdrawn_at = now()
  WHERE id = p_bid_id;

  RETURN 'withdrawn'::public.bid_status;
END;
$$;

REVOKE ALL ON FUNCTION public.withdraw_bid(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.withdraw_bid(uuid) TO authenticated;

-- 7. EXTEND S3 PUBLISHED-EVENT EDIT LOCK & cancel_event SIDE EFFECTS (D6)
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
       OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
       OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
      RAISE EXCEPTION 'FORBIDDEN: Protected event columns cannot be modified directly'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.status = 'published' THEN
      -- D6: Lock ALL content edits by non-admin host once at least one active bid exists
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

CREATE OR REPLACE FUNCTION public.cancel_event(
  p_event_id uuid,
  p_reason text
)
RETURNS public.event_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_event public.events%ROWTYPE;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'host' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active host accounts may cancel events'
      USING ERRCODE = '42501';
  END IF;

  IF v_reason IS NULL OR char_length(v_reason) < 10 OR char_length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Cancellation reason must be between 10 and 1000 characters'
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

  IF v_event.host_id <> v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: You do not own this event' USING ERRCODE = '42501';
  END IF;

  IF v_event.status IN ('awarded', 'in_progress', 'disputed') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Cancelling after award arrives with escrow payments in Slice S11'
      USING ERRCODE = '22023';
  END IF;

  IF v_event.status NOT IN ('draft', 'published', 'bidding_closed') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Event cannot be cancelled from its current status'
      USING ERRCODE = '22023';
  END IF;

  -- Note (S3 D5): No quota refund when cancelling a published event.
  UPDATE public.events
  SET
    status = 'cancelled',
    cancellation_reason = v_reason,
    cancelled_by = v_uid,
    cancelled_at = now()
  WHERE id = p_event_id;

  -- D6: Atomically expire all active bids on the cancelled event
  UPDATE public.bids
  SET status = 'expired'
  WHERE event_id = p_event_id
    AND status IN ('submitted', 'shortlisted');

  RETURN 'cancelled'::public.event_status;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_event(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_event(uuid, text) TO authenticated;

-- 8. SAFE MASKED COMPANY JOB BOARD VIEWS (D4, D9)
-- Owner-rights views: base public.events remains readable ONLY by host owner & admin.
-- S5 will extend company_open_events to include invited invite-only events.
CREATE OR REPLACE VIEW public.company_open_events
WITH (security_barrier = true)
AS
SELECT
  e.id,
  e.category_id,
  e.title,
  e.description,
  e.event_date,
  e.event_end_date,
  e.start_time,
  e.division,
  e.district,
  e.venue_name,
  e.guest_count,
  e.budget_min,
  e.budget_max,
  e.bidding_deadline,
  e.created_at
FROM public.events e
WHERE e.status = 'published'
  AND e.deleted_at IS NULL
  AND e.bidding_deadline > now()
  AND e.is_invite_only = false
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

REVOKE ALL ON public.company_open_events FROM PUBLIC, anon;
GRANT SELECT ON public.company_open_events TO authenticated, service_role;

-- Safe masked view for events a company already bid on (lets /company/bids and
-- /company/jobs/[eventId] read masked event context even after deadline/cancel
-- without granting SELECT on public.events or leaking host_id / address_line).
CREATE OR REPLACE VIEW public.company_bidded_events
WITH (security_barrier = true)
AS
SELECT
  e.id,
  e.category_id,
  e.title,
  e.description,
  e.event_date,
  e.event_end_date,
  e.start_time,
  e.division,
  e.district,
  e.venue_name,
  e.guest_count,
  e.budget_min,
  e.budget_max,
  e.bidding_deadline,
  e.status,
  e.created_at
FROM public.events e
WHERE e.deleted_at IS NULL
  AND EXISTS (
    SELECT 1
    FROM public.bids b
    JOIN public.companies c ON c.id = b.company_id
    JOIN public.profiles p ON p.id = c.owner_id
    WHERE b.event_id = e.id
      AND b.company_id = public.current_company_id()
      AND c.deleted_at IS NULL
      AND p.role = 'company'
      AND p.is_active = true
      AND p.deleted_at IS NULL
  );

REVOKE ALL ON public.company_bidded_events FROM PUBLIC, anon;
GRANT SELECT ON public.company_bidded_events TO authenticated, service_role;

-- 9. BIDS RLS & COLUMN-LEVEL PRIVILEGES (D1)
ALTER TABLE public.bids ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "bids_select" ON public.bids;
DROP POLICY IF EXISTS "bids_insert_verified_company" ON public.bids;
DROP POLICY IF EXISTS "bids_update" ON public.bids;
DROP POLICY IF EXISTS "bids_delete" ON public.bids;

CREATE POLICY "bids_select" ON public.bids
  FOR SELECT USING (
    public.is_admin()
    OR company_id = public.current_company_id()
    OR EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = bids.event_id AND e.host_id = auth.uid()
    )
  );

-- Explicit SELECT on every column EXCEPT host_notes; zero INSERT/UPDATE/DELETE for clients (D1)
REVOKE ALL ON TABLE public.bids FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id,
  event_id,
  company_id,
  proposed_amount,
  cover_letter,
  package_details,
  proposed_timeline,
  valid_until,
  status,
  withdrawn_at,
  accepted_at,
  created_at,
  updated_at
) ON TABLE public.bids TO authenticated;

-- 10. EVENT ATTACHMENTS & STORAGE POLICIES FOR VERIFIED COMPANIES (D4)
DROP POLICY IF EXISTS "event_attachments_select_company" ON public.event_attachments;
CREATE POLICY "event_attachments_select_company" ON public.event_attachments
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.company_open_events coe
      WHERE coe.id = event_attachments.event_id
    )
  );

DROP POLICY IF EXISTS "storage_event_attachments_read_company" ON storage.objects;
CREATE POLICY "storage_event_attachments_read_company" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'event-attachments'
    AND (storage.foldername(name))[2] IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.company_open_events coe
      WHERE coe.id::text = lower((storage.foldername(name))[2])
    )
  );
