-- ============================================================================
-- PlanKori — Slice S11b Migration: Milestone Release Requests, Payer Approval,
--            72-Hour Auto-Approval, Settlement, Final-Milestone Completion,
--            Ledgers & Safe Receipts
-- File: supabase/migrations/0012_s11b_release_completion_ledger.sql
-- Prerequisite: 0001..0011 migrations applied
-- Target: Hosted Supabase PostgreSQL 15+ (Apply via Supabase SQL Editor)
-- Decisions Applied (D2..D7):
--   D2:  Release/approval/payout columns on escrow_milestones, payout_payment_id,
--        partial unique payout index on payments(milestone_id), metadata.direction
--        ('in'/'out'), payout convention (payer_id = beneficiary, payee_id = NULL),
--        platform_settings.value_text + payout_mode ('sandbox_auto'/'admin_manual'),
--        and get_payout_mode().
--   D3:  request_milestone_release(p_milestone_id, p_note) with track/type/status
--        guards, 500-char redacted note, and Asia/Dhaka date-gated 72h
--        auto_approve_after.
--   D4:  approve_milestone_release, internal settle_milestone_release, admin-only
--        admin_log_payout (with audit_logs), and UNSCHEDULED service_role-only
--        process_auto_approvals() (cron scheduling deferred to S14 after S12).
--   D5:  Final-milestone approval drives atomic booking/event completion
--        (complete_booking_internal, complete_event_internal with open-booking
--        guard); S8 confirm_booking_completed & confirm_event_completed revoked
--        from clients. Track 2 funding also supports 'delivered' bookings.
--   D6:  SECURITY DEFINER get_receipt(p_payment_id) with masked trx id, S9 party
--        labels, zero PII/raw payload; security_barrier ledger helper views
--        my_payment_ledger and my_escrow_milestones_ledger.
--   D7:  Exception-isolated AFTER UPDATE trigger on escrow_milestones for
--        release/approval/payout notifications and localized chat system msgs.
-- ============================================================================

-- 1. TOP-LEVEL ENUM VALUE ADDITION (D7)
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'milestone_release_approved';

-- 2. SCHEMA ADDITIONS ON escrow_milestones, payments, platform_settings (D2)
ALTER TABLE public.escrow_milestones
  ADD COLUMN IF NOT EXISTS release_requested_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.escrow_milestones
  ADD COLUMN IF NOT EXISTS auto_approve_after timestamptz;

ALTER TABLE public.escrow_milestones
  ADD COLUMN IF NOT EXISTS approved_at timestamptz;

ALTER TABLE public.escrow_milestones
  ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.escrow_milestones
  ADD COLUMN IF NOT EXISTS auto_approved boolean NOT NULL DEFAULT false;

ALTER TABLE public.escrow_milestones
  ADD COLUMN IF NOT EXISTS payout_payment_id uuid REFERENCES public.payments(id) ON DELETE RESTRICT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_escrow_milestones_release_note_len'
  ) THEN
    ALTER TABLE public.escrow_milestones
      ADD CONSTRAINT chk_escrow_milestones_release_note_len
      CHECK (release_note IS NULL OR char_length(release_note) <= 500);
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_escrow_milestones_auto_approve
  ON public.escrow_milestones (auto_approve_after)
  WHERE status = 'release_requested' AND auto_approve_after IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_escrow_milestones_payout_payment
  ON public.escrow_milestones (payout_payment_id)
  WHERE payout_payment_id IS NOT NULL;

-- Partial unique index preventing duplicate payout rows per milestone (D2)
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_milestone_payout_unique
  ON public.payments (milestone_id)
  WHERE purpose = 'payout';

-- Backfill documented metadata.direction ('in' vs 'out') on existing payments rows
UPDATE public.payments
SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
  'direction',
  CASE
    WHEN purpose IN ('refund', 'payout') THEN 'out'
    ELSE 'in'
  END
)
WHERE NOT (COALESCE(metadata, '{}'::jsonb) ? 'direction');

-- Extend platform_settings for text settings & seed payout_mode = 'sandbox_auto'
ALTER TABLE public.platform_settings
  ALTER COLUMN value_numeric DROP NOT NULL;

ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS value_text text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_platform_settings_value_present'
  ) THEN
    ALTER TABLE public.platform_settings
      ADD CONSTRAINT chk_platform_settings_value_present
      CHECK (value_numeric IS NOT NULL OR value_text IS NOT NULL);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_platform_settings_payout_mode'
  ) THEN
    ALTER TABLE public.platform_settings
      ADD CONSTRAINT chk_platform_settings_payout_mode
      CHECK (key <> 'payout_mode' OR value_text IN ('sandbox_auto', 'admin_manual'));
  END IF;
END;
$$;

INSERT INTO public.platform_settings (key, value_numeric, value_text)
VALUES ('payout_mode', NULL, 'sandbox_auto')
ON CONFLICT (key) DO UPDATE SET
  value_numeric = NULL,
  value_text = COALESCE(public.platform_settings.value_text, 'sandbox_auto'),
  updated_at = now();

-- Re-assert strict SELECT-only client privileges on escrow_milestones and column-scoped SELECT on payments
REVOKE ALL ON TABLE public.escrow_milestones FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.escrow_milestones TO authenticated;
GRANT ALL ON TABLE public.escrow_milestones TO service_role;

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

-- 3. PUBLIC PAYOUT MODE HELPER (D2)
CREATE OR REPLACE FUNCTION public.get_payout_mode()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT ps.value_text
      FROM public.platform_settings ps
      WHERE ps.key = 'payout_mode'
      LIMIT 1
    ),
    'sandbox_auto'
  );
$$;

REVOKE ALL ON FUNCTION public.get_payout_mode() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_payout_mode() TO authenticated, service_role;

