-- ============================================================================
-- PlanKori — Slice S3 Migration: Host Events, Attachments, Quotas & RPCs
-- File: supabase/migrations/0003_s03_events.sql
-- Prerequisite: 0001_s01_auth_profiles.sql and 0002_s02_profiles_kyc.sql applied
-- Target: Hosted Supabase PostgreSQL 15+ (Apply via Supabase SQL Editor)
-- Decisions Applied:
--   D1: Native Postgres column-level INSERT/UPDATE privileges on events &
--       event_attachments; read-only SELECT on event_categories & subscription_usage.
--   D2: consume_monthly_quota() revoked from PUBLIC/anon/authenticated (service_role
--       only) + auth.uid() mismatch guard; invoked inside atomic RPCs.
--   D3: SECURITY DEFINER RPCs: publish_event, close_event_bidding, cancel_event,
--       set_event_invite_only with FOR UPDATE locking and stable error codes.
--   D4: Strict owner/admin SELECT on events & event_attachments in S3 (no company
--       or vendor branches yet; S4 adds masked company view).
--   D5: BEFORE INSERT/UPDATE triggers enforcing draft/published edit rules,
--       20-draft cap, max 5 attachments, path prefix, MIME & size limits, and
--       non-cancelled parent event; no quota refund on cancel.
-- ============================================================================

-- 1. S3 ENUMERATED TYPE
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'event_status') THEN
    CREATE TYPE public.event_status AS ENUM (
      'draft',
      'published',
      'bidding_closed',
      'awarded',
      'in_progress',
      'completed',
      'cancelled',
      'expired',
      'disputed'
    );
  END IF;
END;
$$;

-- 2. S3 TABLES
CREATE TABLE IF NOT EXISTS public.event_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name_en text NOT NULL,
  name_bn text NOT NULL,
  description_en text,
  icon_name text DEFAULT 'calendar',
  display_order int NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- NOTE: winning_bid_id intentionally has NO foreign key constraint yet because
-- public.bids is introduced in Slice S4 (S4 migration adds fk_events_winning_bid).
CREATE TABLE IF NOT EXISTS public.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES public.event_categories(id),
  title text NOT NULL,
  description text NOT NULL,
  event_date date NOT NULL,
  event_end_date date,
  start_time time,
  division text NOT NULL,
  district text NOT NULL,
  venue_name text,
  address_line text,
  guest_count int NOT NULL CHECK (guest_count > 0),
  budget_min numeric(12, 2) NOT NULL CHECK (budget_min >= 0),
  budget_max numeric(12, 2) NOT NULL CHECK (budget_max >= budget_min),
  bidding_deadline timestamptz NOT NULL,
  is_invite_only boolean NOT NULL DEFAULT false,
  status public.event_status NOT NULL DEFAULT 'draft',
  winning_bid_id uuid,
  awarded_company_id uuid REFERENCES public.companies(id) ON DELETE SET NULL,
  agreed_total_amount numeric(12, 2) CHECK (agreed_total_amount IS NULL OR agreed_total_amount > 0),
  cancellation_reason text,
  cancelled_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  cancelled_at timestamptz,
  completed_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_event_end_date CHECK (event_end_date IS NULL OR event_end_date >= event_date)
);

CREATE TABLE IF NOT EXISTS public.event_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  uploaded_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  file_path text NOT NULL,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  file_size_bytes int NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 5242880),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.subscription_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscriber_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  period_month date NOT NULL,
  events_posted_count int NOT NULL DEFAULT 0 CHECK (events_posted_count >= 0),
  bids_submitted_count int NOT NULL DEFAULT 0 CHECK (bids_submitted_count >= 0),
  rfqs_sent_count int NOT NULL DEFAULT 0 CHECK (rfqs_sent_count >= 0),
  quotations_submitted_count int NOT NULL DEFAULT 0 CHECK (quotations_submitted_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (subscriber_id, period_month)
);

