-- ============================================================================
-- PlanKori — Slice S11a Migration: Payments Foundation, SSLCommerz & bKash
--            Verification, Two-Track Milestone Funding & Subscription Checkout
-- File: supabase/migrations/0011_s11a_payments_funding.sql
-- Prerequisite: 0001..0010 migrations applied
-- Target: Hosted Supabase PostgreSQL 15+ (Apply via Supabase SQL Editor)
-- Decisions Applied (D1..D7):
--   D2:  payments table + payment enums + metadata + escrow_milestones.funded_payment_id
--        + partial unique live-session & trx indexes + column-scoped SELECT RLS
--        hiding gateway_raw_payload/gateway_session_key/gateway_val_id/failure_reason.
--   D3:  SECURITY DEFINER payment RPCs (create_payment_session,
--        create_subscription_payment_session, record_payment_session, and
--        service_role-only complete_payment, fail_payment, get_payment_for_gateway,
--        whitelist_gateway_payload) + late-conflict refund obligation rule.
--   D7:  Exception-isolated AFTER triggers for milestone_funded, contacts_unlocked,
--        booking_confirmed, and payment_refund_pending.
-- ============================================================================

-- 1. TOP-LEVEL ENUM VALUE ADDITION (D7)
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'payment_refund_pending';

-- 2. PAYMENT ENUMS (D2)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'payment_gateway') THEN
    CREATE TYPE public.payment_gateway AS ENUM (
      'sslcommerz',
      'bkash',
      'manual_bank'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'payment_purpose') THEN
    CREATE TYPE public.payment_purpose AS ENUM (
      'subscription',
      'host_escrow',
      'vendor_escrow',
      'refund',
      'payout'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'payment_status') THEN
    CREATE TYPE public.payment_status AS ENUM (
      'initiated',
      'processing',
      'succeeded',
      'failed',
      'cancelled',
      'refunded'
    );
  END IF;
END;
$$;

-- 3. PAYMENTS TABLE & ESCROW_MILESTONES LINK (D2)
CREATE TABLE IF NOT EXISTS public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_reference text NOT NULL UNIQUE CHECK (char_length(payment_reference) BETWEEN 5 AND 30),
  payer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  payee_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  purpose public.payment_purpose NOT NULL,
  gateway public.payment_gateway NOT NULL,
  subscription_id uuid REFERENCES public.subscriptions(id) ON DELETE RESTRICT,
  milestone_id uuid REFERENCES public.escrow_milestones(id) ON DELETE RESTRICT,
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL DEFAULT 'BDT' CHECK (currency = 'BDT'),
  status public.payment_status NOT NULL DEFAULT 'initiated',
  gateway_session_key text,
  gateway_trx_id text,
  gateway_val_id text,
  gateway_raw_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  paid_at timestamptz,
  failure_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.escrow_milestones
  ADD COLUMN IF NOT EXISTS funded_at timestamptz;

ALTER TABLE public.escrow_milestones
  ADD COLUMN IF NOT EXISTS funded_payment_id uuid REFERENCES public.payments(id) ON DELETE RESTRICT;

DROP TRIGGER IF EXISTS trg_payments_updated_at ON public.payments;
CREATE TRIGGER trg_payments_updated_at
  BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Indexes (D2)
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_gateway_trx_unique
  ON public.payments (gateway, gateway_trx_id)
  WHERE gateway_trx_id IS NOT NULL;

DROP INDEX IF EXISTS public.idx_payments_milestone_live_unique;
CREATE UNIQUE INDEX idx_payments_milestone_live_unique
  ON public.payments (milestone_id)
  WHERE purpose IN ('host_escrow', 'vendor_escrow')
    AND status IN ('initiated', 'processing')
    AND milestone_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_subscription_live_unique
  ON public.payments (payer_id)
  WHERE purpose = 'subscription' AND status IN ('initiated', 'processing');

