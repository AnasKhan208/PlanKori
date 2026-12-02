-- ============================================================================
-- PlanKori — Slice S5 Migration: Direct Invitations, Bid Comparison, Notes & Award
-- File: supabase/migrations/0005_s05_invitations_award.sql
-- Prerequisite: 0001..0004 migrations applied
-- Target: Hosted Supabase PostgreSQL 15+ (Apply via Supabase SQL Editor)
-- Decisions Applied:
--   D1:  SELECT-only client privileges on event_invitations & escrow_milestones;
--        all writes via SECURITY DEFINER RPCs; bids.host_notes remains revoked.
--   D2:  Escrow enums + escrow_milestones (booking_id nullable uuid without FK
--        until S8; payments table deferred to S11); partial unique index on
--        (bid_id, sequence_order) WHERE track = 'host_to_company'.
--   D3:  calculate_milestone_schedule() 30/40/30 with last-milestone rounding,
--        commission snapshot at award, and Asia/Dhaka due dates.
--   D3b: subscription_plans.max_invites_per_event (host_free=3, host_basic=10,
--        host_premium=NULL, company/vendor=NULL).
--   D4:  invite_company_to_event, mark_invitation_viewed, decline_invitation
--        (with redacted decline_reason <= 300 chars).
--   D5:  company_open_events & submit_bid extended for invited invite-only
--        events and automatic invitation status='responded'.
--   D6:  save_bid_host_notes & get_event_bid_notes RPCs (host owner only).
--   D7:  shortlist_or_reject_bid RPC (no chat creation in S5).
--   D8:  Atomic award_event_to_bid RPC with row locks, award window,
--        PHONE_REQUIRED guard, company verification check, and 3 milestones.
-- ============================================================================

-- 1. PLAN COLUMN (D3b)
ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS max_invites_per_event int
  CHECK (max_invites_per_event IS NULL OR max_invites_per_event >= 0);

UPDATE public.subscription_plans
SET max_invites_per_event = CASE code
  WHEN 'host_free' THEN 3
  WHEN 'host_basic' THEN 10
  ELSE NULL
END;

-- 2. S5 ENUMERATED TYPES (D2, D4)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'invitation_status') THEN
    CREATE TYPE public.invitation_status AS ENUM (
      'pending',
      'viewed',
      'responded',
      'declined',
      'expired'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'escrow_track') THEN
    CREATE TYPE public.escrow_track AS ENUM (
      'host_to_company',
      'company_to_vendor'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'milestone_type') THEN
    CREATE TYPE public.milestone_type AS ENUM (
      'advance',
      'milestone',
      'final'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'milestone_status') THEN
    CREATE TYPE public.milestone_status AS ENUM (
      'pending',
      'funded',
      'release_requested',
      'approved_for_release',
      'released',
      'disputed',
      'refunded'
    );
  END IF;
END;
$$;

-- 3. EVENT INVITATIONS TABLE (D4)
CREATE TABLE IF NOT EXISTS public.event_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  invited_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  message text,
  status public.invitation_status NOT NULL DEFAULT 'pending',
  decline_reason text,
  responded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, company_id)
);