-- 3. SEED 7 CANONICAL BANGLADESHI EVENT CATEGORIES
INSERT INTO public.event_categories (slug, name_en, name_bn, icon_name, display_order) VALUES
  ('biye-reception', 'Biye & Reception', 'বিয়ে ও বৌভাত', 'heart', 1),
  ('gaye-holud', 'Gaye Holud & Mehendi', 'গায়ে হলুদ ও মেহেদি', 'sparkles', 2),
  ('akht-nikah', 'Akht / Nikah Ceremony', 'আকদ / নিকাহ', 'gem', 3),
  ('corporate-conference', 'Corporate Gala & AGM', 'কর্পোরেট ও এজিএম', 'building-2', 4),
  ('birthday-anniversary', 'Birthday & Anniversary', 'জন্মদিন ও বার্ষিকী', 'cake', 5),
  ('concert-cultural', 'Concert & Cultural Fest', 'কনসার্ট ও সাংস্কৃতিক অনুষ্ঠান', 'music', 6),
  ('university-reunion', 'University Rag Day & Reunion', 'বিশ্ববিদ্যালয় ও পুনর্মিলনী', 'graduation-cap', 7)
ON CONFLICT (slug) DO NOTHING;

-- 4. INDEXES
CREATE INDEX IF NOT EXISTS idx_events_job_board
  ON public.events (status, division, event_date, category_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_events_host
  ON public.events (host_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_events_title_trgm
  ON public.events USING gin (title gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_event_attachments_event
  ON public.event_attachments (event_id, created_at ASC);

-- 5. ATTACH updated_at TRIGGERS (Reuse S1 public.set_updated_at)
DROP TRIGGER IF EXISTS trg_events_updated_at ON public.events;
CREATE TRIGGER trg_events_updated_at
  BEFORE UPDATE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_subscription_usage_updated_at ON public.subscription_usage;
CREATE TRIGGER trg_subscription_usage_updated_at
  BEFORE UPDATE ON public.subscription_usage
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 6. ATOMIC MONTHLY QUOTA RPC (Decision D2)
-- Executed ONLY by service_role or internally by SECURITY DEFINER RPCs.
CREATE OR REPLACE FUNCTION public.consume_monthly_quota(
  p_user_id uuid,
  p_quota_type text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_month date := date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_limit int;
  v_updated_id uuid;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_user_id is required' USING ERRCODE = '22023';
  END IF;

  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'FORBIDDEN: Cannot consume monthly quota for another user'
      USING ERRCODE = '42501';
  END IF;

  IF p_quota_type NOT IN ('event', 'bid', 'rfq', 'quotation') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid quota type %', p_quota_type
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.subscription_usage (subscriber_id, period_month)
  VALUES (p_user_id, v_month)
  ON CONFLICT (subscriber_id, period_month) DO NOTHING;

  -- Lock the monthly usage row so concurrent calls serialize cleanly
  PERFORM 1
  FROM public.subscription_usage
  WHERE subscriber_id = p_user_id AND period_month = v_month
  FOR UPDATE;

  SELECT
    CASE p_quota_type
      WHEN 'event' THEN sp.max_events_per_month
      WHEN 'bid' THEN sp.max_bids_per_month
      WHEN 'rfq' THEN sp.max_rfqs_per_month
      WHEN 'quotation' THEN sp.max_quotations_per_month
    END
  INTO v_limit
  FROM public.subscriptions s
  JOIN public.subscription_plans sp ON sp.id = s.plan_id
  WHERE s.subscriber_id = p_user_id
    AND s.status IN ('trialing', 'active', 'past_due')
  LIMIT 1;

  -- Fallback only if user has no active subscription row (NULL limit means Unlimited)
  IF NOT FOUND THEN
    SELECT
      CASE p_quota_type
        WHEN 'event' THEN sp.max_events_per_month
        WHEN 'bid' THEN sp.max_bids_per_month
        WHEN 'rfq' THEN sp.max_rfqs_per_month
        WHEN 'quotation' THEN sp.max_quotations_per_month
      END
    INTO v_limit
    FROM public.profiles p
    JOIN public.subscription_plans sp ON sp.target_role = p.role AND sp.tier = 'free'
    WHERE p.id = p_user_id
    LIMIT 1;
  END IF;

  IF p_quota_type = 'event' THEN
    UPDATE public.subscription_usage
    SET events_posted_count = events_posted_count + 1
    WHERE subscriber_id = p_user_id AND period_month = v_month
      AND (v_limit IS NULL OR events_posted_count < v_limit)
    RETURNING id INTO v_updated_id;
  ELSIF p_quota_type = 'bid' THEN
    UPDATE public.subscription_usage
    SET bids_submitted_count = bids_submitted_count + 1
    WHERE subscriber_id = p_user_id AND period_month = v_month
      AND (v_limit IS NULL OR bids_submitted_count < v_limit)
    RETURNING id INTO v_updated_id;
  ELSIF p_quota_type = 'rfq' THEN
    UPDATE public.subscription_usage
    SET rfqs_sent_count = rfqs_sent_count + 1
    WHERE subscriber_id = p_user_id AND period_month = v_month
      AND (v_limit IS NULL OR rfqs_sent_count < v_limit)
    RETURNING id INTO v_updated_id;
  ELSIF p_quota_type = 'quotation' THEN
    UPDATE public.subscription_usage
    SET quotations_submitted_count = quotations_submitted_count + 1
    WHERE subscriber_id = p_user_id AND period_month = v_month
      AND (v_limit IS NULL OR quotations_submitted_count < v_limit)
    RETURNING id INTO v_updated_id;
  END IF;

  RETURN v_updated_id IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_monthly_quota(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_monthly_quota(uuid, text) TO service_role;

-- 7. BEFORE INSERT / UPDATE DATA INTEGRITY TRIGGERS (Decision D5)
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
    -- (a) Non-admin edits are allowed ONLY while status is draft or published
    IF OLD.status NOT IN ('draft', 'published') THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Events can only be edited while draft or published'
        USING ERRCODE = '22023';
    END IF;

    -- Defense-in-depth alongside D1 column grants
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

    -- (b) Published events lock all structural/financial fields; only title, description,
    --     venue_name, address_line, and start_time may change (S4 will also require 0 bids).
    IF OLD.status = 'published' THEN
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

DROP TRIGGER IF EXISTS trg_enforce_events_rules ON public.events;
CREATE TRIGGER trg_enforce_events_rules
  BEFORE INSERT OR UPDATE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.enforce_events_rules();

CREATE OR REPLACE FUNCTION public.enforce_event_attachments_rules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_event_host_id uuid;
  v_event_status public.event_status;
  v_event_deleted_at timestamptz;
  v_expected_prefix text;
  v_remainder text;
  v_att_count int;
BEGIN
  SELECT host_id, status, deleted_at
  INTO v_event_host_id, v_event_status, v_event_deleted_at
  FROM public.events
  WHERE id = NEW.event_id
  FOR UPDATE;

  IF NOT FOUND OR v_event_deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: Parent event not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_event_status = 'cancelled' OR v_event_status NOT IN ('draft', 'published') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Attachments can only be added while event is draft or published'
      USING ERRCODE = '22023';
  END IF;

  v_expected_prefix := lower(v_event_host_id::text) || '/' || lower(NEW.event_id::text) || '/';
  IF NEW.file_path IS NULL
     OR NEW.file_path ~ E'[\\x00-\\x1f\\x7f]'
     OR position('\' in NEW.file_path) > 0
     OR position('..' in NEW.file_path) > 0
     OR position('%' in NEW.file_path) > 0
     OR left(lower(NEW.file_path), length(v_expected_prefix)) <> v_expected_prefix THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Attachment file_path must start with {host_id}/{event_id}/'
      USING ERRCODE = '22023';
  END IF;

  v_remainder := substr(NEW.file_path, length(v_expected_prefix) + 1);
  IF v_remainder = '' OR position('/' in v_remainder) > 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid attachment file name in file_path'
      USING ERRCODE = '22023';
  END IF;

  IF NEW.mime_type NOT IN ('image/webp', 'image/jpeg', 'image/png', 'application/pdf') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Unsupported attachment MIME type'
      USING ERRCODE = '22023';
  END IF;

  IF NEW.file_size_bytes <= 0 OR NEW.file_size_bytes > 5242880 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Attachment file size must be between 1 byte and 5 MB'
      USING ERRCODE = '22023';
  END IF;

  SELECT count(*)
  INTO v_att_count
  FROM public.event_attachments
  WHERE event_id = NEW.event_id;

  IF v_att_count >= 5 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Maximum of 5 attachments allowed per event'
      USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_event_attachments_rules() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_event_attachments_rules ON public.event_attachments;
CREATE TRIGGER trg_enforce_event_attachments_rules
  BEFORE INSERT ON public.event_attachments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_event_attachments_rules();

-- 8. SECURITY DEFINER EVENT LIFECYCLE RPCs (Decision D3)
CREATE OR REPLACE FUNCTION public.publish_event(p_event_id uuid)
RETURNS public.event_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_event public.events%ROWTYPE;
  v_cat_active boolean;
  v_today_dhaka date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_event_midnight_dhaka timestamptz;
  v_plan_tier public.plan_tier;
  v_quota_ok boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'host' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active host accounts may publish events'
      USING ERRCODE = '42501';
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

  IF v_event.status <> 'draft' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Only draft events can be published'
      USING ERRCODE = '22023';
  END IF;

  SELECT is_active INTO v_cat_active
  FROM public.event_categories
  WHERE id = v_event.category_id;

  IF NOT FOUND OR v_cat_active IS NOT TRUE THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Selected event category is invalid or inactive'
      USING ERRCODE = '22023';
  END IF;

  IF char_length(btrim(COALESCE(v_event.title, ''))) < 5
     OR char_length(btrim(COALESCE(v_event.title, ''))) > 120 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Title must be between 5 and 120 characters'
      USING ERRCODE = '22023';
  END IF;

  IF char_length(btrim(COALESCE(v_event.description, ''))) < 20
     OR char_length(btrim(COALESCE(v_event.description, ''))) > 5000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Description must be between 20 and 5000 characters'
      USING ERRCODE = '22023';
  END IF;

  IF NULLIF(btrim(COALESCE(v_event.division, '')), '') IS NULL
     OR NULLIF(btrim(COALESCE(v_event.district, '')), '') IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Division and district are required'
      USING ERRCODE = '22023';
  END IF;

  IF v_event.guest_count < 1 OR v_event.budget_min < 0 OR v_event.budget_max < v_event.budget_min THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid guest count or budget range'
      USING ERRCODE = '22023';
  END IF;

  IF v_event.event_end_date IS NOT NULL AND v_event.event_end_date < v_event.event_date THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Event end date must be on or after event date'
      USING ERRCODE = '22023';
  END IF;

  IF v_event.event_date <= v_today_dhaka THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Event date must be after today in Asia/Dhaka'
      USING ERRCODE = '22023';
  END IF;

  IF v_event.bidding_deadline <= now() THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Bidding deadline must be in the future'
      USING ERRCODE = '22023';
  END IF;

  v_event_midnight_dhaka := (v_event.event_date::timestamp AT TIME ZONE 'Asia/Dhaka');
  IF v_event.bidding_deadline >= v_event_midnight_dhaka THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Bidding deadline must be before 00:00 Asia/Dhaka of event date'
      USING ERRCODE = '22023';
  END IF;

  IF v_event.is_invite_only = true THEN
    SELECT sp.tier
    INTO v_plan_tier
    FROM public.subscriptions s
    JOIN public.subscription_plans sp ON sp.id = s.plan_id
    WHERE s.subscriber_id = v_uid
      AND s.status IN ('trialing', 'active', 'past_due')
    LIMIT 1;

    IF COALESCE(v_plan_tier, 'free'::public.plan_tier) NOT IN ('basic', 'premium') THEN
      RAISE EXCEPTION 'FORBIDDEN: Invite-only events require Host Basic or Host Premium plan'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  v_quota_ok := public.consume_monthly_quota(v_uid, 'event');
  IF NOT v_quota_ok THEN
    RAISE EXCEPTION 'QUOTA_EXCEEDED: Monthly published event quota reached'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.events
  SET status = 'published'
  WHERE id = p_event_id;

  RETURN 'published'::public.event_status;
END;
$$;

REVOKE ALL ON FUNCTION public.publish_event(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_event(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.close_event_bidding(p_event_id uuid)
RETURNS public.event_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_event public.events%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'host' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active host accounts may close event bidding'
      USING ERRCODE = '42501';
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

  IF v_event.status <> 'published' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Bidding can only be closed on a published event'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.events
  SET status = 'bidding_closed'
  WHERE id = p_event_id;

  RETURN 'bidding_closed'::public.event_status;
END;
$$;

REVOKE ALL ON FUNCTION public.close_event_bidding(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_event_bidding(uuid) TO authenticated;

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

  -- Note (D5): No quota refund when cancelling a published event.
  UPDATE public.events
  SET
    status = 'cancelled',
    cancellation_reason = v_reason,
    cancelled_by = v_uid,
    cancelled_at = now()
  WHERE id = p_event_id;

  RETURN 'cancelled'::public.event_status;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_event(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_event(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_event_invite_only(
  p_event_id uuid,
  p_value boolean
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_event public.events%ROWTYPE;
  v_plan_tier public.plan_tier;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'host' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active host accounts may configure invite-only mode'
      USING ERRCODE = '42501';
  END IF;

  IF p_value IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invite-only value is required'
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

  IF v_event.status NOT IN ('draft', 'published') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Invite-only mode can only be updated while event is draft or published'
      USING ERRCODE = '22023';
  END IF;

  IF p_value = true THEN
    SELECT sp.tier
    INTO v_plan_tier
    FROM public.subscriptions s
    JOIN public.subscription_plans sp ON sp.id = s.plan_id
    WHERE s.subscriber_id = v_uid
      AND s.status IN ('trialing', 'active', 'past_due')
    LIMIT 1;

    IF COALESCE(v_plan_tier, 'free'::public.plan_tier) NOT IN ('basic', 'premium') THEN
      RAISE EXCEPTION 'FORBIDDEN: Invite-only events require Host Basic or Host Premium plan'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  UPDATE public.events
  SET is_invite_only = p_value
  WHERE id = p_event_id;

  RETURN p_value;
END;
$$;

REVOKE ALL ON FUNCTION public.set_event_invite_only(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_event_invite_only(uuid, boolean) TO authenticated;

-- 9. ENABLE ROW LEVEL SECURITY & S3 POLICIES (Decision D4)
ALTER TABLE public.event_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_usage ENABLE ROW LEVEL SECURITY;

-- Event Categories
DROP POLICY IF EXISTS "event_categories_select" ON public.event_categories;
CREATE POLICY "event_categories_select" ON public.event_categories
  FOR SELECT USING (is_active = true OR public.is_admin());

DROP POLICY IF EXISTS "event_categories_admin_all" ON public.event_categories;
CREATE POLICY "event_categories_admin_all" ON public.event_categories
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Events (D4: Strictly owner or admin in S3; no company/vendor/invitation branches yet)
DROP POLICY IF EXISTS "events_select" ON public.events;
CREATE POLICY "events_select" ON public.events
  FOR SELECT USING (
    public.is_admin()
    OR host_id = auth.uid()
  );

DROP POLICY IF EXISTS "events_insert_host" ON public.events;
CREATE POLICY "events_insert_host" ON public.events
  FOR INSERT WITH CHECK (
    host_id = auth.uid()
    AND public.current_user_role() = 'host'
  );

DROP POLICY IF EXISTS "events_update" ON public.events;
CREATE POLICY "events_update" ON public.events
  FOR UPDATE USING (host_id = auth.uid() OR public.is_admin())
  WITH CHECK (host_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "events_delete" ON public.events;

-- Event Attachments (D4: Strictly host owner or admin in S3)
DROP POLICY IF EXISTS "event_attachments_select" ON public.event_attachments;
CREATE POLICY "event_attachments_select" ON public.event_attachments
  FOR SELECT USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = event_attachments.event_id
        AND e.host_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "event_attachments_insert" ON public.event_attachments;
CREATE POLICY "event_attachments_insert" ON public.event_attachments
  FOR INSERT WITH CHECK (
    uploaded_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = event_id
        AND e.host_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "event_attachments_delete" ON public.event_attachments;
CREATE POLICY "event_attachments_delete" ON public.event_attachments
  FOR DELETE USING (
    public.is_admin()
    OR (
      uploaded_by = auth.uid()
      AND EXISTS (
        SELECT 1 FROM public.events e
        WHERE e.id = event_attachments.event_id
          AND e.host_id = auth.uid()
          AND e.status IN ('draft', 'published')
      )
    )
  );

-- Subscription Usage (Owner/admin SELECT only; mutations via consume_monthly_quota)
DROP POLICY IF EXISTS "subscription_usage_select" ON public.subscription_usage;
CREATE POLICY "subscription_usage_select" ON public.subscription_usage
  FOR SELECT USING (subscriber_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "subscription_usage_admin_all" ON public.subscription_usage;
CREATE POLICY "subscription_usage_admin_all" ON public.subscription_usage
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- 10. NATIVE POSTGRES TABLE & COLUMN PRIVILEGES (Decision D1)
-- Keep service_role untouched; restrict anon and authenticated strictly.
REVOKE ALL ON TABLE public.events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.events TO authenticated;
GRANT INSERT (
  host_id,
  category_id,
  title,
  description,
  event_date,
  event_end_date,
  start_time,
  division,
  district,
  venue_name,
  address_line,
  guest_count,
  budget_min,
  budget_max,
  bidding_deadline
) ON TABLE public.events TO authenticated;
GRANT UPDATE (
  category_id,
  title,
  description,
  event_date,
  event_end_date,
  start_time,
  division,
  district,
  venue_name,
  address_line,
  guest_count,
  budget_min,
  budget_max,
  bidding_deadline
) ON TABLE public.events TO authenticated;

REVOKE ALL ON TABLE public.event_attachments FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON TABLE public.event_attachments TO authenticated;
GRANT INSERT (
  event_id,
  uploaded_by,
  file_path,
  file_name,
  mime_type,
  file_size_bytes
) ON TABLE public.event_attachments TO authenticated;

REVOKE ALL ON TABLE public.event_categories FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.event_categories TO anon, authenticated;

REVOKE ALL ON TABLE public.subscription_usage FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.subscription_usage TO authenticated;

-- 11. STORAGE BUCKET & POLICIES: event-attachments (5 MB private)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'event-attachments',
  'event-attachments',
  false,
  5242880,
  ARRAY['image/webp', 'image/jpeg', 'image/png', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "storage_event_attachments_read" ON storage.objects;
CREATE POLICY "storage_event_attachments_read" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'event-attachments'
    AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin())
  );

DROP POLICY IF EXISTS "storage_event_attachments_write" ON storage.objects;
CREATE POLICY "storage_event_attachments_write" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'event-attachments'
    AND public.current_user_role() = 'host'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "storage_event_attachments_delete" ON storage.objects;
CREATE POLICY "storage_event_attachments_delete" ON storage.objects
  FOR DELETE USING (
    bucket_id = 'event-attachments'
    AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin())
  );