CREATE INDEX IF NOT EXISTS idx_payments_payer
  ON public.payments (payer_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_payments_milestone
  ON public.payments (milestone_id)
  WHERE milestone_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payments_status
  ON public.payments (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_payments_session_key
  ON public.payments (gateway, gateway_session_key)
  WHERE gateway_session_key IS NOT NULL;

-- 4. RLS & COLUMN-SCOPED PRIVILEGES ON PAYMENTS (D2)
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "payments_select" ON public.payments;
DROP POLICY IF EXISTS "payments_admin_only_write" ON public.payments;

CREATE POLICY "payments_select" ON public.payments
  FOR SELECT USING (
    public.is_admin()
    OR payer_id = auth.uid()
    OR payee_id = auth.uid()
  );

REVOKE ALL ON TABLE public.payments FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id,
  payment_reference,
  payer_id,
  payee_id,
  purpose,
  gateway,
  subscription_id,
  milestone_id,
  amount,
  currency,
  status,
  gateway_trx_id,
  metadata,
  paid_at,
  created_at,
  updated_at
) ON TABLE public.payments TO authenticated;
GRANT ALL ON TABLE public.payments TO service_role;

-- Confirm escrow_milestones remains SELECT-only for authenticated (S5 D1)
REVOKE INSERT, UPDATE, DELETE ON TABLE public.escrow_milestones FROM PUBLIC, anon, authenticated;

-- 5. UPDATE notification_requires_email TO INCLUDE payment_refund_pending (D7)
CREATE OR REPLACE FUNCTION public.notification_requires_email(p_type public.notification_type)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT p_type::text IN (
    'event_invited',
    'bid_accepted',
    'verification_updated',
    'booking_confirmed',
    'milestone_funded',
    'milestone_released',
    'dispute_opened',
    'dispute_resolved',
    'subscription_expiring',
    'payment_refund_pending'
  );
$$;

REVOKE ALL ON FUNCTION public.notification_requires_email(public.notification_type) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.notification_requires_email(public.notification_type) TO authenticated, service_role;

-- 6. PAYLOAD WHITELIST & REFERENCE GENERATOR HELPERS (D2, D3)
CREATE OR REPLACE FUNCTION public.whitelist_gateway_payload(
  p_gateway public.payment_gateway,
  p_raw jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_allowed_keys text[];
  v_key text;
  v_val jsonb;
  v_result jsonb := '{}'::jsonb;
BEGIN
  IF p_raw IS NULL OR jsonb_typeof(p_raw) <> 'object' THEN
    RETURN '{}'::jsonb;
  END IF;

  IF p_gateway = 'sslcommerz' THEN
    v_allowed_keys := ARRAY[
      'tran_id',
      'val_id',
      'status',
      'amount',
      'currency',
      'bank_tran_id',
      'tran_date',
      'risk_level',
      'store_amount'
    ];
  ELSIF p_gateway = 'bkash' THEN
    v_allowed_keys := ARRAY[
      'paymentID',
      'trxID',
      'transactionStatus',
      'amount',
      'currency',
      'merchantInvoiceNumber',
      'paymentExecuteTime'
    ];
  ELSE
    RETURN '{}'::jsonb;
  END IF;

  FOREACH v_key IN ARRAY v_allowed_keys
  LOOP
    IF p_raw ? v_key THEN
      v_val := p_raw -> v_key;
      IF jsonb_typeof(v_val) IN ('string', 'number', 'boolean') THEN
        v_result := v_result || jsonb_build_object(v_key, v_val);
      END IF;
    END IF;
  END LOOP;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.whitelist_gateway_payload(public.payment_gateway, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whitelist_gateway_payload(public.payment_gateway, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.generate_payment_reference()
RETURNS text
LANGUAGE plpgsql
VOLATILE
SET search_path = public
AS $$
DECLARE
  v_date_part text := to_char((now() AT TIME ZONE 'Asia/Dhaka')::date, 'YYYYMMDD');
  v_rand text := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
BEGIN
  RETURN 'PKP-' || v_date_part || '-' || v_rand;
END;
$$;

REVOKE ALL ON FUNCTION public.generate_payment_reference() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_payment_reference() TO service_role;

-- 7. CLIENT-CALLABLE PAYMENT SESSION RPCs (D3)

CREATE OR REPLACE FUNCTION public.create_payment_session(
  p_milestone_id uuid,
  p_gateway public.payment_gateway
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_ms public.escrow_milestones%ROWTYPE;
  v_evt public.events%ROWTYPE;
  v_bid public.bids%ROWTYPE;
  v_bkg public.bookings%ROWTYPE;
  v_vnd public.vendors%ROWTYPE;
  v_track public.escrow_track;
  v_evt_id uuid;
  v_bid_id uuid;
  v_bkg_id uuid;
  v_end_date date;
  v_unfunded_prev_exists boolean := false;
  v_purpose public.payment_purpose;
  v_ref text;
  v_payment_id uuid;
  v_attempts int := 0;
  v_constraint text;
  v_metadata jsonb;
  v_desc text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_profile
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN: Active account required' USING ERRCODE = '42501';
  END IF;

  IF p_milestone_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: milestone_id is required' USING ERRCODE = '22023';
  END IF;

  IF p_gateway IS NULL OR p_gateway NOT IN ('sslcommerz', 'bkash') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Gateway must be sslcommerz or bkash' USING ERRCODE = '22023';
  END IF;

  SELECT track, event_id, bid_id, booking_id
  INTO v_track, v_evt_id, v_bid_id, v_bkg_id
  FROM public.escrow_milestones
  WHERE id = p_milestone_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Milestone not found' USING ERRCODE = 'P0002';
  END IF;

  -- Lock parent contract rows before milestone row (deadlock-free order)
  IF v_track = 'host_to_company' THEN
    SELECT * INTO v_evt
    FROM public.events
    WHERE id = v_evt_id
    FOR UPDATE;

    SELECT * INTO v_bid
    FROM public.bids
    WHERE id = v_bid_id
    FOR UPDATE;

    SELECT * INTO v_ms
    FROM public.escrow_milestones
    WHERE id = p_milestone_id
    FOR UPDATE;
  ELSE
    SELECT * INTO v_bkg
    FROM public.bookings
    WHERE id = v_bkg_id
    FOR UPDATE;

    SELECT * INTO v_ms
    FROM public.escrow_milestones
    WHERE id = p_milestone_id
    FOR UPDATE;

    SELECT * INTO v_vnd
    FROM public.vendors
    WHERE id = v_bkg.vendor_id
    FOR UPDATE;
  END IF;

  IF v_ms.payer_id <> v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the milestone payer can initiate payment' USING ERRCODE = '42501';
  END IF;

  IF v_ms.status <> 'pending' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Milestone is not pending' USING ERRCODE = '22023';
  END IF;

  -- Sequence order check within same contract
  IF v_track = 'host_to_company' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.escrow_milestones em
      WHERE em.track = 'host_to_company'
        AND em.bid_id = v_ms.bid_id
        AND em.sequence_order < v_ms.sequence_order
        AND em.status NOT IN ('funded', 'release_requested', 'approved_for_release', 'released')
    ) INTO v_unfunded_prev_exists;
  ELSE
    SELECT EXISTS (
      SELECT 1
      FROM public.escrow_milestones em
      WHERE em.track = 'company_to_vendor'
        AND em.booking_id = v_ms.booking_id
        AND em.sequence_order < v_ms.sequence_order
        AND em.status NOT IN ('funded', 'release_requested', 'approved_for_release', 'released')
    ) INTO v_unfunded_prev_exists;
  END IF;

  IF v_unfunded_prev_exists THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Earlier milestone must be funded first'
      USING ERRCODE = '22023';
  END IF;

  -- Contract fundability checks (NO subscription gating)
  IF v_track = 'host_to_company' THEN
    IF v_evt.id IS NULL
      OR v_evt.deleted_at IS NOT NULL
      OR v_evt.status NOT IN ('awarded', 'in_progress')
      OR v_evt.winning_bid_id IS DISTINCT FROM v_ms.bid_id
      OR v_bid.id IS NULL
      OR v_bid.status <> 'accepted'
    THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Event contract is not fundable'
        USING ERRCODE = '22023';
    END IF;
    v_purpose := 'host_escrow';
    v_desc := 'PlanKori Escrow: ' || left(v_ms.title, 80);
  ELSE
    IF v_bkg.id IS NULL
      OR v_bkg.status NOT IN ('pending_advance', 'confirmed', 'in_delivery')
      OR v_vnd.id IS NULL
      OR v_vnd.deleted_at IS NOT NULL
    THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Booking is not fundable'
        USING ERRCODE = '22023';
    END IF;

    -- For booking advance (sequence 1), run the same DATE_UNAVAILABLE pre-check as accept_quotation
    IF v_ms.sequence_order = 1 THEN
      v_end_date := COALESCE(v_bkg.service_end_date, v_bkg.service_date);

      IF EXISTS (
        SELECT 1
        FROM public.vendor_availability va
        WHERE va.vendor_id = v_bkg.vendor_id
          AND va.available_date BETWEEN v_bkg.service_date AND v_end_date
          AND va.status IN ('booked', 'blocked')
          AND va.booking_id IS DISTINCT FROM v_bkg.id
      ) THEN
        RAISE EXCEPTION 'DATE_UNAVAILABLE: Vendor calendar is booked or blocked for this booking date'
          USING ERRCODE = 'P0001';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM public.bookings b2
        WHERE b2.vendor_id = v_bkg.vendor_id
          AND b2.id <> v_bkg.id
          AND b2.status IN ('confirmed', 'in_delivery', 'delivered')
          AND b2.service_date <= v_end_date
          AND COALESCE(b2.service_end_date, b2.service_date) >= v_bkg.service_date
      ) THEN
        RAISE EXCEPTION 'DATE_UNAVAILABLE: Vendor already has a confirmed booking covering this date'
          USING ERRCODE = 'P0001';
      END IF;
    END IF;

    v_purpose := 'vendor_escrow';
    v_desc := 'PlanKori Vendor Escrow: ' || left(v_ms.title, 80);
  END IF;

  -- Cancel stale live escrow sessions older than 30 minutes for this milestone
  UPDATE public.payments
  SET
    status = 'cancelled',
    failure_reason = 'session_expired'
  WHERE milestone_id = p_milestone_id
    AND purpose IN ('host_escrow', 'vendor_escrow')
    AND status IN ('initiated', 'processing')
    AND created_at < now() - interval '30 minutes';

  v_metadata := jsonb_build_object(
    'track', v_track::text,
    'milestone_type', v_ms.milestone_type::text,
    'sequence_order', v_ms.sequence_order,
    'milestone_title', v_ms.title,
    'event_id', v_ms.event_id,
    'booking_id', v_ms.booking_id
  );

  LOOP
    v_attempts := v_attempts + 1;
    v_ref := public.generate_payment_reference();
    BEGIN
      INSERT INTO public.payments (
        payment_reference,
        payer_id,
        payee_id,
        purpose,
        gateway,
        milestone_id,
        amount,
        currency,
        status,
        metadata
      )
      VALUES (
        v_ref,
        v_uid,
        v_ms.payee_id,
        v_purpose,
        p_gateway,
        p_milestone_id,
        v_ms.gross_amount,
        'BDT',
        'initiated',
        v_metadata
      )
      RETURNING id INTO v_payment_id;
      EXIT;
    EXCEPTION
      WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
        IF v_constraint = 'idx_payments_milestone_live_unique' THEN
          RAISE EXCEPTION 'PAYMENT_ALREADY_IN_PROGRESS: A live payment session is already active for this milestone'
            USING ERRCODE = 'P0001';
        END IF;
        IF v_attempts >= 5 THEN
          RAISE;
        END IF;
    END;
  END LOOP;

  RETURN jsonb_build_object(
    'payment_id', v_payment_id,
    'payment_reference', v_ref,
    'amount', v_ms.gross_amount,
    'currency', 'BDT',
    'purpose', v_purpose::text,
    'gateway', p_gateway::text,
    'milestone_id', p_milestone_id,
    'payer_name', v_profile.full_name,
    'payer_email', v_profile.email,
    'payer_phone', v_profile.phone,
    'payer_division', v_profile.division,
    'payer_district', v_profile.district,
    'description', v_desc
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_payment_session(uuid, public.payment_gateway) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_payment_session(uuid, public.payment_gateway) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_subscription_payment_session(
  p_plan_code text,
  p_billing_cycle public.billing_cycle,
  p_gateway public.payment_gateway
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_plan public.subscription_plans%ROWTYPE;
  v_sub_id uuid;
  v_amount numeric(12, 2);
  v_ref text;
  v_payment_id uuid;
  v_attempts int := 0;
  v_constraint text;
  v_metadata jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_profile
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN: Active account required' USING ERRCODE = '42501';
  END IF;

  IF v_profile.role NOT IN ('host', 'company', 'vendor') THEN
    RAISE EXCEPTION 'FORBIDDEN: Only host, company, or vendor accounts can purchase subscriptions'
      USING ERRCODE = '42501';
  END IF;

  IF p_plan_code IS NULL OR btrim(p_plan_code) = '' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: plan_code is required' USING ERRCODE = '22023';
  END IF;

  IF p_billing_cycle IS NULL OR p_billing_cycle NOT IN ('monthly', 'annual') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid billing cycle' USING ERRCODE = '22023';
  END IF;

  IF p_gateway IS NULL OR p_gateway NOT IN ('sslcommerz', 'bkash') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Gateway must be sslcommerz or bkash' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_plan
  FROM public.subscription_plans
  WHERE code = btrim(p_plan_code)
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Subscription plan not found or inactive' USING ERRCODE = 'P0002';
  END IF;

  IF v_plan.target_role <> v_profile.role THEN
    RAISE EXCEPTION 'FORBIDDEN: Plan does not match your account role' USING ERRCODE = '42501';
  END IF;

  IF v_plan.tier = 'free' OR v_plan.price_monthly_bdt <= 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Only paid plans can be checked out' USING ERRCODE = '22023';
  END IF;

  IF p_billing_cycle = 'annual' THEN
    v_amount := v_plan.price_annual_bdt;
  ELSE
    v_amount := v_plan.price_monthly_bdt;
  END IF;

  IF v_amount IS NULL OR v_amount <= 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid plan price' USING ERRCODE = '22023';
  END IF;

  SELECT s.id
  INTO v_sub_id
  FROM public.subscriptions s
  WHERE s.subscriber_id = v_uid
  ORDER BY
    CASE WHEN s.status IN ('active', 'trialing', 'past_due') THEN 0 ELSE 1 END,
    s.created_at DESC
  LIMIT 1;

  -- Cancel stale live subscription sessions older than 30 minutes
  UPDATE public.payments
  SET
    status = 'cancelled',
    failure_reason = 'session_expired'
  WHERE payer_id = v_uid
    AND purpose = 'subscription'
    AND status IN ('initiated', 'processing')
    AND created_at < now() - interval '30 minutes';

  v_metadata := jsonb_build_object(
    'plan_code', v_plan.code,
    'plan_name_en', v_plan.name_en,
    'plan_name_bn', v_plan.name_bn,
    'billing_cycle', p_billing_cycle::text
  );

  LOOP
    v_attempts := v_attempts + 1;
    v_ref := public.generate_payment_reference();
    BEGIN
      INSERT INTO public.payments (
        payment_reference,
        payer_id,
        payee_id,
        purpose,
        gateway,
        subscription_id,
        milestone_id,
        amount,
        currency,
        status,
        metadata
      )
      VALUES (
        v_ref,
        v_uid,
        NULL,
        'subscription',
        p_gateway,
        v_sub_id,
        NULL,
        v_amount,
        'BDT',
        'initiated',
        v_metadata
      )
      RETURNING id INTO v_payment_id;
      EXIT;
    EXCEPTION
      WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
        IF v_constraint = 'idx_payments_subscription_live_unique' THEN
          RAISE EXCEPTION 'PAYMENT_ALREADY_IN_PROGRESS: A live subscription payment session is already active'
            USING ERRCODE = 'P0001';
        END IF;
        IF v_attempts >= 5 THEN
          RAISE;
        END IF;
    END;
  END LOOP;

  RETURN jsonb_build_object(
    'payment_id', v_payment_id,
    'payment_reference', v_ref,
    'amount', v_amount,
    'currency', 'BDT',
    'purpose', 'subscription',
    'gateway', p_gateway::text,
    'subscription_id', v_sub_id,
    'plan_code', v_plan.code,
    'billing_cycle', p_billing_cycle::text,
    'payer_name', v_profile.full_name,
    'payer_email', v_profile.email,
    'payer_phone', v_profile.phone,
    'payer_division', v_profile.division,
    'payer_district', v_profile.district,
    'description', 'PlanKori Subscription: ' || v_plan.name_en || ' (' || p_billing_cycle::text || ')'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_subscription_payment_session(text, public.billing_cycle, public.payment_gateway) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_subscription_payment_session(text, public.billing_cycle, public.payment_gateway) TO authenticated;

CREATE OR REPLACE FUNCTION public.record_payment_session(
  p_payment_id uuid,
  p_session_key text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_payment public.payments%ROWTYPE;
  v_key text := NULLIF(btrim(COALESCE(p_session_key, '')), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  IF p_payment_id IS NULL OR v_key IS NULL OR char_length(v_key) > 255 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Valid payment_id and session_key are required'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_payment
  FROM public.payments
  WHERE id = p_payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Payment not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_payment.payer_id <> v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Cannot record session for another payer' USING ERRCODE = '42501';
  END IF;

  IF v_payment.status <> 'initiated' OR v_payment.gateway_session_key IS NOT NULL THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Payment session key already recorded or payment no longer initiated'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.payments
  SET
    gateway_session_key = v_key,
    status = 'processing'
  WHERE id = p_payment_id;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.record_payment_session(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_payment_session(uuid, text) TO authenticated;

-- 8. SERVICE-ROLE-ONLY PAYMENT PROCESSING RPCs (D3)

CREATE OR REPLACE FUNCTION public.get_payment_for_gateway(
  p_payment_reference text DEFAULT NULL,
  p_session_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_ref text := NULLIF(btrim(COALESCE(p_payment_reference, '')), '');
  v_key text := NULLIF(btrim(COALESCE(p_session_key, '')), '');
  v_payment public.payments%ROWTYPE;
BEGIN
  IF v_ref IS NOT NULL THEN
    SELECT *
    INTO v_payment
    FROM public.payments
    WHERE payment_reference = v_ref
    LIMIT 1;
  ELSIF v_key IS NOT NULL THEN
    SELECT *
    INTO v_payment
    FROM public.payments
    WHERE gateway_session_key = v_key
    ORDER BY created_at DESC
    LIMIT 1;
  ELSE
    RETURN NULL;
  END IF;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'id', v_payment.id,
    'payment_reference', v_payment.payment_reference,
    'gateway', v_payment.gateway::text,
    'amount', v_payment.amount,
    'currency', v_payment.currency,
    'status', v_payment.status::text,
    'purpose', v_payment.purpose::text,
    'payer_id', v_payment.payer_id,
    'payee_id', v_payment.payee_id,
    'milestone_id', v_payment.milestone_id,
    'subscription_id', v_payment.subscription_id,
    'gateway_session_key', v_payment.gateway_session_key,
    'gateway_trx_id', v_payment.gateway_trx_id,
    'metadata', v_payment.metadata
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_payment_for_gateway(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_payment_for_gateway(text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.fail_payment(
  p_payment_reference text,
  p_gateway public.payment_gateway,
  p_status public.payment_status,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ref text := NULLIF(btrim(COALESCE(p_payment_reference, '')), '');
  v_payment public.payments%ROWTYPE;
  v_reason text := NULLIF(left(btrim(COALESCE(p_reason, '')), 120), '');
BEGIN
  IF v_ref IS NULL OR p_gateway IS NULL OR p_status NOT IN ('failed', 'cancelled') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: payment_reference, gateway, and failed/cancelled status are required'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_payment
  FROM public.payments
  WHERE payment_reference = v_ref
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'outcome', 'NOT_FOUND',
      'applied', false,
      'payment_reference', v_ref
    );
  END IF;

  IF v_payment.gateway <> p_gateway THEN
    RETURN jsonb_build_object(
      'outcome', 'GATEWAY_MISMATCH',
      'applied', false,
      'payment_id', v_payment.id,
      'payment_reference', v_payment.payment_reference,
      'status', v_payment.status::text
    );
  END IF;

  IF v_payment.status = 'succeeded' THEN
    RETURN jsonb_build_object(
      'outcome', 'ALREADY_SUCCEEDED',
      'applied', false,
      'payment_id', v_payment.id,
      'payment_reference', v_payment.payment_reference,
      'status', 'succeeded'
    );
  END IF;

  IF v_payment.status IN ('failed', 'cancelled', 'refunded') THEN
    RETURN jsonb_build_object(
      'outcome', 'ALREADY_TERMINAL',
      'applied', false,
      'payment_id', v_payment.id,
      'payment_reference', v_payment.payment_reference,
      'status', v_payment.status::text
    );
  END IF;

  UPDATE public.payments
  SET
    status = p_status,
    failure_reason = COALESCE(v_reason, CASE WHEN p_status = 'cancelled' THEN 'user_cancelled' ELSE 'gateway_failed' END)
  WHERE id = v_payment.id;

  RETURN jsonb_build_object(
    'outcome', 'UPDATED',
    'applied', true,
    'payment_id', v_payment.id,
    'payment_reference', v_payment.payment_reference,
    'status', p_status::text
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fail_payment(text, public.payment_gateway, public.payment_status, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fail_payment(text, public.payment_gateway, public.payment_status, text) TO service_role;

CREATE OR REPLACE FUNCTION public.complete_payment(
  p_payment_reference text,
  p_gateway public.payment_gateway,
  p_verified jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ref text := NULLIF(btrim(COALESCE(p_payment_reference, '')), '');
  v_payment public.payments%ROWTYPE;
  v_trx_id text;
  v_val_id text;
  v_currency text;
  v_amount_text text;
  v_amount_num numeric(12, 2);
  v_raw_payload jsonb;
  v_mismatch_reason text := NULL;

  -- Escrow & contract vars
  v_ms public.escrow_milestones%ROWTYPE;
  v_evt public.events%ROWTYPE;
  v_bid public.bids%ROWTYPE;
  v_bkg public.bookings%ROWTYPE;
  v_vnd public.vendors%ROWTYPE;
  v_ms_track public.escrow_track;
  v_ms_evt_id uuid;
  v_ms_bid_id uuid;
  v_ms_bkg_id uuid;
  v_late_conflict boolean := false;
  v_conflict_reason text := NULL;
  v_refund_payment_id uuid;
  v_refund_ref text;
  v_attempts int := 0;
  v_constraint text;

  -- Subscription vars
  v_plan_code text;
  v_billing_cycle public.billing_cycle;
  v_sub_id uuid;
BEGIN
  IF v_ref IS NULL OR p_gateway IS NULL OR p_verified IS NULL OR jsonb_typeof(p_verified) <> 'object' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: payment_reference, gateway, and p_verified object are required'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_payment
  FROM public.payments
  WHERE payment_reference = v_ref
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'outcome', 'NOT_FOUND',
      'applied', false,
      'payment_reference', v_ref
    );
  END IF;

  v_trx_id := NULLIF(btrim(COALESCE(p_verified ->> 'gateway_trx_id', '')), '');
  v_val_id := NULLIF(btrim(COALESCE(p_verified ->> 'gateway_val_id', '')), '');
  v_currency := upper(btrim(COALESCE(p_verified ->> 'currency', '')));
  v_amount_text := btrim(COALESCE(p_verified ->> 'amount', ''));
  v_raw_payload := COALESCE(p_verified -> 'raw_payload', p_verified);

  -- Idempotent return if this payment already succeeded
  IF v_payment.status = 'succeeded' THEN
    RETURN jsonb_build_object(
      'outcome', 'ALREADY_PROCESSED',
      'applied', false,
      'payment_id', v_payment.id,
      'payment_reference', v_payment.payment_reference,
      'status', 'succeeded',
      'purpose', v_payment.purpose::text
    );
  END IF;

  -- Reject replay of an existing gateway_trx_id (or SSLCommerz val_id) used by another payment
  IF v_trx_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.payments p2
    WHERE p2.id <> v_payment.id
      AND p2.gateway = p_gateway
      AND p2.gateway_trx_id = v_trx_id
  ) THEN
    RETURN jsonb_build_object(
      'outcome', 'DUPLICATE_TRX_REFUSED',
      'applied', false,
      'payment_id', v_payment.id,
      'payment_reference', v_payment.payment_reference,
      'status', v_payment.status::text
    );
  END IF;

  IF p_gateway = 'sslcommerz' AND v_val_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.payments p2
    WHERE p2.id <> v_payment.id
      AND p2.gateway = 'sslcommerz'
      AND p2.gateway_val_id = v_val_id
      AND p2.status = 'succeeded'
  ) THEN
    RETURN jsonb_build_object(
      'outcome', 'DUPLICATE_TRX_REFUSED',
      'applied', false,
      'payment_id', v_payment.id,
      'payment_reference', v_payment.payment_reference,
      'status', v_payment.status::text
    );
  END IF;

  IF v_payment.status NOT IN ('initiated', 'processing') THEN
    RETURN jsonb_build_object(
      'outcome', 'INVALID_STATUS',
      'applied', false,
      'payment_id', v_payment.id,
      'payment_reference', v_payment.payment_reference,
      'status', v_payment.status::text
    );
  END IF;

  -- Validate gateway, currency, trx_id, and exact 2-decimal amount
  IF v_payment.gateway <> p_gateway THEN
    v_mismatch_reason := 'gateway_mismatch';
  ELSIF v_currency <> 'BDT' THEN
    v_mismatch_reason := 'currency_mismatch';
  ELSIF v_trx_id IS NULL THEN
    v_mismatch_reason := 'missing_gateway_trx_id';
  ELSE
    BEGIN
      v_amount_num := v_amount_text::numeric(12, 2);
      IF v_amount_text !~ '^\d+(\.\d{1,2})?$' OR v_amount_num <> v_payment.amount THEN
        v_mismatch_reason := 'amount_mismatch';
      END IF;
    EXCEPTION
      WHEN OTHERS THEN
        v_mismatch_reason := 'invalid_amount_format';
    END;
  END IF;

  IF v_mismatch_reason IS NOT NULL THEN
    UPDATE public.payments
    SET
      status = 'failed',
      failure_reason = v_mismatch_reason
    WHERE id = v_payment.id;

    RETURN jsonb_build_object(
      'outcome', 'MISMATCH',
      'applied', false,
      'reason', v_mismatch_reason,
      'payment_id', v_payment.id,
      'payment_reference', v_payment.payment_reference,
      'status', 'failed'
    );
  END IF;

  -- Mark payment succeeded atomically with whitelisted payload
  UPDATE public.payments
  SET
    status = 'succeeded',
    gateway_trx_id = v_trx_id,
    gateway_val_id = v_val_id,
    gateway_raw_payload = public.whitelist_gateway_payload(p_gateway, v_raw_payload),
    paid_at = now(),
    failure_reason = NULL
  WHERE id = v_payment.id;

  -- Apply domain side effects
  IF v_payment.purpose IN ('host_escrow', 'vendor_escrow') THEN
    SELECT track, event_id, bid_id, booking_id
    INTO v_ms_track, v_ms_evt_id, v_ms_bid_id, v_ms_bkg_id
    FROM public.escrow_milestones
    WHERE id = v_payment.milestone_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Linked milestone not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_ms_track = 'host_to_company' THEN
      SELECT * INTO v_evt FROM public.events WHERE id = v_ms_evt_id FOR UPDATE;
      SELECT * INTO v_bid FROM public.bids WHERE id = v_ms_bid_id FOR UPDATE;
      SELECT * INTO v_ms FROM public.escrow_milestones WHERE id = v_payment.milestone_id FOR UPDATE;

      IF v_ms.status = 'pending'
        AND v_evt.id IS NOT NULL
        AND v_evt.deleted_at IS NULL
        AND v_evt.status IN ('awarded', 'in_progress')
        AND v_evt.winning_bid_id = v_ms.bid_id
        AND v_bid.id IS NOT NULL
        AND v_bid.status = 'accepted'
      THEN
        UPDATE public.escrow_milestones
        SET
          status = 'funded',
          funded_at = now(),
          funded_payment_id = v_payment.id
        WHERE id = v_ms.id;

        IF v_ms.sequence_order = 1 AND v_evt.status = 'awarded' THEN
          UPDATE public.events
          SET status = 'in_progress'
          WHERE id = v_evt.id;
        END IF;

        RETURN jsonb_build_object(
          'outcome', 'SUCCEEDED',
          'applied', true,
          'payment_id', v_payment.id,
          'payment_reference', v_payment.payment_reference,
          'status', 'succeeded',
          'purpose', v_payment.purpose::text,
          'milestone_id', v_ms.id
        );
      ELSE
        v_late_conflict := true;
        v_conflict_reason := 'Automatic: contract no longer fundable';
      END IF;
    ELSE
      -- Track 2: lock bookings -> escrow_milestones -> vendors (matches cancel_booking & confirm_booking)
      SELECT * INTO v_bkg FROM public.bookings WHERE id = v_ms_bkg_id FOR UPDATE;
      SELECT * INTO v_ms FROM public.escrow_milestones WHERE id = v_payment.milestone_id FOR UPDATE;
      SELECT * INTO v_vnd FROM public.vendors WHERE id = v_bkg.vendor_id FOR UPDATE;

      IF v_ms.status = 'pending'
        AND v_bkg.id IS NOT NULL
        AND v_bkg.status IN ('pending_advance', 'confirmed', 'in_delivery')
        AND v_vnd.id IS NOT NULL
        AND v_vnd.deleted_at IS NULL
      THEN
        IF v_ms.sequence_order = 1 THEN
          BEGIN
            PERFORM public.confirm_booking(v_bkg.id);
          EXCEPTION
            WHEN OTHERS THEN
              IF SQLERRM LIKE 'DATE_UNAVAILABLE%' THEN
                v_late_conflict := true;
                v_conflict_reason := 'Automatic: date no longer available';
              ELSIF SQLERRM LIKE 'INVALID_STATE_TRANSITION%' THEN
                v_late_conflict := true;
                v_conflict_reason := 'Automatic: booking no longer fundable';
              ELSE
                RAISE;
              END IF;
          END;
        END IF;

        IF NOT v_late_conflict THEN
          UPDATE public.escrow_milestones
          SET
            status = 'funded',
            funded_at = now(),
            funded_payment_id = v_payment.id
          WHERE id = v_ms.id;

          RETURN jsonb_build_object(
            'outcome', 'SUCCEEDED',
            'applied', true,
            'payment_id', v_payment.id,
            'payment_reference', v_payment.payment_reference,
            'status', 'succeeded',
            'purpose', v_payment.purpose::text,
            'milestone_id', v_ms.id,
            'booking_id', v_bkg.id
          );
        END IF;
      ELSE
        v_late_conflict := true;
        IF v_bkg.status = 'cancelled' THEN
          v_conflict_reason := 'Automatic: booking was cancelled before payment completed';
        ELSE
          v_conflict_reason := 'Automatic: contract no longer fundable';
        END IF;
      END IF;
    END IF;

    -- LATE-CONFLICT RULE (D3): money was taken so payment stays 'succeeded',
    -- milestone is marked 'refunded' (if still pending/cancelled), pending booking is auto-cancelled,
    -- and a new 'refund' obligation row is inserted into payments (processed in S11b).
    IF v_ms.status IN ('pending', 'cancelled', 'refunded') THEN
      UPDATE public.escrow_milestones
      SET
        status = 'refunded',
        refunded_amount = v_payment.amount,
        funded_payment_id = COALESCE(funded_payment_id, v_payment.id)
      WHERE id = v_ms.id;
    END IF;

    IF v_ms_track = 'company_to_vendor' AND v_bkg.id IS NOT NULL AND v_bkg.status = 'pending_advance' THEN
      UPDATE public.bookings
      SET
        status = 'cancelled',
        cancelled_at = now(),
        cancellation_reason = v_conflict_reason
      WHERE id = v_bkg.id;

      UPDATE public.escrow_milestones
      SET status = 'cancelled'
      WHERE booking_id = v_bkg.id
        AND track = 'company_to_vendor'
        AND id <> v_ms.id
        AND status = 'pending';
    END IF;

    v_attempts := 0;
    LOOP
      v_attempts := v_attempts + 1;
      v_refund_ref := public.generate_payment_reference();
      BEGIN
        INSERT INTO public.payments (
          payment_reference,
          payer_id,
          payee_id,
          purpose,
          gateway,
          milestone_id,
          amount,
          currency,
          status,
          metadata
        )
        VALUES (
          v_refund_ref,
          v_payment.payer_id,
          NULL,
          'refund',
          v_payment.gateway,
          v_ms.id,
          v_payment.amount,
          'BDT',
          'initiated',
          jsonb_build_object(
            'original_payment_id', v_payment.id,
            'original_payment_reference', v_payment.payment_reference,
            'reason', COALESCE(v_conflict_reason, 'Automatic: late conflict'),
            'milestone_id', v_ms.id,
            'booking_id', v_ms_bkg_id,
            'event_id', v_ms_evt_id
          )
        )
        RETURNING id INTO v_refund_payment_id;
        EXIT;
      EXCEPTION
        WHEN unique_violation THEN
          GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
          IF v_attempts >= 5 THEN
            RAISE;
          END IF;
      END;
    END LOOP;

    RETURN jsonb_build_object(
      'outcome', 'LATE_CONFLICT_REFUND_RECORDED',
      'applied', true,
      'payment_id', v_payment.id,
      'payment_reference', v_payment.payment_reference,
      'refund_payment_id', v_refund_payment_id,
      'refund_payment_reference', v_refund_ref,
      'reason', v_conflict_reason,
      'status', 'succeeded',
      'purpose', v_payment.purpose::text,
      'milestone_id', v_ms.id
    );

  ELSIF v_payment.purpose = 'subscription' THEN
    v_plan_code := NULLIF(btrim(COALESCE(v_payment.metadata ->> 'plan_code', '')), '');
    v_billing_cycle := COALESCE(NULLIF(v_payment.metadata ->> 'billing_cycle', ''), 'monthly')::public.billing_cycle;

    v_sub_id := public.activate_subscription(
      v_payment.payer_id,
      v_plan_code,
      v_billing_cycle
    );

    UPDATE public.payments
    SET subscription_id = v_sub_id
    WHERE id = v_payment.id;

    RETURN jsonb_build_object(
      'outcome', 'SUCCEEDED',
      'applied', true,
      'payment_id', v_payment.id,
      'payment_reference', v_payment.payment_reference,
      'status', 'succeeded',
      'purpose', 'subscription',
      'subscription_id', v_sub_id,
      'plan_code', v_plan_code,
      'billing_cycle', v_billing_cycle::text
    );
  END IF;

  RETURN jsonb_build_object(
    'outcome', 'SUCCEEDED',
    'applied', true,
    'payment_id', v_payment.id,
    'payment_reference', v_payment.payment_reference,
    'status', 'succeeded',
    'purpose', v_payment.purpose::text
  );
END;
$$;

REVOKE ALL ON FUNCTION public.complete_payment(text, public.payment_gateway, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_payment(text, public.payment_gateway, jsonb) TO service_role;

-- 9. EXCEPTION-ISOLATED NOTIFICATION & SYSTEM MESSAGE TRIGGERS (D7)

CREATE OR REPLACE FUNCTION public.trg_fn_s11a_escrow_milestones_notify()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_convo_id uuid;
  v_company_id uuid;
  v_event_title text;
  v_booking_ref text;
  v_action_url text;
  v_amount_text text;
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'funded' THEN
    SELECT title INTO v_event_title
    FROM public.events
    WHERE id = NEW.event_id;

    IF NEW.track = 'host_to_company' THEN
      v_action_url := '/company/events/' || NEW.event_id::text;
      BEGIN
        SELECT b.company_id INTO v_company_id
        FROM public.bids b
        WHERE b.id = NEW.bid_id;

        IF v_company_id IS NOT NULL THEN
          v_convo_id := public.ensure_host_company_conversation(NEW.event_id, v_company_id);
        END IF;
      EXCEPTION
        WHEN OTHERS THEN
          v_convo_id := NULL;
      END;
    ELSE
      SELECT booking_reference INTO v_booking_ref
      FROM public.bookings
      WHERE id = NEW.booking_id;
      v_action_url := '/vendor/bookings/' || NEW.booking_id::text;
      BEGIN
        SELECT public.ensure_company_vendor_conversation(b.rfq_id, b.id)
        INTO v_convo_id
        FROM public.bookings b
        WHERE b.id = NEW.booking_id;
      EXCEPTION
        WHEN OTHERS THEN
          v_convo_id := NULL;
      END;
    END IF;

    v_amount_text := to_char(NEW.gross_amount, 'FM999999990.00');

    -- Notify payee
    BEGIN
      PERFORM public.create_notification(
        NEW.payee_id,
        'milestone_funded'::public.notification_type,
        'Escrow milestone funded',
        NEW.title || ' (BDT ' || v_amount_text || ') is now funded in escrow.',
        v_action_url,
        'escrow_milestone',
        NEW.id,
        jsonb_build_object(
          'milestoneTitle', NEW.title,
          'amount', v_amount_text,
          'eventTitle', COALESCE(v_event_title, ''),
          'bookingReference', COALESCE(v_booking_ref, '')
        )
      );
    EXCEPTION
      WHEN OTHERS THEN
        NULL;
    END;

    -- Append system messages to conversation
    IF v_convo_id IS NOT NULL THEN
      BEGIN
        PERFORM public.append_system_message(
          v_convo_id,
          'milestone_funded',
          jsonb_build_object(
            'milestoneTitle', NEW.title,
            'amount', v_amount_text,
            'bookingReference', COALESCE(v_booking_ref, '')
          ),
          NEW.title || ' funded (BDT ' || v_amount_text || ').'
        );
      EXCEPTION
        WHEN OTHERS THEN
          NULL;
      END;

      IF NEW.sequence_order = 1 THEN
        BEGIN
          PERFORM public.append_system_message(
            v_convo_id,
            'contacts_unlocked',
            '{}'::jsonb,
            'Advance milestone funded. Contact sharing is now unlocked.'
          );
        EXCEPTION
          WHEN OTHERS THEN
            NULL;
        END;
      END IF;
    END IF;

  ELSIF NEW.status = 'refunded' AND NEW.refunded_amount > 0 THEN
    SELECT title INTO v_event_title
    FROM public.events
    WHERE id = NEW.event_id;

    IF NEW.track = 'host_to_company' THEN
      v_action_url := '/host/events/' || NEW.event_id::text;
    ELSE
      SELECT booking_reference INTO v_booking_ref
      FROM public.bookings
      WHERE id = NEW.booking_id;
      v_action_url := '/company/bookings/' || NEW.booking_id::text;
    END IF;

    v_amount_text := to_char(NEW.refunded_amount, 'FM999999990.00');

    BEGIN
      PERFORM public.create_notification(
        NEW.payer_id,
        'payment_refund_pending'::text::public.notification_type,
        'Refund recorded for conflicting payment',
        'Your payment of BDT ' || v_amount_text || ' could not be applied because the contract or date changed. A refund is recorded.',
        v_action_url,
        'escrow_milestone',
        NEW.id,
        jsonb_build_object(
          'milestoneTitle', NEW.title,
          'amount', v_amount_text,
          'eventTitle', COALESCE(v_event_title, ''),
          'bookingReference', COALESCE(v_booking_ref, '')
        )
      );
    EXCEPTION
      WHEN OTHERS THEN
        NULL;
    END;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_fn_s11a_escrow_milestones_notify() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_s11a_escrow_milestones_notify ON public.escrow_milestones;
CREATE TRIGGER trg_s11a_escrow_milestones_notify
  AFTER UPDATE ON public.escrow_milestones
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_s11a_escrow_milestones_notify();

CREATE OR REPLACE FUNCTION public.trg_fn_s11a_payments_refund_notify()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ms public.escrow_milestones%ROWTYPE;
  v_event_title text;
  v_booking_ref text;
  v_action_url text := '/notifications';
  v_amount_text text := to_char(NEW.amount, 'FM999999990.00');
BEGIN
  IF NEW.purpose <> 'refund' OR NEW.status <> 'initiated' THEN
    RETURN NEW;
  END IF;

  IF NEW.milestone_id IS NOT NULL THEN
    SELECT * INTO v_ms FROM public.escrow_milestones WHERE id = NEW.milestone_id;
    IF FOUND THEN
      SELECT title INTO v_event_title FROM public.events WHERE id = v_ms.event_id;
      IF v_ms.track = 'host_to_company' THEN
        v_action_url := '/host/events/' || v_ms.event_id::text;
      ELSE
        SELECT booking_reference INTO v_booking_ref FROM public.bookings WHERE id = v_ms.booking_id;
        v_action_url := '/company/bookings/' || v_ms.booking_id::text;
      END IF;
    END IF;
  END IF;

  BEGIN
    PERFORM public.create_notification(
      NEW.payer_id,
      'payment_refund_pending'::text::public.notification_type,
      'Refund recorded for conflicting payment',
      'Your payment of BDT ' || v_amount_text || ' could not be applied because the contract or date changed. A refund is recorded.',
      v_action_url,
      'escrow_milestone',
      COALESCE(NEW.milestone_id, NEW.id),
      jsonb_build_object(
        'milestoneTitle', COALESCE(v_ms.title, ''),
        'amount', v_amount_text,
        'eventTitle', COALESCE(v_event_title, ''),
        'bookingReference', COALESCE(v_booking_ref, '')
      )
    );
  EXCEPTION
    WHEN OTHERS THEN
      NULL;
  END;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_fn_s11a_payments_refund_notify() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_s11a_payments_refund_notify ON public.payments;
CREATE TRIGGER trg_s11a_payments_refund_notify
  AFTER INSERT ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_s11a_payments_refund_notify();

CREATE OR REPLACE FUNCTION public.trg_fn_s11a_bookings_confirmed_notify()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_vendor_owner_id uuid;
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'confirmed' THEN
    SELECT owner_id INTO v_vendor_owner_id
    FROM public.vendors
    WHERE id = NEW.vendor_id;

    IF v_vendor_owner_id IS NOT NULL THEN
      BEGIN
        PERFORM public.create_notification(
          v_vendor_owner_id,
          'booking_confirmed'::public.notification_type,
          'Booking confirmed and dates locked',
          'Advance milestone funded for booking ' || NEW.booking_reference || '. Your calendar dates are now locked.',
          '/vendor/bookings/' || NEW.id::text,
          'booking',
          NEW.id,
          jsonb_build_object('bookingReference', NEW.booking_reference)
        );
      EXCEPTION
        WHEN OTHERS THEN
          NULL;
      END;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_fn_s11a_bookings_confirmed_notify() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_s11a_bookings_confirmed_notify ON public.bookings;
CREATE TRIGGER trg_s11a_bookings_confirmed_notify
  AFTER UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_s11a_bookings_confirmed_notify();