ALTER TABLE public.event_invitations
  ADD COLUMN IF NOT EXISTS decline_reason text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_event_invitations_message_len'
  ) THEN
    ALTER TABLE public.event_invitations
      ADD CONSTRAINT chk_event_invitations_message_len
      CHECK (message IS NULL OR char_length(message) <= 500);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_event_invitations_decline_reason_len'
  ) THEN
    ALTER TABLE public.event_invitations
      ADD CONSTRAINT chk_event_invitations_decline_reason_len
      CHECK (decline_reason IS NULL OR char_length(decline_reason) <= 300);
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_event_invitations_event
  ON public.event_invitations (event_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_event_invitations_company
  ON public.event_invitations (company_id, status, created_at DESC);

DROP TRIGGER IF EXISTS trg_event_invitations_updated_at ON public.event_invitations;
CREATE TRIGGER trg_event_invitations_updated_at
  BEFORE UPDATE ON public.event_invitations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. ESCROW MILESTONES TABLE (D2: booking_id nullable uuid without FK until S8)
CREATE TABLE IF NOT EXISTS public.escrow_milestones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  track public.escrow_track NOT NULL,
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE RESTRICT,
  bid_id uuid REFERENCES public.bids(id) ON DELETE RESTRICT,
  booking_id uuid,
  payer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  payee_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  milestone_type public.milestone_type NOT NULL,
  title text NOT NULL,
  sequence_order int NOT NULL CHECK (sequence_order BETWEEN 1 AND 10),
  percentage numeric(5, 2) NOT NULL CHECK (percentage > 0 AND percentage <= 100),
  gross_amount numeric(12, 2) NOT NULL CHECK (gross_amount > 0),
  commission_rate_pct numeric(5, 2) NOT NULL CHECK (commission_rate_pct >= 0 AND commission_rate_pct <= 100),
  commission_amount numeric(12, 2) NOT NULL CHECK (commission_amount >= 0),
  net_payout_amount numeric(12, 2) NOT NULL CHECK (net_payout_amount >= 0),
  due_date date NOT NULL,
  status public.milestone_status NOT NULL DEFAULT 'pending',
  funded_at timestamptz,
  release_requested_at timestamptz,
  release_note text,
  released_at timestamptz,
  refunded_amount numeric(12, 2) NOT NULL DEFAULT 0.00 CHECK (refunded_amount >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_milestone_amounts CHECK (gross_amount = commission_amount + net_payout_amount),
  CONSTRAINT chk_milestone_track_refs CHECK (
    (track = 'host_to_company' AND bid_id IS NOT NULL AND booking_id IS NULL)
    OR
    (track = 'company_to_vendor' AND booking_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_escrow_milestones_host_to_company_unique
  ON public.escrow_milestones (bid_id, sequence_order)
  WHERE track = 'host_to_company';

CREATE INDEX IF NOT EXISTS idx_escrow_event_booking
  ON public.escrow_milestones (event_id, booking_id, status);

CREATE INDEX IF NOT EXISTS idx_escrow_event_seq
  ON public.escrow_milestones (event_id, sequence_order);

CREATE INDEX IF NOT EXISTS idx_escrow_payer
  ON public.escrow_milestones (payer_id, status);

CREATE INDEX IF NOT EXISTS idx_escrow_payee
  ON public.escrow_milestones (payee_id, status);

DROP TRIGGER IF EXISTS trg_escrow_milestones_updated_at ON public.escrow_milestones;
CREATE TRIGGER trg_escrow_milestones_updated_at
  BEFORE UPDATE ON public.escrow_milestones
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 5. RLS & STRICT SELECT-ONLY CLIENT PRIVILEGES (D1)
ALTER TABLE public.event_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.escrow_milestones ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "event_invitations_select" ON public.event_invitations;
DROP POLICY IF EXISTS "event_invitations_insert" ON public.event_invitations;
DROP POLICY IF EXISTS "event_invitations_update" ON public.event_invitations;
DROP POLICY IF EXISTS "event_invitations_delete" ON public.event_invitations;

CREATE POLICY "event_invitations_select" ON public.event_invitations
  FOR SELECT USING (
    public.is_admin()
    OR invited_by = auth.uid()
    OR company_id = public.current_company_id()
  );

REVOKE ALL ON TABLE public.event_invitations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.event_invitations TO authenticated;

DROP POLICY IF EXISTS "escrow_milestones_select" ON public.escrow_milestones;
DROP POLICY IF EXISTS "escrow_milestones_insert_parties" ON public.escrow_milestones;
DROP POLICY IF EXISTS "escrow_milestones_update_parties" ON public.escrow_milestones;

CREATE POLICY "escrow_milestones_select" ON public.escrow_milestones
  FOR SELECT USING (
    public.is_admin()
    OR payer_id = auth.uid()
    OR payee_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = escrow_milestones.event_id AND e.host_id = auth.uid()
    )
  );

REVOKE ALL ON TABLE public.escrow_milestones FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.escrow_milestones TO authenticated;

-- 6. HELPER FUNCTIONS (D3, D5)
CREATE OR REPLACE FUNCTION public.is_company_invited_to_event(p_event_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.event_invitations ei
    WHERE ei.event_id = p_event_id
      AND ei.company_id = public.current_company_id()
      AND ei.status <> 'declined'
  );
$$;

REVOKE ALL ON FUNCTION public.is_company_invited_to_event(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_company_invited_to_event(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.calculate_milestone_schedule(
  p_total numeric,
  p_commission_rate_pct numeric,
  p_event_date date,
  p_event_end_date date DEFAULT NULL,
  p_award_date date DEFAULT NULL
)
RETURNS TABLE (
  sequence_order int,
  milestone_type public.milestone_type,
  title text,
  percentage numeric(5, 2),
  gross_amount numeric(12, 2),
  commission_rate_pct numeric(5, 2),
  commission_amount numeric(12, 2),
  net_payout_amount numeric(12, 2),
  due_date date
)
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_total numeric(12, 2);
  v_rate numeric(5, 2);
  v_today date;
  v_minus_7 date;
  v_minus_1 date;
  v_due_2 date;
  v_due_3 date;
  v_gross_1 numeric(12, 2);
  v_gross_2 numeric(12, 2);
  v_gross_3 numeric(12, 2);
  v_comm_1 numeric(12, 2);
  v_comm_2 numeric(12, 2);
  v_comm_3 numeric(12, 2);
BEGIN
  IF p_total IS NULL OR p_total <= 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Milestone total must be > 0' USING ERRCODE = '22023';
  END IF;

  IF p_commission_rate_pct IS NULL OR p_commission_rate_pct < 0 OR p_commission_rate_pct > 100 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Commission rate must be between 0 and 100' USING ERRCODE = '22023';
  END IF;

  IF p_event_date IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Event date is required' USING ERRCODE = '22023';
  END IF;

  v_total := round(p_total, 2);
  v_rate := round(p_commission_rate_pct, 2);
  v_today := COALESCE(p_award_date, (now() AT TIME ZONE 'Asia/Dhaka')::date);

  v_gross_1 := round(v_total * 0.30, 2);
  v_gross_2 := round(v_total * 0.40, 2);
  v_gross_3 := v_total - v_gross_1 - v_gross_2;

  v_comm_1 := round(v_gross_1 * v_rate / 100.0, 2);
  v_comm_2 := round(v_gross_2 * v_rate / 100.0, 2);
  v_comm_3 := round(v_gross_3 * v_rate / 100.0, 2);

  v_minus_7 := p_event_date - 7;
  v_minus_1 := p_event_date - 1;
  IF v_minus_7 > v_today THEN
    v_due_2 := v_minus_7;
  ELSE
    v_due_2 := GREATEST(v_today, v_minus_1);
  END IF;

  v_due_3 := COALESCE(p_event_end_date, p_event_date);

  RETURN QUERY
  SELECT
    1,
    'advance'::public.milestone_type,
    'Advance (30%)'::text,
    30.00::numeric(5, 2),
    v_gross_1,
    v_rate,
    v_comm_1,
    (v_gross_1 - v_comm_1)::numeric(12, 2),
    v_today
  UNION ALL
  SELECT
    2,
    'milestone'::public.milestone_type,
    'Pre-event milestone (40%)'::text,
    40.00::numeric(5, 2),
    v_gross_2,
    v_rate,
    v_comm_2,
    (v_gross_2 - v_comm_2)::numeric(12, 2),
    v_due_2
  UNION ALL
  SELECT
    3,
    'final'::public.milestone_type,
    'Final payment (30%)'::text,
    30.00::numeric(5, 2),
    v_gross_3,
    v_rate,
    v_comm_3,
    (v_gross_3 - v_comm_3)::numeric(12, 2),
    v_due_3;
END;
$$;

REVOKE ALL ON FUNCTION public.calculate_milestone_schedule(numeric, numeric, date, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.calculate_milestone_schedule(numeric, numeric, date, date, date) TO authenticated, service_role;

-- 7. EXTEND SAFE VIEW company_open_events FOR INVITATIONS (D5)
-- Appends is_invite_only, is_invited, invitation_status, invitation_message at the END.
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
  e.created_at,
  e.is_invite_only,
  (ei.id IS NOT NULL) AS is_invited,
  ei.status AS invitation_status,
  ei.message AS invitation_message
FROM public.events e
LEFT JOIN public.event_invitations ei
  ON ei.event_id = e.id
 AND ei.company_id = public.current_company_id()
WHERE e.status = 'published'
  AND e.deleted_at IS NULL
  AND e.bidding_deadline > now()
  AND (
    e.is_invite_only = false
    OR (ei.id IS NOT NULL AND ei.status <> 'declined')
  )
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

-- 8. INVITATION RPCs (D4)
CREATE OR REPLACE FUNCTION public.invite_company_to_event(
  p_event_id uuid,
  p_company_id uuid,
  p_message text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_event public.events%ROWTYPE;
  v_company public.companies%ROWTYPE;
  v_message text;
  v_max_invites int;
  v_existing_count int;
  v_invitation_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'host' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active host accounts may invite companies'
      USING ERRCODE = '42501';
  END IF;

  -- Lock event row to enforce per-event invitation limit safely under concurrency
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

  IF v_event.status <> 'published' OR v_event.bidding_deadline <= now() THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Companies can only be invited to published events before bidding deadline'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_company
  FROM public.companies
  WHERE id = p_company_id AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Target company not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_company.verification_status <> 'verified' THEN
    RAISE EXCEPTION 'VERIFICATION_REQUIRED: Only verified companies can be invited'
      USING ERRCODE = '42501';
  END IF;

  v_message := NULLIF(btrim(COALESCE(p_message, '')), '');
  IF v_message IS NOT NULL THEN
    IF char_length(v_message) > 500 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Invitation message must be at most 500 characters'
        USING ERRCODE = '22023';
    END IF;
    v_message := public.redact_contact_info(v_message);
    IF char_length(v_message) > 500 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Invitation message exceeds 500 characters after contact redaction'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.event_invitations
    WHERE event_id = p_event_id AND company_id = p_company_id
  ) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: This company has already been invited to this event'
      USING ERRCODE = '22023';
  END IF;

  -- Check host plan invite cap (fallback to host_free = 3)
  SELECT sp.max_invites_per_event
  INTO v_max_invites
  FROM public.subscriptions s
  JOIN public.subscription_plans sp ON sp.id = s.plan_id
  WHERE s.subscriber_id = v_uid
    AND s.status IN ('trialing', 'active', 'past_due')
  LIMIT 1;

  IF NOT FOUND THEN
    SELECT sp.max_invites_per_event
    INTO v_max_invites
    FROM public.subscription_plans sp
    WHERE sp.code = 'host_free'
    LIMIT 1;
  END IF;

  SELECT count(*)::int
  INTO v_existing_count
  FROM public.event_invitations
  WHERE event_id = p_event_id;

  IF v_max_invites IS NOT NULL AND v_existing_count >= v_max_invites THEN
    RAISE EXCEPTION 'INVITE_LIMIT_REACHED: Direct invitation limit reached for your current host plan'
      USING ERRCODE = 'P0001';
  END IF;

  BEGIN
    INSERT INTO public.event_invitations (
      event_id,
      company_id,
      invited_by,
      message,
      status
    ) VALUES (
      p_event_id,
      p_company_id,
      v_uid,
      v_message,
      'pending'
    )
    RETURNING id INTO v_invitation_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: This company has already been invited to this event'
      USING ERRCODE = '22023';
  END;

  RETURN v_invitation_id;
END;
$$;

REVOKE ALL ON FUNCTION public.invite_company_to_event(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.invite_company_to_event(uuid, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_invitation_viewed(p_event_id uuid)
RETURNS public.invitation_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_company_id uuid;
  v_inv public.event_invitations%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'company' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active company accounts may view invitations'
      USING ERRCODE = '42501';
  END IF;

  SELECT id INTO v_company_id
  FROM public.companies
  WHERE owner_id = v_uid AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN: Company profile not found' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_inv
  FROM public.event_invitations
  WHERE event_id = p_event_id AND company_id = v_company_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Invitation not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_inv.status = 'pending' THEN
    UPDATE public.event_invitations
    SET status = 'viewed'
    WHERE id = v_inv.id;
    RETURN 'viewed'::public.invitation_status;
  END IF;

  RETURN v_inv.status;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_invitation_viewed(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_invitation_viewed(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.decline_invitation(
  p_event_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS public.invitation_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_company_id uuid;
  v_reason text;
  v_inv public.event_invitations%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'company' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active company accounts may decline invitations'
      USING ERRCODE = '42501';
  END IF;

  SELECT id INTO v_company_id
  FROM public.companies
  WHERE owner_id = v_uid AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN: Company profile not found' USING ERRCODE = '42501';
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
  INTO v_inv
  FROM public.event_invitations
  WHERE event_id = p_event_id AND company_id = v_company_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Invitation not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_inv.status NOT IN ('pending', 'viewed') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Invitation cannot be declined in its current status'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.bids
    WHERE event_id = p_event_id AND company_id = v_company_id
  ) THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Cannot decline an invitation after placing a bid'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.event_invitations
  SET
    status = 'declined',
    decline_reason = v_reason,
    responded_at = now()
  WHERE id = v_inv.id;

  RETURN 'declined'::public.invitation_status;
END;
$$;

REVOKE ALL ON FUNCTION public.decline_invitation(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decline_invitation(uuid, text) TO authenticated;

-- 9. REPLACE submit_bid FOR INVITE-ONLY EVENTS & RESPONDED STATUS (D5)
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

  IF v_event.status <> 'published' OR v_event.bidding_deadline <= now() THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Event is closed, expired, or draft'
      USING ERRCODE = '22023';
  END IF;

  IF v_event.is_invite_only = true THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.event_invitations ei
      WHERE ei.event_id = p_event_id
        AND ei.company_id = v_company.id
        AND ei.status <> 'declined'
    ) THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Event is invite-only and your company does not have an active invitation'
        USING ERRCODE = '22023';
    END IF;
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

  -- INSERT first so duplicate_bid / validation failures never consume a quota slot (S4 D2)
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
    RAISE EXCEPTION 'QUOTA_EXCEEDED: Monthly bid quota reached'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.event_invitations
  SET
    status = 'responded',
    responded_at = now()
  WHERE event_id = p_event_id
    AND company_id = v_company.id
    AND status IN ('pending', 'viewed');

  RETURN v_bid_id;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_bid(uuid, numeric, text, jsonb, jsonb, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_bid(uuid, numeric, text, jsonb, jsonb, timestamptz) TO authenticated;

-- 10. HOST PRIVATE NOTES RPCs (D6)
CREATE OR REPLACE FUNCTION public.save_bid_host_notes(
  p_bid_id uuid,
  p_notes text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_bid public.bids%ROWTYPE;
  v_event_host_id uuid;
  v_event_deleted_at timestamptz;
  v_notes text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'host' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active host accounts may save bid notes'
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

  SELECT host_id, deleted_at
  INTO v_event_host_id, v_event_deleted_at
  FROM public.events
  WHERE id = v_bid.event_id;

  IF NOT FOUND OR v_event_deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: Parent event not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_event_host_id <> v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: You do not own this event' USING ERRCODE = '42501';
  END IF;

  IF v_bid.status = 'withdrawn' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Cannot edit notes on a withdrawn bid'
      USING ERRCODE = '22023';
  END IF;

  v_notes := NULLIF(btrim(COALESCE(p_notes, '')), '');
  IF v_notes IS NOT NULL AND char_length(v_notes) > 2000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Host notes must be at most 2000 characters'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.bids
  SET host_notes = v_notes
  WHERE id = p_bid_id;

  RETURN p_bid_id;
END;
$$;

REVOKE ALL ON FUNCTION public.save_bid_host_notes(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_bid_host_notes(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_event_bid_notes(p_event_id uuid)
RETURNS TABLE (
  bid_id uuid,
  host_notes text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_host_id uuid;
  v_deleted_at timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'host' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active host accounts may read bid notes'
      USING ERRCODE = '42501';
  END IF;

  SELECT host_id, deleted_at
  INTO v_host_id, v_deleted_at
  FROM public.events
  WHERE id = p_event_id;

  IF NOT FOUND OR v_deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: Event not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_host_id <> v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: You do not own this event' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT b.id, b.host_notes
  FROM public.bids b
  WHERE b.event_id = p_event_id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_event_bid_notes(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_event_bid_notes(uuid) TO authenticated;

-- 11. SHORTLIST OR REJECT BID RPC (D7)
CREATE OR REPLACE FUNCTION public.shortlist_or_reject_bid(
  p_bid_id uuid,
  p_decision text
)
RETURNS public.bid_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_event_id uuid;
  v_event public.events%ROWTYPE;
  v_bid public.bids%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'host' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active host accounts may shortlist or reject bids'
      USING ERRCODE = '42501';
  END IF;

  IF p_decision IS NULL OR p_decision NOT IN ('shortlisted', 'rejected') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Decision must be shortlisted or rejected'
      USING ERRCODE = '22023';
  END IF;

  SELECT event_id INTO v_event_id
  FROM public.bids
  WHERE id = p_bid_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Bid not found' USING ERRCODE = 'P0002';
  END IF;

  -- Lock parent event first (consistent lock order with award_event_to_bid)
  SELECT *
  INTO v_event
  FROM public.events
  WHERE id = v_event_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Event not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_event.host_id <> v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: You do not own this event' USING ERRCODE = '42501';
  END IF;

  IF v_event.status NOT IN ('published', 'bidding_closed') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Bids can only be shortlisted or rejected while event is published or bidding_closed'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_bid
  FROM public.bids
  WHERE id = p_bid_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Bid not found' USING ERRCODE = 'P0002';
  END IF;

  IF p_decision = 'shortlisted' THEN
    IF v_bid.status <> 'submitted' THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Only submitted bids can be shortlisted'
        USING ERRCODE = '22023';
    END IF;
  ELSE
    IF v_bid.status NOT IN ('submitted', 'shortlisted') THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Only submitted or shortlisted bids can be rejected'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  UPDATE public.bids
  SET status = p_decision::public.bid_status
  WHERE id = p_bid_id;

  RETURN p_decision::public.bid_status;
END;
$$;

REVOKE ALL ON FUNCTION public.shortlist_or_reject_bid(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shortlist_or_reject_bid(uuid, text) TO authenticated;

-- 12. ATOMIC AWARD RPC WITH TRACK 1 ESCROW MILESTONES (D2, D3, D8)
CREATE OR REPLACE FUNCTION public.award_event_to_bid(
  p_event_id uuid,
  p_bid_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_host_phone text;
  v_event public.events%ROWTYPE;
  v_bid public.bids%ROWTYPE;
  v_company public.companies%ROWTYPE;
  v_commission_rate_pct numeric(5, 2);
  v_today_dhaka date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_milestones jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role, phone
  INTO v_role, v_host_phone
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'host' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active host accounts may award events'
      USING ERRCODE = '42501';
  END IF;

  -- Lock event row first to serialize concurrent award calls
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

  IF v_event.status NOT IN ('published', 'bidding_closed') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Event cannot be awarded in its current status'
      USING ERRCODE = '22023';
  END IF;

  IF now() > v_event.bidding_deadline + interval '7 days' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: The 7-day post-deadline award window has expired'
      USING ERRCODE = '22023';
  END IF;

  IF v_event.event_date <= v_today_dhaka THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Event date must be after today in Asia/Dhaka'
      USING ERRCODE = '22023';
  END IF;

  IF NULLIF(btrim(COALESCE(v_host_phone, '')), '') IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: PHONE_REQUIRED: Host phone number is required before awarding an event'
      USING ERRCODE = '22023';
  END IF;

  -- Lock target bid row
  SELECT *
  INTO v_bid
  FROM public.bids
  WHERE id = p_bid_id AND event_id = p_event_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Bid not found for this event' USING ERRCODE = 'P0002';
  END IF;

  IF v_bid.status NOT IN ('submitted', 'shortlisted') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Only submitted or shortlisted bids can be awarded'
      USING ERRCODE = '22023';
  END IF;

  IF v_bid.valid_until <= now() THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Selected bid validity has expired'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_company
  FROM public.companies
  WHERE id = v_bid.company_id AND deleted_at IS NULL;

  IF NOT FOUND OR v_company.verification_status <> 'verified' THEN
    RAISE EXCEPTION 'VERIFICATION_REQUIRED: Awarded company must still be verified and active'
      USING ERRCODE = '42501';
  END IF;

  -- Snapshot commission rate from the company owner's current subscription plan (fallback company_free)
  SELECT sp.commission_rate_pct
  INTO v_commission_rate_pct
  FROM public.subscriptions s
  JOIN public.subscription_plans sp ON sp.id = s.plan_id
  WHERE s.subscriber_id = v_company.owner_id
    AND s.status IN ('trialing', 'active', 'past_due')
  LIMIT 1;

  IF NOT FOUND THEN
    SELECT sp.commission_rate_pct
    INTO v_commission_rate_pct
    FROM public.subscription_plans sp
    WHERE sp.code = 'company_free'
    LIMIT 1;
  END IF;

  v_commission_rate_pct := COALESCE(v_commission_rate_pct, 5.00);

  -- 1) Accept chosen bid
  UPDATE public.bids
  SET
    status = 'accepted',
    accepted_at = now()
  WHERE id = p_bid_id;

  -- 2) Reject other submitted/shortlisted bids (leave withdrawn and expired untouched)
  UPDATE public.bids
  SET status = 'rejected'
  WHERE event_id = p_event_id
    AND id <> p_bid_id
    AND status IN ('submitted', 'shortlisted');

  -- 3) Transition event to awarded
  UPDATE public.events
  SET
    status = 'awarded',
    winning_bid_id = p_bid_id,
    awarded_company_id = v_company.id,
    agreed_total_amount = v_bid.proposed_amount
  WHERE id = p_event_id;

  -- 4) Generate 3 Track 1 escrow milestones (S8 adds booking FK; S11 adds funding)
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
      'host_to_company'::public.escrow_track,
      p_event_id,
      p_bid_id,
      NULL,
      v_event.host_id,
      v_company.owner_id,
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
      v_bid.proposed_amount,
      v_commission_rate_pct,
      v_event.event_date,
      v_event.event_end_date,
      v_today_dhaka
    ) AS sched
    RETURNING
      id,
      track,
      event_id,
      bid_id,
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
    'event_id', p_event_id,
    'event_status', 'awarded',
    'winning_bid_id', p_bid_id,
    'awarded_company_id', v_company.id,
    'agreed_total_amount', v_bid.proposed_amount,
    'milestones', v_milestones
  );
END;
$$;

REVOKE ALL ON FUNCTION public.award_event_to_bid(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.award_event_to_bid(uuid, uuid) TO authenticated;