-- 4. UPDATE S11a PAYMENT SESSION & COMPLETION RPCs FOR metadata.direction & DELIVERED TRACK 2 FUNDING (D2, D5)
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

  IF v_track = 'host_to_company' THEN
    SELECT * INTO v_evt FROM public.events WHERE id = v_evt_id FOR UPDATE;
    SELECT * INTO v_bid FROM public.bids WHERE id = v_bid_id FOR UPDATE;
    SELECT * INTO v_ms FROM public.escrow_milestones WHERE id = p_milestone_id FOR UPDATE;
  ELSE
    SELECT * INTO v_bkg FROM public.bookings WHERE id = v_bkg_id FOR UPDATE;
    SELECT * INTO v_ms FROM public.escrow_milestones WHERE id = p_milestone_id FOR UPDATE;
    SELECT * INTO v_vnd FROM public.vendors WHERE id = v_bkg.vendor_id FOR UPDATE;
  END IF;

  IF v_ms.payer_id <> v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the milestone payer can initiate payment' USING ERRCODE = '42501';
  END IF;

  IF v_ms.status <> 'pending' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Milestone is not pending' USING ERRCODE = '22023';
  END IF;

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
    -- D5 fix: delivered bookings can still have unpaid final milestone funded
    IF v_bkg.id IS NULL
      OR v_bkg.status NOT IN ('pending_advance', 'confirmed', 'in_delivery', 'delivered')
      OR (v_ms.sequence_order = 1 AND v_bkg.status <> 'pending_advance')
      OR v_vnd.id IS NULL
      OR v_vnd.deleted_at IS NOT NULL
    THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Booking is not fundable'
        USING ERRCODE = '22023';
    END IF;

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

  UPDATE public.payments
  SET
    status = 'cancelled',
    failure_reason = 'session_expired'
  WHERE milestone_id = p_milestone_id
    AND purpose IN ('host_escrow', 'vendor_escrow')
    AND status IN ('initiated', 'processing')
    AND created_at < now() - interval '30 minutes';

  v_metadata := jsonb_build_object(
    'direction', 'in',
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

  UPDATE public.payments
  SET
    status = 'cancelled',
    failure_reason = 'session_expired'
  WHERE payer_id = v_uid
    AND purpose = 'subscription'
    AND status IN ('initiated', 'processing')
    AND created_at < now() - interval '30 minutes';

  v_metadata := jsonb_build_object(
    'direction', 'in',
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

  UPDATE public.payments
  SET
    status = 'succeeded',
    gateway_trx_id = v_trx_id,
    gateway_val_id = v_val_id,
    gateway_raw_payload = public.whitelist_gateway_payload(p_gateway, v_raw_payload),
    paid_at = now(),
    failure_reason = NULL
  WHERE id = v_payment.id;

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
      SELECT * INTO v_bkg FROM public.bookings WHERE id = v_ms_bkg_id FOR UPDATE;
      SELECT * INTO v_ms FROM public.escrow_milestones WHERE id = v_payment.milestone_id FOR UPDATE;
      SELECT * INTO v_vnd FROM public.vendors WHERE id = v_bkg.vendor_id FOR UPDATE;

      IF v_ms.status = 'pending'
        AND v_bkg.id IS NOT NULL
        AND v_bkg.status IN ('pending_advance', 'confirmed', 'in_delivery', 'delivered')
        AND (v_ms.sequence_order > 1 OR v_bkg.status = 'pending_advance')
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
            'direction', 'out',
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

-- 5. REVOKE SUPERSEDED S8 COMPLETION RPCs & CREATE INTERNAL COMPLETION HELPERS (D5)
REVOKE ALL ON FUNCTION public.confirm_booking_completed(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.confirm_event_completed(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.complete_booking_internal(p_booking_id uuid)
RETURNS public.booking_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_booking public.bookings%ROWTYPE;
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

  IF v_booking.status = 'completed' THEN
    RETURN 'completed'::public.booking_status;
  END IF;

  IF v_booking.status <> 'delivered' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Booking must be delivered before completion'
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
    completed_at = COALESCE(completed_at, now())
  WHERE id = v_booking.id;

  -- Guard trigger protect_vendor_sensitive_columns allows SECURITY DEFINER owner writes
  UPDATE public.vendors
  SET completed_bookings_count = completed_bookings_count + 1
  WHERE id = v_booking.vendor_id;

  RETURN 'completed'::public.booking_status;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_booking_internal(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_booking_internal(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.complete_event_internal(p_event_id uuid)
RETURNS public.event_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event public.events%ROWTYPE;
  v_today_dhaka date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
BEGIN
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

  IF v_event.status = 'completed' THEN
    RETURN 'completed'::public.event_status;
  END IF;

  IF v_event.status <> 'in_progress' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Event must be in_progress to complete'
      USING ERRCODE = '22023';
  END IF;

  IF v_event.ready_for_completion_at IS NULL THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Awarded company must mark the event ready before completion'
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
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: the event still has open vendor bookings'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.escrow_milestones m
    WHERE m.event_id = v_event.id
      AND m.track = 'host_to_company'
      AND m.status = 'disputed'
  ) THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Cannot complete an event with a disputed escrow milestone'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.events
  SET
    status = 'completed'::public.event_status,
    completed_at = COALESCE(completed_at, now())
  WHERE id = v_event.id;

  IF v_event.awarded_company_id IS NOT NULL THEN
    -- Guard trigger protect_company_sensitive_columns allows SECURITY DEFINER owner writes
    UPDATE public.companies
    SET completed_events_count = completed_events_count + 1
    WHERE id = v_event.awarded_company_id;
  END IF;

  RETURN 'completed'::public.event_status;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_event_internal(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_event_internal(uuid) TO service_role;

-- 6. REQUEST MILESTONE RELEASE RPC (D3)
CREATE OR REPLACE FUNCTION public.request_milestone_release(
  p_milestone_id uuid,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_track public.escrow_track;
  v_evt_id uuid;
  v_bkg_id uuid;
  v_evt public.events%ROWTYPE;
  v_bkg public.bookings%ROWTYPE;
  v_ms public.escrow_milestones%ROWTYPE;
  v_note text;
  v_now timestamptz := now();
  v_today_dhaka date := (v_now AT TIME ZONE 'Asia/Dhaka')::date;
  v_ref_date date;
  v_auto_approve_after timestamptz;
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

  v_note := NULLIF(btrim(COALESCE(p_note, '')), '');
  IF v_note IS NOT NULL THEN
    IF char_length(v_note) > 500 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Release note must be at most 500 characters'
        USING ERRCODE = '22023';
    END IF;
    v_note := public.redact_contact_info(v_note);
    IF char_length(v_note) > 500 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Release note exceeds 500 characters after contact redaction'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  SELECT track, event_id, booking_id
  INTO v_track, v_evt_id, v_bkg_id
  FROM public.escrow_milestones
  WHERE id = p_milestone_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Milestone not found' USING ERRCODE = 'P0002';
  END IF;

  -- Deadlock-free lock order: parent contract row -> escrow_milestones
  IF v_track = 'host_to_company' THEN
    SELECT * INTO v_evt FROM public.events WHERE id = v_evt_id AND deleted_at IS NULL FOR UPDATE;
    SELECT * INTO v_ms FROM public.escrow_milestones WHERE id = p_milestone_id FOR UPDATE;
  ELSE
    SELECT * INTO v_bkg FROM public.bookings WHERE id = v_bkg_id FOR UPDATE;
    SELECT * INTO v_ms FROM public.escrow_milestones WHERE id = p_milestone_id FOR UPDATE;
  END IF;

  IF v_ms.payee_id <> v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the milestone payee can request release' USING ERRCODE = '42501';
  END IF;

  IF v_ms.status = 'pending' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Milestone is not funded yet' USING ERRCODE = '22023';
  ELSIF v_ms.status = 'release_requested' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Milestone release has already been requested' USING ERRCODE = '22023';
  ELSIF v_ms.status IN ('approved_for_release', 'released') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Milestone has already been approved or released' USING ERRCODE = '22023';
  ELSIF v_ms.status <> 'funded' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Milestone cannot be requested from status %', v_ms.status
      USING ERRCODE = '22023';
  END IF;

  IF v_track = 'host_to_company' THEN
    IF v_evt.id IS NULL OR v_evt.status NOT IN ('awarded', 'in_progress') THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Event contract is not active for release'
        USING ERRCODE = '22023';
    END IF;

    IF v_ms.milestone_type = 'final' THEN
      IF v_evt.status <> 'in_progress' OR v_evt.ready_for_completion_at IS NULL THEN
        RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Final milestone is not yet deliverable until the company marks the event ready'
          USING ERRCODE = '22023';
      END IF;
    END IF;

    v_ref_date := v_evt.event_date;
  ELSE
    IF v_bkg.id IS NULL OR v_bkg.status NOT IN ('confirmed', 'in_delivery', 'delivered') THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Booking is not active for release'
        USING ERRCODE = '22023';
    END IF;

    IF v_ms.milestone_type = 'final' AND v_bkg.status <> 'delivered' THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Final milestone is not yet deliverable until the booking is marked delivered'
        USING ERRCODE = '22023';
    END IF;

    v_ref_date := v_bkg.service_date;
  END IF;

  -- 72-hour auto-approval clock starts ONLY on or after service_date / event_date in Asia/Dhaka (D3)
  IF v_today_dhaka >= v_ref_date THEN
    v_auto_approve_after := v_now + interval '72 hours';
  ELSE
    v_auto_approve_after := NULL;
  END IF;

  UPDATE public.escrow_milestones
  SET
    status = 'release_requested'::public.milestone_status,
    release_requested_at = v_now,
    release_requested_by = v_uid,
    release_note = v_note,
    auto_approve_after = v_auto_approve_after
  WHERE id = v_ms.id;

  RETURN jsonb_build_object(
    'milestone_id', v_ms.id,
    'status', 'release_requested',
    'release_requested_at', v_now,
    'auto_approve_after', v_auto_approve_after
  );
END;
$$;

REVOKE ALL ON FUNCTION public.request_milestone_release(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_milestone_release(uuid, text) TO authenticated;

-- 7. SETTLEMENT, APPROVAL, ADMIN PAYOUT & UNSCHEDULED AUTO-APPROVAL RPCs (D4, D5)

CREATE OR REPLACE FUNCTION public.settle_milestone_release(
  p_milestone_id uuid,
  p_bank_reference text DEFAULT NULL,
  p_admin_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ms public.escrow_milestones%ROWTYPE;
  v_mode text := public.get_payout_mode();
  v_bank_ref text := NULLIF(btrim(COALESCE(p_bank_reference, '')), '');
  v_admin_note text := NULLIF(btrim(COALESCE(p_admin_note, '')), '');
  v_payout_mode_label text;
  v_now timestamptz := now();
  v_attempts int := 0;
  v_ref text;
  v_payout_id uuid;
  v_constraint text;
  v_metadata jsonb;
BEGIN
  IF p_milestone_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: milestone_id is required' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_ms
  FROM public.escrow_milestones
  WHERE id = p_milestone_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Milestone not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_ms.status <> 'approved_for_release' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Milestone must be approved_for_release before settlement'
      USING ERRCODE = '22023';
  END IF;

  IF v_mode = 'admin_manual' AND v_bank_ref IS NULL THEN
    RETURN jsonb_build_object(
      'milestone_id', v_ms.id,
      'status', 'approved_for_release',
      'payout_mode', 'admin_manual',
      'settled', false,
      'payout_payment_id', NULL
    );
  END IF;

  IF v_ms.net_payout_amount <= 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Net payout amount must be positive' USING ERRCODE = '22023';
  END IF;

  v_payout_mode_label := CASE
    WHEN v_bank_ref IS NOT NULL THEN 'admin_manual'
    ELSE 'sandbox_simulated'
  END;

  v_metadata := jsonb_build_object(
    'direction', 'out',
    'mode', v_payout_mode_label,
    'track', v_ms.track::text,
    'milestone_type', v_ms.milestone_type::text,
    'sequence_order', v_ms.sequence_order,
    'milestone_title', v_ms.title,
    'event_id', v_ms.event_id,
    'booking_id', v_ms.booking_id,
    'gross_amount', v_ms.gross_amount,
    'commission_rate_pct', v_ms.commission_rate_pct,
    'commission_amount', v_ms.commission_amount,
    'net_payout_amount', v_ms.net_payout_amount
  );

  IF v_bank_ref IS NOT NULL THEN
    v_metadata := v_metadata || jsonb_build_object('bank_reference', v_bank_ref);
  END IF;

  IF v_admin_note IS NOT NULL THEN
    v_metadata := v_metadata || jsonb_build_object('admin_note', v_admin_note);
  END IF;

  -- D2: For purpose = 'payout', payer_id stores the beneficiary profile and payee_id is NULL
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
        paid_at,
        metadata
      )
      VALUES (
        v_ref,
        v_ms.payee_id,
        NULL,
        'payout',
        'manual_bank',
        v_ms.id,
        v_ms.net_payout_amount,
        'BDT',
        'succeeded',
        v_now,
        v_metadata
      )
      RETURNING id INTO v_payout_id;
      EXIT;
    EXCEPTION
      WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
        IF v_constraint = 'idx_payments_milestone_payout_unique' THEN
          RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Payout already recorded for this milestone'
            USING ERRCODE = '22023';
        END IF;
        IF v_attempts >= 5 THEN
          RAISE;
        END IF;
    END;
  END LOOP;

  UPDATE public.escrow_milestones
  SET
    status = 'released'::public.milestone_status,
    released_at = v_now,
    payout_payment_id = v_payout_id
  WHERE id = v_ms.id;

  RETURN jsonb_build_object(
    'milestone_id', v_ms.id,
    'status', 'released',
    'payout_mode', v_mode,
    'settled', true,
    'payout_payment_id', v_payout_id,
    'payout_reference', v_ref,
    'net_payout_amount', v_ms.net_payout_amount
  );
END;
$$;

REVOKE ALL ON FUNCTION public.settle_milestone_release(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_milestone_release(uuid, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.approve_milestone_release_internal(
  p_milestone_id uuid,
  p_actor_id uuid DEFAULT NULL,
  p_auto_approved boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_track public.escrow_track;
  v_evt_id uuid;
  v_bkg_id uuid;
  v_evt public.events%ROWTYPE;
  v_bkg public.bookings%ROWTYPE;
  v_ms public.escrow_milestones%ROWTYPE;
  v_now timestamptz := now();
  v_settlement jsonb;
BEGIN
  IF p_milestone_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: milestone_id is required' USING ERRCODE = '22023';
  END IF;

  SELECT track, event_id, booking_id
  INTO v_track, v_evt_id, v_bkg_id
  FROM public.escrow_milestones
  WHERE id = p_milestone_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Milestone not found' USING ERRCODE = 'P0002';
  END IF;

  -- Deadlock-free lock order matching accept_quotation and request_milestone_release
  IF v_track = 'host_to_company' THEN
    SELECT * INTO v_evt FROM public.events WHERE id = v_evt_id AND deleted_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Parent event not found' USING ERRCODE = 'P0002';
    END IF;
    SELECT * INTO v_ms FROM public.escrow_milestones WHERE id = p_milestone_id FOR UPDATE;
  ELSE
    SELECT * INTO v_bkg FROM public.bookings WHERE id = v_bkg_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Parent booking not found' USING ERRCODE = 'P0002';
    END IF;
    SELECT * INTO v_ms FROM public.escrow_milestones WHERE id = p_milestone_id FOR UPDATE;
  END IF;

  IF NOT p_auto_approved THEN
    IF p_actor_id IS NULL OR v_ms.payer_id <> p_actor_id THEN
      RAISE EXCEPTION 'FORBIDDEN: Only the milestone payer can approve release' USING ERRCODE = '42501';
    END IF;
  ELSE
    IF v_ms.auto_approve_after IS NULL OR v_ms.auto_approve_after > v_now THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Milestone is not due for auto-approval yet'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_ms.status <> 'release_requested' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Milestone must be in release_requested status to approve'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.escrow_milestones
  SET
    status = 'approved_for_release'::public.milestone_status,
    approved_at = v_now,
    approved_by = CASE WHEN p_auto_approved THEN NULL ELSE p_actor_id END,
    auto_approved = p_auto_approved
  WHERE id = v_ms.id;

  -- D5: Final milestone approval atomically completes booking or event
  IF v_ms.milestone_type = 'final' THEN
    IF v_track = 'company_to_vendor' THEN
      PERFORM public.complete_booking_internal(v_ms.booking_id);
    ELSE
      PERFORM public.complete_event_internal(v_ms.event_id);
    END IF;
  END IF;

  v_settlement := public.settle_milestone_release(v_ms.id, NULL, NULL);

  RETURN v_settlement || jsonb_build_object(
    'approved_at', v_now,
    'auto_approved', p_auto_approved
  );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_milestone_release_internal(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_milestone_release_internal(uuid, uuid, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.approve_milestone_release(p_milestone_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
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

  RETURN public.approve_milestone_release_internal(p_milestone_id, v_uid, false);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_milestone_release(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_milestone_release(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_log_payout(
  p_milestone_id uuid,
  p_reference text,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_ref text := NULLIF(btrim(COALESCE(p_reference, '')), '');
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_track public.escrow_track;
  v_evt_id uuid;
  v_bkg_id uuid;
  v_ms public.escrow_milestones%ROWTYPE;
  v_settlement jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: Only platform admins may log manual payouts' USING ERRCODE = '42501';
  END IF;

  IF p_milestone_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: milestone_id is required' USING ERRCODE = '22023';
  END IF;

  IF v_ref IS NULL OR char_length(v_ref) < 3 OR char_length(v_ref) > 100 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Bank reference must be between 3 and 100 characters'
      USING ERRCODE = '22023';
  END IF;

  IF v_note IS NOT NULL AND char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Admin payout note must be at most 500 characters'
      USING ERRCODE = '22023';
  END IF;

  SELECT track, event_id, booking_id
  INTO v_track, v_evt_id, v_bkg_id
  FROM public.escrow_milestones
  WHERE id = p_milestone_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Milestone not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_track = 'host_to_company' THEN
    PERFORM 1 FROM public.events WHERE id = v_evt_id FOR UPDATE;
  ELSE
    PERFORM 1 FROM public.bookings WHERE id = v_bkg_id FOR UPDATE;
  END IF;

  SELECT *
  INTO v_ms
  FROM public.escrow_milestones
  WHERE id = p_milestone_id
  FOR UPDATE;

  IF v_ms.status <> 'approved_for_release' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Milestone must be approved_for_release before logging payout'
      USING ERRCODE = '22023';
  END IF;

  IF v_ms.milestone_type = 'final' THEN
    IF v_track = 'company_to_vendor' THEN
      PERFORM public.complete_booking_internal(v_ms.booking_id);
    ELSE
      PERFORM public.complete_event_internal(v_ms.event_id);
    END IF;
  END IF;

  v_settlement := public.settle_milestone_release(v_ms.id, v_ref, v_note);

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
    v_uid,
    'admin',
    'admin_payout_logged',
    'escrow_milestone',
    v_ms.id,
    jsonb_build_object('status', v_ms.status),
    jsonb_build_object(
      'status', 'released',
      'bank_reference', v_ref,
      'payout_payment_id', v_settlement ->> 'payout_payment_id',
      'net_payout_amount', v_ms.net_payout_amount
    )
  );

  RETURN v_settlement;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_log_payout(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_log_payout(uuid, text, text) TO authenticated;

-- IMPORTANT (D4): process_auto_approvals() is intentionally UNSCHEDULED in S11b.
-- Payers cannot dispute/object until S12; scheduling this function in daily cron
-- is an S14 task strictly dependent on S12 disputes.
CREATE OR REPLACE FUNCTION public.process_auto_approvals()
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rec record;
  v_count int := 0;
  v_now timestamptz := now();
BEGIN
  FOR v_rec IN
    SELECT em.id
    FROM public.escrow_milestones em
    WHERE em.status = 'release_requested'
      AND em.auto_approve_after IS NOT NULL
      AND em.auto_approve_after <= v_now
    ORDER BY em.auto_approve_after ASC, em.id ASC
  LOOP
    BEGIN
      PERFORM public.approve_milestone_release_internal(v_rec.id, NULL, true);
      v_count := v_count + 1;
    EXCEPTION
      WHEN OTHERS THEN
        -- Skip individual blocked/concurrently-handled milestones without aborting batch
        NULL;
    END;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.process_auto_approvals() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_auto_approvals() TO service_role;

-- 8. SAFE RECEIPT RPC & LEDGER HELPER VIEWS (D6)

CREATE OR REPLACE FUNCTION public.get_receipt(p_payment_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_admin boolean := COALESCE(public.is_admin(), false);
  v_is_authorized boolean := false;
  v_payment public.payments%ROWTYPE;
  v_ms public.escrow_milestones%ROWTYPE;
  v_evt public.events%ROWTYPE;
  v_bkg public.bookings%ROWTYPE;
  v_comp public.companies%ROWTYPE;
  v_vnd public.vendors%ROWTYPE;
  v_payer_profile public.profiles%ROWTYPE;
  v_host_profile public.profiles%ROWTYPE;
  v_raw_trx text;
  v_masked_trx text := NULL;
  v_show_commission boolean := false;
  v_from_label text := 'PlanKori';
  v_to_label text := 'PlanKori';
  v_host_first text := 'Host';
  v_post_award boolean := false;
  v_event_title text := NULL;
  v_booking_ref text := NULL;
  v_ms_title text := NULL;
  v_ms_seq int := NULL;
  v_ms_type text := NULL;
  v_track text := NULL;
  v_direction text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  IF p_payment_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: payment_id is required' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_payment
  FROM public.payments
  WHERE id = p_payment_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Receipt not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_payment.milestone_id IS NOT NULL THEN
    SELECT * INTO v_ms FROM public.escrow_milestones WHERE id = v_payment.milestone_id;
  END IF;

  IF v_is_admin THEN
    v_is_authorized := true;
  ELSIF v_payment.purpose = 'payout' THEN
    -- For purpose = 'payout', ONLY beneficiary (payments.payer_id) or admin may access; NEVER milestone payer.
    v_is_authorized := (v_payment.payer_id = v_uid);
  ELSIF v_payment.milestone_id IS NOT NULL THEN
    v_is_authorized := (
      v_payment.payer_id = v_uid
      OR (v_payment.payee_id IS NOT NULL AND v_payment.payee_id = v_uid)
      OR (v_ms.id IS NOT NULL AND v_ms.payee_id = v_uid)
    );
  ELSE
    v_is_authorized := (
      v_payment.payer_id = v_uid
      OR (v_payment.payee_id IS NOT NULL AND v_payment.payee_id = v_uid)
    );
  END IF;

  IF NOT COALESCE(v_is_authorized, false) THEN
    RAISE EXCEPTION 'FORBIDDEN: You do not have permission to view this receipt' USING ERRCODE = '42501';
  END IF;

  v_raw_trx := NULLIF(
    btrim(
      COALESCE(
        v_payment.gateway_trx_id,
        v_payment.metadata ->> 'bank_reference',
        ''
      )
    ),
    ''
  );
  IF v_raw_trx IS NOT NULL THEN
    IF char_length(v_raw_trx) <= 4 THEN
      v_masked_trx := '****';
    ELSE
      v_masked_trx := '****' || right(v_raw_trx, 4);
    END IF;
  END IF;

  v_direction := COALESCE(
    NULLIF(v_payment.metadata ->> 'direction', ''),
    CASE WHEN v_payment.purpose IN ('refund', 'payout') THEN 'out' ELSE 'in' END
  );

  v_show_commission := COALESCE(
    v_is_admin
    OR v_payment.purpose = 'payout'
    OR (v_payment.payee_id IS NOT NULL AND v_payment.payee_id = v_uid)
    OR (v_ms.id IS NOT NULL AND v_ms.payee_id = v_uid),
    false
  );

  SELECT * INTO v_payer_profile FROM public.profiles WHERE id = v_payment.payer_id;

  IF v_ms.id IS NOT NULL THEN
    v_ms_title := v_ms.title;
    v_ms_seq := v_ms.sequence_order;
    v_ms_type := v_ms.milestone_type::text;
    v_track := v_ms.track::text;

    SELECT * INTO v_evt FROM public.events WHERE id = v_ms.event_id;
    IF v_ms.track = 'host_to_company' THEN
      v_event_title := v_evt.title;
      SELECT * INTO v_host_profile FROM public.profiles WHERE id = v_ms.payer_id;
      SELECT * INTO v_comp FROM public.companies WHERE owner_id = v_ms.payee_id LIMIT 1;

      v_post_award := v_evt.id IS NOT NULL AND v_evt.status IN ('awarded', 'in_progress', 'completed', 'disputed');
      v_host_first := COALESCE(NULLIF(split_part(btrim(COALESCE(v_host_profile.full_name, '')), ' ', 1), ''), 'Host');

      IF v_payment.purpose = 'payout' THEN
        v_from_label := 'PlanKori Escrow';
        v_to_label := COALESCE(NULLIF(btrim(v_comp.company_name), ''), 'Company');
      ELSIF v_payment.purpose = 'refund' THEN
        v_from_label := 'PlanKori Escrow';
        v_to_label := CASE WHEN v_post_award THEN v_host_first ELSE 'Host' END;
      ELSE
        v_from_label := CASE WHEN v_post_award THEN v_host_first ELSE 'Host' END;
        v_to_label := COALESCE(NULLIF(btrim(v_comp.company_name), ''), 'Company');
      END IF;
    ELSE
      SELECT * INTO v_bkg FROM public.bookings WHERE id = v_ms.booking_id;
      v_booking_ref := v_bkg.booking_reference;
      SELECT * INTO v_comp FROM public.companies WHERE owner_id = v_ms.payer_id LIMIT 1;
      SELECT * INTO v_vnd FROM public.vendors WHERE owner_id = v_ms.payee_id LIMIT 1;

      IF v_payment.purpose = 'payout' THEN
        v_from_label := 'PlanKori Escrow';
        v_to_label := COALESCE(NULLIF(btrim(v_vnd.business_name), ''), 'Vendor');
      ELSIF v_payment.purpose = 'refund' THEN
        v_from_label := 'PlanKori Escrow';
        v_to_label := COALESCE(NULLIF(btrim(v_comp.company_name), ''), 'Company');
      ELSE
        v_from_label := COALESCE(NULLIF(btrim(v_comp.company_name), ''), 'Company');
        v_to_label := COALESCE(NULLIF(btrim(v_vnd.business_name), ''), 'Vendor');
      END IF;
    END IF;
  ELSIF v_payment.purpose = 'subscription' THEN
    v_from_label := COALESCE(NULLIF(split_part(btrim(COALESCE(v_payer_profile.full_name, '')), ' ', 1), ''), 'Account Holder');
    v_to_label := 'PlanKori';
  END IF;

  RETURN jsonb_build_object(
    'payment_id', v_payment.id,
    'payment_reference', v_payment.payment_reference,
    'purpose', v_payment.purpose::text,
    'direction', v_direction,
    'amount', v_payment.amount,
    'currency', v_payment.currency,
    'status', v_payment.status::text,
    'paid_at', v_payment.paid_at,
    'created_at', v_payment.created_at,
    'gateway', v_payment.gateway::text,
    'masked_trx_id', v_masked_trx,
    'milestone_id', v_payment.milestone_id,
    'milestone_title', v_ms_title,
    'milestone_sequence', v_ms_seq,
    'milestone_type', v_ms_type,
    'track', v_track,
    'event_title', v_event_title,
    'booking_reference', v_booking_ref,
    'plan_code', NULLIF(v_payment.metadata ->> 'plan_code', ''),
    'plan_name_en', NULLIF(v_payment.metadata ->> 'plan_name_en', ''),
    'plan_name_bn', NULLIF(v_payment.metadata ->> 'plan_name_bn', ''),
    'billing_cycle', NULLIF(v_payment.metadata ->> 'billing_cycle', ''),
    'payout_mode', NULLIF(v_payment.metadata ->> 'mode', ''),
    'from_label', v_from_label,
    'to_label', v_to_label,
    'show_commission', v_show_commission,
    'gross_amount', CASE WHEN v_show_commission AND v_ms.id IS NOT NULL THEN v_ms.gross_amount ELSE NULL END,
    'commission_rate_pct', CASE WHEN v_show_commission AND v_ms.id IS NOT NULL THEN v_ms.commission_rate_pct ELSE NULL END,
    'commission_amount', CASE WHEN v_show_commission AND v_ms.id IS NOT NULL THEN v_ms.commission_amount ELSE NULL END,
    'net_payout_amount', CASE WHEN v_show_commission AND v_ms.id IS NOT NULL THEN v_ms.net_payout_amount ELSE NULL END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_receipt(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_receipt(uuid) TO authenticated;

CREATE OR REPLACE VIEW public.my_payment_ledger
WITH (security_barrier = true)
AS
SELECT
  p.id,
  p.payment_reference,
  p.purpose,
  COALESCE(
    NULLIF(p.metadata ->> 'direction', ''),
    CASE WHEN p.purpose IN ('refund', 'payout') THEN 'out' ELSE 'in' END
  ) AS direction,
  p.gateway,
  p.amount,
  p.currency,
  p.status,
  CASE
    WHEN NULLIF(btrim(COALESCE(p.gateway_trx_id, p.metadata ->> 'bank_reference', '')), '') IS NULL THEN NULL
    WHEN char_length(btrim(COALESCE(p.gateway_trx_id, p.metadata ->> 'bank_reference', ''))) <= 4 THEN '****'
    ELSE '****' || right(btrim(COALESCE(p.gateway_trx_id, p.metadata ->> 'bank_reference', '')), 4)
  END AS masked_trx_id,
  p.milestone_id,
  p.subscription_id,
  em.event_id,
  em.booking_id,
  CASE
    WHEN em.track = 'host_to_company' THEN e.title
    WHEN em.track = 'company_to_vendor' THEN e.title
    ELSE NULL
  END AS event_title,
  bk.booking_reference,
  COALESCE(em.title, NULLIF(p.metadata ->> 'milestone_title', '')) AS milestone_title,
  em.sequence_order AS milestone_sequence,
  em.track,
  CASE
    WHEN p.purpose = 'payout' THEN 'beneficiary'
    WHEN p.payee_id = auth.uid() THEN 'payee'
    ELSE 'payer'
  END AS viewer_side,
  CASE
    WHEN p.purpose = 'subscription' THEN 'PlanKori'
    WHEN p.purpose = 'payout' THEN 'PlanKori Escrow'
    WHEN p.purpose = 'refund' THEN 'PlanKori Escrow'
    WHEN em.track = 'host_to_company' THEN
      CASE
        WHEN p.payer_id = auth.uid() THEN COALESCE(NULLIF(btrim(comp.company_name), ''), 'Company')
        WHEN e.status IN ('awarded', 'in_progress', 'completed', 'disputed') THEN
          COALESCE(NULLIF(split_part(btrim(COALESCE(host_p.full_name, '')), ' ', 1), ''), 'Host')
        ELSE 'Host'
      END
    WHEN em.track = 'company_to_vendor' THEN
      CASE
        WHEN p.payer_id = auth.uid() THEN COALESCE(NULLIF(btrim(vnd.business_name), ''), 'Vendor')
        ELSE COALESCE(NULLIF(btrim(comp.company_name), ''), 'Company')
      END
    ELSE 'PlanKori'
  END AS counterpart_label,
  em.gross_amount,
  CASE
    WHEN p.purpose = 'payout' OR p.payee_id = auth.uid() THEN em.commission_amount
    ELSE NULL
  END AS commission_amount,
  CASE
    WHEN p.purpose = 'payout' OR p.payee_id = auth.uid() THEN em.net_payout_amount
    ELSE NULL
  END AS net_payout_amount,
  NULLIF(p.metadata ->> 'mode', '') AS payout_mode,
  p.paid_at,
  p.created_at
FROM public.payments p
LEFT JOIN public.escrow_milestones em ON em.id = p.milestone_id
LEFT JOIN public.events e ON e.id = em.event_id
LEFT JOIN public.bookings bk ON bk.id = em.booking_id
LEFT JOIN public.profiles host_p ON host_p.id = e.host_id
LEFT JOIN public.companies comp ON comp.owner_id = CASE
  WHEN em.track = 'host_to_company' THEN em.payee_id
  ELSE em.payer_id
END
LEFT JOIN public.vendors vnd ON vnd.owner_id = em.payee_id AND em.track = 'company_to_vendor'
WHERE p.payer_id = auth.uid() OR p.payee_id = auth.uid();

REVOKE ALL ON public.my_payment_ledger FROM PUBLIC, anon;
GRANT SELECT ON public.my_payment_ledger TO authenticated, service_role;

CREATE OR REPLACE VIEW public.my_escrow_milestones_ledger
WITH (security_barrier = true)
AS
SELECT
  em.id,
  em.track,
  em.event_id,
  em.bid_id,
  em.booking_id,
  CASE
    WHEN em.payee_id = auth.uid() THEN 'payee'
    ELSE 'payer'
  END AS viewer_side,
  em.milestone_type,
  em.title,
  em.sequence_order,
  em.percentage,
  em.gross_amount,
  CASE WHEN em.payee_id = auth.uid() THEN em.commission_rate_pct ELSE NULL END AS commission_rate_pct,
  CASE WHEN em.payee_id = auth.uid() THEN em.commission_amount ELSE NULL END AS commission_amount,
  CASE WHEN em.payee_id = auth.uid() THEN em.net_payout_amount ELSE NULL END AS net_payout_amount,
  em.refunded_amount,
  em.due_date,
  em.status,
  em.funded_at,
  em.funded_payment_id,
  em.release_requested_at,
  em.auto_approve_after,
  em.approved_at,
  em.auto_approved,
  em.released_at,
  em.payout_payment_id,
  e.title AS event_title,
  bk.booking_reference,
  CASE
    WHEN em.track = 'host_to_company' THEN
      CASE
        WHEN em.payer_id = auth.uid() THEN COALESCE(NULLIF(btrim(comp.company_name), ''), 'Company')
        WHEN e.status IN ('awarded', 'in_progress', 'completed', 'disputed') THEN
          COALESCE(NULLIF(split_part(btrim(COALESCE(host_p.full_name, '')), ' ', 1), ''), 'Host')
        ELSE 'Host'
      END
    ELSE
      CASE
        WHEN em.payer_id = auth.uid() THEN COALESCE(NULLIF(btrim(vnd.business_name), ''), 'Vendor')
        ELSE COALESCE(NULLIF(btrim(comp.company_name), ''), 'Company')
      END
  END AS counterpart_label,
  em.created_at
FROM public.escrow_milestones em
JOIN public.events e ON e.id = em.event_id
LEFT JOIN public.bookings bk ON bk.id = em.booking_id
LEFT JOIN public.profiles host_p ON host_p.id = e.host_id
LEFT JOIN public.companies comp ON comp.owner_id = CASE
  WHEN em.track = 'host_to_company' THEN em.payee_id
  ELSE em.payer_id
END
LEFT JOIN public.vendors vnd ON vnd.owner_id = em.payee_id AND em.track = 'company_to_vendor'
WHERE em.payer_id = auth.uid() OR em.payee_id = auth.uid();

REVOKE ALL ON public.my_escrow_milestones_ledger FROM PUBLIC, anon;
GRANT SELECT ON public.my_escrow_milestones_ledger TO authenticated, service_role;

-- 9. EXCEPTION-ISOLATED RELEASE, APPROVAL & PAYOUT TRIGGERS (D7)

CREATE OR REPLACE FUNCTION public.trg_fn_s11b_escrow_milestones_notify()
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
  v_payer_action_url text;
  v_payee_action_url text;
  v_receipt_url text;
  v_gross_text text := to_char(NEW.gross_amount, 'FM999999990.00');
  v_net_text text := to_char(NEW.net_payout_amount, 'FM999999990.00');
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  IF NEW.status NOT IN ('release_requested', 'approved_for_release', 'released') THEN
    RETURN NEW;
  END IF;

  SELECT title INTO v_event_title
  FROM public.events
  WHERE id = NEW.event_id;

  IF NEW.track = 'host_to_company' THEN
    v_payer_action_url := '/host/events/' || NEW.event_id::text;
    v_payee_action_url := '/company/events/' || NEW.event_id::text;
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

    v_payer_action_url := '/company/bookings/' || NEW.booking_id::text;
    v_payee_action_url := '/vendor/bookings/' || NEW.booking_id::text;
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

  IF NEW.status = 'release_requested' THEN
    BEGIN
      PERFORM public.create_notification(
        NEW.payer_id,
        'milestone_release_requested'::public.notification_type,
        'Milestone release requested',
        NEW.title || ' (BDT ' || v_gross_text || ') release was requested.',
        v_payer_action_url,
        'escrow_milestone',
        NEW.id,
        jsonb_build_object(
          'milestoneTitle', NEW.title,
          'amount', v_gross_text,
          'eventTitle', COALESCE(v_event_title, ''),
          'bookingReference', COALESCE(v_booking_ref, '')
        )
      );
    EXCEPTION
      WHEN OTHERS THEN
        PERFORM public._record_notification_trigger_failure();
    END;

    IF v_convo_id IS NOT NULL THEN
      BEGIN
        PERFORM public.append_system_message(
          v_convo_id,
          'release_requested',
          jsonb_build_object(
            'milestoneTitle', NEW.title,
            'amount', v_gross_text,
            'bookingReference', COALESCE(v_booking_ref, '')
          ),
          NEW.title || ' release requested (BDT ' || v_gross_text || ').'
        );
      EXCEPTION
        WHEN OTHERS THEN
          PERFORM public._record_notification_trigger_failure();
      END;
    END IF;

  ELSIF NEW.status = 'approved_for_release' THEN
    BEGIN
      PERFORM public.create_notification(
        NEW.payee_id,
        'milestone_release_approved'::text::public.notification_type,
        'Milestone release approved',
        NEW.title || ' (net BDT ' || v_net_text || ') was approved for release.',
        v_payee_action_url,
        'escrow_milestone',
        NEW.id,
        jsonb_build_object(
          'milestoneTitle', NEW.title,
          'amount', v_net_text,
          'eventTitle', COALESCE(v_event_title, ''),
          'bookingReference', COALESCE(v_booking_ref, '')
        )
      );
    EXCEPTION
      WHEN OTHERS THEN
        PERFORM public._record_notification_trigger_failure();
    END;

    IF v_convo_id IS NOT NULL THEN
      BEGIN
        PERFORM public.append_system_message(
          v_convo_id,
          CASE WHEN NEW.auto_approved THEN 'release_auto_approved' ELSE 'release_approved' END,
          jsonb_build_object(
            'milestoneTitle', NEW.title,
            'amount', v_net_text,
            'bookingReference', COALESCE(v_booking_ref, '')
          ),
          CASE
            WHEN NEW.auto_approved THEN NEW.title || ' was auto-approved after 72 hours.'
            ELSE NEW.title || ' release approved.'
          END
        );
      EXCEPTION
        WHEN OTHERS THEN
          PERFORM public._record_notification_trigger_failure();
      END;
    END IF;

  ELSIF NEW.status = 'released' THEN
    v_receipt_url := CASE
      WHEN NEW.payout_payment_id IS NOT NULL THEN '/payments/receipt/' || NEW.payout_payment_id::text
      ELSE v_payee_action_url
    END;

    BEGIN
      PERFORM public.create_notification(
        NEW.payee_id,
        'milestone_released'::public.notification_type,
        'Milestone payout recorded',
        NEW.title || ' payout of BDT ' || v_net_text || ' has been recorded.',
        v_receipt_url,
        'escrow_milestone',
        NEW.id,
        jsonb_build_object(
          'milestoneTitle', NEW.title,
          'amount', v_net_text,
          'eventTitle', COALESCE(v_event_title, ''),
          'bookingReference', COALESCE(v_booking_ref, '')
        )
      );
    EXCEPTION
      WHEN OTHERS THEN
        PERFORM public._record_notification_trigger_failure();
    END;

    IF NEW.auto_approved THEN
      BEGIN
        PERFORM public.create_notification(
          NEW.payer_id,
          'milestone_released'::public.notification_type,
          'Milestone auto-approved and released',
          NEW.title || ' (BDT ' || v_gross_text || ') was auto-approved after 72 hours and released.',
          v_payer_action_url,
          'escrow_milestone',
          NEW.id,
          jsonb_build_object(
            'milestoneTitle', NEW.title,
            'amount', v_gross_text,
            'eventTitle', COALESCE(v_event_title, ''),
            'bookingReference', COALESCE(v_booking_ref, ''),
            'autoApproved', true
          )
        );
      EXCEPTION
        WHEN OTHERS THEN
          PERFORM public._record_notification_trigger_failure();
      END;
    END IF;

    IF v_convo_id IS NOT NULL THEN
      BEGIN
        PERFORM public.append_system_message(
          v_convo_id,
          'payout_recorded',
          jsonb_build_object(
            'milestoneTitle', NEW.title,
            'amount', v_net_text,
            'bookingReference', COALESCE(v_booking_ref, '')
          ),
          NEW.title || ' payout recorded (BDT ' || v_net_text || ').'
        );
      EXCEPTION
        WHEN OTHERS THEN
          PERFORM public._record_notification_trigger_failure();
      END;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_fn_s11b_escrow_milestones_notify() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_s11b_escrow_milestones_notify ON public.escrow_milestones;
CREATE TRIGGER trg_s11b_escrow_milestones_notify
  AFTER UPDATE ON public.escrow_milestones
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_s11b_escrow_milestones_notify();
