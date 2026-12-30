-- ============================================================================
-- PlanKori — Slice S11c Migration: Cancellations, Refund Tiers, Retentions,
--            Cascade, Provider Strikes, Refund Settlement & Ledgers
-- File: supabase/migrations/0013_s11c_cancellation_refunds.sql
-- Prerequisite: 0001..0012 + 0013a_s11c_enum_additions.sql applied
-- Target: Hosted Supabase PostgreSQL 15+ (Apply via Supabase SQL Editor)
-- Decisions Applied (D1..D9):
--   D2: Host cancel (awarded/in_progress, >=1d before event_date), company
--       withdrawal (awarded/in_progress, >=1d before event_date, 100% refund +
--       strike), company booking cancel (pending_advance or confirmed >=1d
--       before service_date), vendor booking cancel (pending_advance or
--       confirmed/in_delivery any time, 100% refund + strike on funded),
--       event cancellation cascade to non-terminal bookings (payer tiers on
--       each booking's service_date, open RFQs cancelled, dates released,
--       delivered/completed untouched), blocked on release_requested /
--       approved_for_release / disputed milestones.
--   D3: IMMUTABLE cancellation_refund_pct(days, is_advance, payer_cancel)
--       matching TypeScript mirror and shared JSON vectors.
--   D4: escrow_milestones retention/cancel columns + math CHECK,
--       provider_strikes (RLS, zero client privileges, unique anti-dup),
--       platform_settings.refund_mode + get_refund_mode(), cancellation refund
--       partial unique index, full-vs-partial original payment status rule.
--   D5: preview_cancellation, extended cancel_event & cancel_booking (old
--       2-arg overloads dropped cleanly), company_withdraw_from_event,
--       PREVIEW_CHANGED hash check, service_role-only settle_pending_refunds,
--       admin_log_refund, admin_log_payout retention support, and
--       complete_payment contract_cancelled late-conflict recovery.
--   D6: 90-day 3-strike admin notification (strike_threshold, no email, no
--       auto-suspension) + admin_strike_review view.
--   D7: Exception-isolated contract_cancelled & refund_settled triggers +
--       localized chat system messages appended before thread lock.
--   D8: Updated company_awarded_events, my_payment_ledger,
--       my_escrow_milestones_ledger & get_receipt (Refund advice + retention).
-- ============================================================================

-- 1. SCHEMA ADDITIONS ON escrow_milestones (D4)
ALTER TABLE public.escrow_milestones
  ADD COLUMN IF NOT EXISTS retained_amount numeric(12, 2) NOT NULL DEFAULT 0.00;

ALTER TABLE public.escrow_milestones
  ADD COLUMN IF NOT EXISTS retained_commission_amount numeric(12, 2) NOT NULL DEFAULT 0.00;

ALTER TABLE public.escrow_milestones
  ADD COLUMN IF NOT EXISTS retained_net_payout_amount numeric(12, 2) NOT NULL DEFAULT 0.00;

ALTER TABLE public.escrow_milestones
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;

ALTER TABLE public.escrow_milestones
  ADD COLUMN IF NOT EXISTS cancellation_ref uuid;

-- Normalize any pre-existing 'refunded' rows so math CHECK passes idempotently
UPDATE public.escrow_milestones
SET
  refunded_amount = CASE
    WHEN refunded_amount = 0 AND retained_amount = 0 THEN gross_amount
    ELSE refunded_amount
  END,
  retained_amount = GREATEST(
    0.00,
    gross_amount - CASE
      WHEN refunded_amount = 0 AND retained_amount = 0 THEN gross_amount
      ELSE refunded_amount
    END
  )
WHERE status = 'refunded'
  AND (refunded_amount + retained_amount <> gross_amount);

UPDATE public.escrow_milestones
SET
  retained_commission_amount = round(retained_amount * commission_rate_pct / 100.0, 2),
  retained_net_payout_amount = retained_amount - round(retained_amount * commission_rate_pct / 100.0, 2)
WHERE status = 'refunded'
  AND (retained_commission_amount + retained_net_payout_amount <> retained_amount);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_escrow_milestones_retained_nonneg'
  ) THEN
    ALTER TABLE public.escrow_milestones
      ADD CONSTRAINT chk_escrow_milestones_retained_nonneg
      CHECK (
        retained_amount >= 0
        AND retained_commission_amount >= 0
        AND retained_net_payout_amount >= 0
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_escrow_milestones_refunded_math'
  ) THEN
    ALTER TABLE public.escrow_milestones
      ADD CONSTRAINT chk_escrow_milestones_refunded_math
      CHECK (
        status <> 'refunded'
        OR (
          refunded_amount + retained_amount = gross_amount
          AND retained_commission_amount + retained_net_payout_amount = retained_amount
        )
      );
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_escrow_milestones_cancellation_ref
  ON public.escrow_milestones (cancellation_ref)
  WHERE cancellation_ref IS NOT NULL;

-- Re-assert strict SELECT-only client privileges on escrow_milestones
REVOKE ALL ON TABLE public.escrow_milestones FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.escrow_milestones TO authenticated;
GRANT ALL ON TABLE public.escrow_milestones TO service_role;

-- 2. PROVIDER STRIKES TABLE (D4, D6)
CREATE TABLE IF NOT EXISTS public.provider_strikes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_type text NOT NULL CHECK (provider_type IN ('company', 'vendor')),
  provider_id uuid NOT NULL,
  owner_profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  source text NOT NULL CHECK (source IN ('event_withdrawal', 'booking_cancellation')),
  booking_id uuid REFERENCES public.bookings(id) ON DELETE SET NULL,
  event_id uuid REFERENCES public.events(id) ON DELETE SET NULL,
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 10 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_provider_strikes_source_ref CHECK (
    (source = 'event_withdrawal' AND event_id IS NOT NULL)
    OR (source = 'booking_cancellation' AND booking_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_provider_strikes_event_withdrawal_unique
  ON public.provider_strikes (provider_type, provider_id, event_id)
  WHERE source = 'event_withdrawal' AND event_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_provider_strikes_booking_cancel_unique
  ON public.provider_strikes (provider_type, provider_id, booking_id)
  WHERE source = 'booking_cancellation' AND booking_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_provider_strikes_provider_window
  ON public.provider_strikes (provider_type, provider_id, created_at DESC);

ALTER TABLE public.provider_strikes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.provider_strikes FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.provider_strikes TO service_role;

-- 3. PLATFORM SETTING refund_mode & get_refund_mode() (D4)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_platform_settings_refund_mode'
  ) THEN
    ALTER TABLE public.platform_settings
      ADD CONSTRAINT chk_platform_settings_refund_mode
      CHECK (key <> 'refund_mode' OR value_text IN ('sandbox_auto', 'admin_manual'));
  END IF;
END;
$$;

INSERT INTO public.platform_settings (key, value_numeric, value_text)
VALUES ('refund_mode', NULL, 'sandbox_auto')
ON CONFLICT (key) DO UPDATE SET
  value_numeric = NULL,
  value_text = COALESCE(public.platform_settings.value_text, 'sandbox_auto'),
  updated_at = now();

CREATE OR REPLACE FUNCTION public.get_refund_mode()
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
      WHERE ps.key = 'refund_mode'
      LIMIT 1
    ),
    'sandbox_auto'
  );
$$;

REVOKE ALL ON FUNCTION public.get_refund_mode() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_refund_mode() TO authenticated, service_role;

-- 4. PAYMENTS CANCELLATION REFUND UNIQUE INDEX & COLUMN-SCOPED SELECT (D4)
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_milestone_cancel_refund_unique
  ON public.payments (milestone_id)
  WHERE purpose = 'refund'
    AND (metadata ->> 'kind') = 'cancellation';

CREATE INDEX IF NOT EXISTS idx_payments_refund_pending
  ON public.payments (created_at ASC, id ASC)
  WHERE purpose = 'refund' AND status = 'initiated';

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

-- 5. UPDATE notification_requires_email FOR S11c (D7: strike_threshold has NO email)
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
    'payment_refund_pending',
    'contract_cancelled',
    'refund_settled'
  );
$$;

REVOKE ALL ON FUNCTION public.notification_requires_email(public.notification_type) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.notification_requires_email(public.notification_type) TO authenticated, service_role;

-- 6. IMMUTABLE REFUND TIER FUNCTION (D3)
CREATE OR REPLACE FUNCTION public.cancellation_refund_pct(
  p_days int,
  p_is_advance boolean,
  p_payer_cancel boolean
)
RETURNS numeric(5, 2)
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN NOT COALESCE(p_payer_cancel, false) THEN 100.00::numeric(5, 2)
    WHEN NOT COALESCE(p_is_advance, false) THEN 100.00::numeric(5, 2)
    WHEN COALESCE(p_days, 0) >= 31 THEN 90.00::numeric(5, 2)
    WHEN COALESCE(p_days, 0) >= 15 THEN 50.00::numeric(5, 2)
    WHEN COALESCE(p_days, 0) >= 7 THEN 25.00::numeric(5, 2)
    ELSE 0.00::numeric(5, 2)
  END;
$$;

REVOKE ALL ON FUNCTION public.cancellation_refund_pct(int, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancellation_refund_pct(int, boolean, boolean) TO authenticated, service_role;

-- 7. INTERNAL CANCELLATION, SETTLEMENT & STRIKE HELPERS (D2..D6)
CREATE OR REPLACE FUNCTION public._cancellation_tier_key(
  p_days int,
  p_is_advance boolean,
  p_payer_cancel boolean
)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN NOT COALESCE(p_payer_cancel, false) THEN 'payee_full'
    WHEN NOT COALESCE(p_is_advance, false) THEN 'non_advance_full'
    WHEN COALESCE(p_days, 0) >= 31 THEN 'gt_30_days'
    WHEN COALESCE(p_days, 0) >= 15 THEN 'd_15_to_30'
    WHEN COALESCE(p_days, 0) >= 7 THEN 'd_7_to_14'
    ELSE 'd_1_to_6'
  END;
$$;

REVOKE ALL ON FUNCTION public._cancellation_tier_key(int, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._cancellation_tier_key(int, boolean, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public._compute_cancellation_preview(
  p_target_type text,
  p_target_id uuid,
  p_uid uuid,
  p_role public.user_role
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today_dhaka date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_refund_mode text := public.get_refund_mode();
  v_payout_mode text := public.get_payout_mode();
  v_target_date date;
  v_days_before int;
  v_is_payer_cancel boolean;
  v_will_record_strike boolean := false;
  v_blocked_reasons text[] := ARRAY[]::text[];
  v_status_text text;
  v_event public.events%ROWTYPE;
  v_booking public.bookings%ROWTYPE;
  v_comp public.companies%ROWTYPE;
  v_vnd public.vendors%ROWTYPE;

  v_milestones jsonb := '[]'::jsonb;
  v_cascade_bookings jsonb := '[]'::jsonb;
  v_untouched_bookings jsonb := '[]'::jsonb;
  v_open_rfqs_count int := 0;
  v_released_total numeric(12, 2) := 0.00;
  v_total_refund numeric(12, 2) := 0.00;
  v_total_retained numeric(12, 2) := 0.00;
  v_total_retained_comm numeric(12, 2) := 0.00;
  v_total_retained_net numeric(12, 2) := 0.00;
  v_total_pending_cancelled int := 0;

  v_ms record;
  v_bk record;
  v_bk_days int;
  v_bk_ms_arr jsonb;
  v_bk_refund numeric(12, 2);
  v_bk_retained numeric(12, 2);
  v_bk_ret_comm numeric(12, 2);
  v_bk_ret_net numeric(12, 2);
  v_bk_released numeric(12, 2);
  v_pct numeric(5, 2);
  v_ref_amt numeric(12, 2);
  v_ret_amt numeric(12, 2);
  v_ret_comm numeric(12, 2);
  v_ret_net numeric(12, 2);
  v_has_pending_release boolean := false;
  v_has_disputed boolean := false;
  v_hash_payload text;
  v_preview_hash text;
BEGIN
  IF p_target_type NOT IN ('event', 'company_withdrawal', 'booking') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid cancellation target type' USING ERRCODE = '22023';
  END IF;

  IF p_target_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Target ID is required' USING ERRCODE = '22023';
  END IF;

  IF p_target_type IN ('event', 'company_withdrawal') THEN
    SELECT *
    INTO v_event
    FROM public.events
    WHERE id = p_target_id AND deleted_at IS NULL;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Event not found' USING ERRCODE = 'P0002';
    END IF;

    IF p_target_type = 'event' THEN
      IF p_role <> 'host' OR v_event.host_id <> p_uid THEN
        RAISE EXCEPTION 'FORBIDDEN: Only the owning host can preview event cancellation'
          USING ERRCODE = '42501';
      END IF;
      v_is_payer_cancel := true;
      v_will_record_strike := false;
    ELSE
      SELECT * INTO v_comp
      FROM public.companies
      WHERE owner_id = p_uid AND deleted_at IS NULL
      LIMIT 1;

      IF p_role <> 'company'
        OR NOT FOUND
        OR v_event.awarded_company_id IS DISTINCT FROM v_comp.id
      THEN
        RAISE EXCEPTION 'FORBIDDEN: Only the awarded company can preview withdrawal'
          USING ERRCODE = '42501';
      END IF;
      v_is_payer_cancel := false;
      v_will_record_strike := true;
    END IF;

    v_status_text := v_event.status::text;
    v_target_date := v_event.event_date;
    v_days_before := v_target_date - v_today_dhaka;

    IF v_event.status NOT IN ('awarded', 'in_progress') THEN
      v_blocked_reasons := array_append(v_blocked_reasons, 'invalid_status');
    END IF;

    IF v_days_before < 1 THEN
      v_blocked_reasons := array_append(v_blocked_reasons, 'on_or_after_target_date');
    END IF;

    -- Track 1 milestones ordered deterministically
    FOR v_ms IN
      SELECT em.*
      FROM public.escrow_milestones em
      WHERE em.event_id = v_event.id
        AND em.track = 'host_to_company'
      ORDER BY em.sequence_order ASC, em.id ASC
    LOOP
      IF v_ms.status IN ('release_requested', 'approved_for_release') THEN
        v_has_pending_release := true;
      END IF;
      IF v_ms.status = 'disputed' THEN
        v_has_disputed := true;
      END IF;

      IF v_ms.status = 'funded' THEN
        v_pct := public.cancellation_refund_pct(
          v_days_before,
          (v_ms.milestone_type = 'advance'),
          v_is_payer_cancel
        );
        v_ref_amt := round(v_ms.gross_amount * v_pct / 100.0, 2);
        v_ret_amt := v_ms.gross_amount - v_ref_amt;
        v_ret_comm := round(v_ret_amt * v_ms.commission_rate_pct / 100.0, 2);
        v_ret_net := v_ret_amt - v_ret_comm;

        v_total_refund := v_total_refund + v_ref_amt;
        v_total_retained := v_total_retained + v_ret_amt;
        v_total_retained_comm := v_total_retained_comm + v_ret_comm;
        v_total_retained_net := v_total_retained_net + v_ret_net;
      ELSIF v_ms.status = 'pending' THEN
        v_pct := 0.00;
        v_ref_amt := 0.00;
        v_ret_amt := 0.00;
        v_ret_comm := 0.00;
        v_ret_net := 0.00;
        v_total_pending_cancelled := v_total_pending_cancelled + 1;
      ELSIF v_ms.status = 'released' THEN
        v_pct := 0.00;
        v_ref_amt := 0.00;
        v_ret_amt := 0.00;
        v_ret_comm := 0.00;
        v_ret_net := 0.00;
        v_released_total := v_released_total + v_ms.gross_amount;
      ELSE
        v_pct := 0.00;
        v_ref_amt := 0.00;
        v_ret_amt := 0.00;
        v_ret_comm := 0.00;
        v_ret_net := 0.00;
      END IF;

      v_milestones := v_milestones || jsonb_build_array(
        jsonb_build_object(
          'id', v_ms.id,
          'sequence_order', v_ms.sequence_order,
          'milestone_type', v_ms.milestone_type::text,
          'title', v_ms.title,
          'status', v_ms.status::text,
          'gross_amount', v_ms.gross_amount,
          'commission_rate_pct', v_ms.commission_rate_pct,
          'refund_pct', v_pct,
          'refunded_amount', v_ref_amt,
          'retained_amount', v_ret_amt,
          'retained_commission_amount', v_ret_comm,
          'retained_net_payout_amount', v_ret_net
        )
      );
    END LOOP;

    -- Cascade list across vendor bookings of the event (host sees summary without leaking vendor pricing? Keep exact amounts for company; for host return count & category/status + aggregate hash!)
    SELECT count(*)::int INTO v_open_rfqs_count
    FROM public.rfqs r
    WHERE r.event_id = v_event.id
      AND r.status IN ('sent', 'quoted', 'negotiating');

    FOR v_bk IN
      SELECT
        b.id,
        b.booking_reference,
        b.status,
        b.service_date,
        b.agreed_amount,
        vc.name_en AS category_name_en,
        vc.name_bn AS category_name_bn
      FROM public.bookings b
      JOIN public.rfqs r ON r.id = b.rfq_id
      JOIN public.vendor_categories vc ON vc.id = r.category_id
      WHERE b.event_id = v_event.id
        AND b.status <> 'cancelled'
      ORDER BY b.id ASC
    LOOP
      IF v_bk.status IN ('pending_advance', 'confirmed', 'in_delivery') THEN
        v_bk_days := v_bk.service_date - v_today_dhaka;
        v_bk_ms_arr := '[]'::jsonb;
        v_bk_refund := 0.00;
        v_bk_retained := 0.00;
        v_bk_ret_comm := 0.00;
        v_bk_ret_net := 0.00;
        v_bk_released := 0.00;

        FOR v_ms IN
          SELECT em.*
          FROM public.escrow_milestones em
          WHERE em.booking_id = v_bk.id
            AND em.track = 'company_to_vendor'
          ORDER BY em.sequence_order ASC, em.id ASC
        LOOP
          IF v_ms.status IN ('release_requested', 'approved_for_release') THEN
            v_has_pending_release := true;
          END IF;
          IF v_ms.status = 'disputed' THEN
            v_has_disputed := true;
          END IF;

          IF v_ms.status = 'funded' THEN
            v_pct := public.cancellation_refund_pct(
              v_bk_days,
              (v_ms.milestone_type = 'advance'),
              true
            );
            v_ref_amt := round(v_ms.gross_amount * v_pct / 100.0, 2);
            v_ret_amt := v_ms.gross_amount - v_ref_amt;
            v_ret_comm := round(v_ret_amt * v_ms.commission_rate_pct / 100.0, 2);
            v_ret_net := v_ret_amt - v_ret_comm;

            v_bk_refund := v_bk_refund + v_ref_amt;
            v_bk_retained := v_bk_retained + v_ret_amt;
            v_bk_ret_comm := v_bk_ret_comm + v_ret_comm;
            v_bk_ret_net := v_bk_ret_net + v_ret_net;
          ELSIF v_ms.status = 'released' THEN
            v_pct := 0.00;
            v_ref_amt := 0.00;
            v_ret_amt := 0.00;
            v_ret_comm := 0.00;
            v_ret_net := 0.00;
            v_bk_released := v_bk_released + v_ms.gross_amount;
          ELSE
            v_pct := 0.00;
            v_ref_amt := 0.00;
            v_ret_amt := 0.00;
            v_ret_comm := 0.00;
            v_ret_net := 0.00;
          END IF;

          v_bk_ms_arr := v_bk_ms_arr || jsonb_build_array(
            jsonb_build_object(
              'id', v_ms.id,
              'status', v_ms.status::text,
              'refund_pct', v_pct,
              'refunded_amount', v_ref_amt,
              'retained_amount', v_ret_amt
            )
          );
        END LOOP;

        v_cascade_bookings := v_cascade_bookings || jsonb_build_array(
          jsonb_build_object(
            'booking_id', v_bk.id,
            'booking_reference', CASE WHEN p_target_type = 'company_withdrawal' THEN v_bk.booking_reference ELSE NULL END,
            'category_name_en', v_bk.category_name_en,
            'category_name_bn', v_bk.category_name_bn,
            'status', v_bk.status::text,
            'service_date', v_bk.service_date,
            'days_before', v_bk_days,
            'tier', public._cancellation_tier_key(v_bk_days, true, true),
            'advance_refund_pct', public.cancellation_refund_pct(v_bk_days, true, true),
            'total_refund', CASE WHEN p_target_type = 'company_withdrawal' THEN v_bk_refund ELSE NULL END,
            'total_retained', CASE WHEN p_target_type = 'company_withdrawal' THEN v_bk_retained ELSE NULL END,
            'total_retained_net_payout', CASE WHEN p_target_type = 'company_withdrawal' THEN v_bk_ret_net ELSE NULL END,
            'released_total', CASE WHEN p_target_type = 'company_withdrawal' THEN v_bk_released ELSE NULL END,
            'hash_signature', v_bk_ms_arr
          )
        );
      ELSIF v_bk.status IN ('delivered', 'completed') THEN
        v_untouched_bookings := v_untouched_bookings || jsonb_build_array(
          jsonb_build_object(
            'booking_id', v_bk.id,
            'booking_reference', CASE WHEN p_target_type = 'company_withdrawal' THEN v_bk.booking_reference ELSE NULL END,
            'category_name_en', v_bk.category_name_en,
            'category_name_bn', v_bk.category_name_bn,
            'status', v_bk.status::text,
            'service_date', v_bk.service_date
          )
        );
      END IF;
    END LOOP;

  ELSE
    -- Booking target
    SELECT *
    INTO v_booking
    FROM public.bookings
    WHERE id = p_target_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Booking not found' USING ERRCODE = 'P0002';
    END IF;

    IF p_role = 'company' THEN
      SELECT * INTO v_comp
      FROM public.companies
      WHERE owner_id = p_uid AND deleted_at IS NULL
      LIMIT 1;
      IF NOT FOUND OR v_booking.company_id <> v_comp.id THEN
        RAISE EXCEPTION 'FORBIDDEN: Only a booking party can preview cancellation'
          USING ERRCODE = '42501';
      END IF;
      v_is_payer_cancel := true;
      v_will_record_strike := false;
    ELSIF p_role = 'vendor' THEN
      SELECT * INTO v_vnd
      FROM public.vendors
      WHERE owner_id = p_uid AND deleted_at IS NULL
      LIMIT 1;
      IF NOT FOUND OR v_booking.vendor_id <> v_vnd.id THEN
        RAISE EXCEPTION 'FORBIDDEN: Only a booking party can preview cancellation'
          USING ERRCODE = '42501';
      END IF;
      v_is_payer_cancel := false;
      v_will_record_strike := v_booking.status IN ('confirmed', 'in_delivery');
    ELSE
      RAISE EXCEPTION 'FORBIDDEN: Only company or vendor accounts can preview booking cancellation'
        USING ERRCODE = '42501';
    END IF;

    v_status_text := v_booking.status::text;
    v_target_date := v_booking.service_date;
    v_days_before := v_target_date - v_today_dhaka;

    IF p_role = 'company' THEN
      IF v_booking.status = 'pending_advance' THEN
        NULL;
      ELSIF v_booking.status = 'confirmed' THEN
        IF v_days_before < 1 THEN
          v_blocked_reasons := array_append(v_blocked_reasons, 'on_or_after_target_date');
        END IF;
      ELSE
        v_blocked_reasons := array_append(v_blocked_reasons, 'invalid_status');
      END IF;
    ELSE
      IF v_booking.status NOT IN ('pending_advance', 'confirmed', 'in_delivery') THEN
        v_blocked_reasons := array_append(v_blocked_reasons, 'invalid_status');
      END IF;
    END IF;

    FOR v_ms IN
      SELECT em.*
      FROM public.escrow_milestones em
      WHERE em.booking_id = v_booking.id
        AND em.track = 'company_to_vendor'
      ORDER BY em.sequence_order ASC, em.id ASC
    LOOP
      IF v_ms.status IN ('release_requested', 'approved_for_release') THEN
        v_has_pending_release := true;
      END IF;
      IF v_ms.status = 'disputed' THEN
        v_has_disputed := true;
      END IF;

      IF v_ms.status = 'funded' THEN
        v_pct := public.cancellation_refund_pct(
          v_days_before,
          (v_ms.milestone_type = 'advance'),
          v_is_payer_cancel
        );
        v_ref_amt := round(v_ms.gross_amount * v_pct / 100.0, 2);
        v_ret_amt := v_ms.gross_amount - v_ref_amt;
        v_ret_comm := round(v_ret_amt * v_ms.commission_rate_pct / 100.0, 2);
        v_ret_net := v_ret_amt - v_ret_comm;

        v_total_refund := v_total_refund + v_ref_amt;
        v_total_retained := v_total_retained + v_ret_amt;
        v_total_retained_comm := v_total_retained_comm + v_ret_comm;
        v_total_retained_net := v_total_retained_net + v_ret_net;
      ELSIF v_ms.status = 'pending' THEN
        v_pct := 0.00;
        v_ref_amt := 0.00;
        v_ret_amt := 0.00;
        v_ret_comm := 0.00;
        v_ret_net := 0.00;
        v_total_pending_cancelled := v_total_pending_cancelled + 1;
      ELSIF v_ms.status = 'released' THEN
        v_pct := 0.00;
        v_ref_amt := 0.00;
        v_ret_amt := 0.00;
        v_ret_comm := 0.00;
        v_ret_net := 0.00;
        v_released_total := v_released_total + v_ms.gross_amount;
      ELSE
        v_pct := 0.00;
        v_ref_amt := 0.00;
        v_ret_amt := 0.00;
        v_ret_comm := 0.00;
        v_ret_net := 0.00;
      END IF;

      v_milestones := v_milestones || jsonb_build_array(
        jsonb_build_object(
          'id', v_ms.id,
          'sequence_order', v_ms.sequence_order,
          'milestone_type', v_ms.milestone_type::text,
          'title', v_ms.title,
          'status', v_ms.status::text,
          'gross_amount', v_ms.gross_amount,
          'commission_rate_pct', v_ms.commission_rate_pct,
          'refund_pct', v_pct,
          'refunded_amount', v_ref_amt,
          'retained_amount', v_ret_amt,
          'retained_commission_amount', v_ret_comm,
          'retained_net_payout_amount', v_ret_net
        )
      );
    END LOOP;
  END IF;

  IF v_has_pending_release THEN
    v_blocked_reasons := array_append(v_blocked_reasons, 'pending_release');
  END IF;
  IF v_has_disputed THEN
    v_blocked_reasons := array_append(v_blocked_reasons, 'disputed_milestone');
  END IF;

  v_hash_payload := jsonb_build_object(
    't', p_target_type,
    'id', p_target_id,
    'd', v_today_dhaka::text,
    'td', v_target_date::text,
    'db', v_days_before,
    's', v_status_text,
    'pc', v_is_payer_cancel,
    'rm', v_refund_mode,
    'pm', v_payout_mode,
    'rf', v_total_refund,
    'rt', v_total_retained,
    'rc', v_total_retained_comm,
    'rn', v_total_retained_net,
    'rl', v_released_total,
    'ms', v_milestones,
    'cb', v_cascade_bookings,
    'ub', v_untouched_bookings,
    'rfq', v_open_rfqs_count,
    'br', v_blocked_reasons
  )::text;

  v_preview_hash := encode(sha256(convert_to(v_hash_payload, 'UTF8')), 'hex');

  -- Strip internal hash_signature from client-returned cascade entries
  SELECT COALESCE(
    jsonb_agg(elem - 'hash_signature'),
    '[]'::jsonb
  )
  INTO v_cascade_bookings
  FROM jsonb_array_elements(v_cascade_bookings) AS elem;

  RETURN jsonb_build_object(
    'target_type', p_target_type,
    'target_id', p_target_id,
    'status', v_status_text,
    'today_dhaka', v_today_dhaka,
    'target_date', v_target_date,
    'days_before', v_days_before,
    'is_payer_cancel', v_is_payer_cancel,
    'tier', public._cancellation_tier_key(v_days_before, true, v_is_payer_cancel),
    'advance_refund_pct', public.cancellation_refund_pct(v_days_before, true, v_is_payer_cancel),
    'can_cancel', (array_length(v_blocked_reasons, 1) IS NULL),
    'blocked_reasons', to_jsonb(v_blocked_reasons),
    'will_record_strike', v_will_record_strike,
    'refund_mode', v_refund_mode,
    'payout_mode', v_payout_mode,
    'milestones', v_milestones,
    'cascade_bookings', v_cascade_bookings,
    'untouched_bookings', v_untouched_bookings,
    'open_rfqs_count', v_open_rfqs_count,
    'pending_milestones_to_cancel', v_total_pending_cancelled,
    'already_released_total', v_released_total,
    'total_refund_to_payer', v_total_refund,
    'total_retained', v_total_retained,
    'total_retained_commission', v_total_retained_comm,
    'total_retained_net_payout', v_total_retained_net,
    'preview_hash', v_preview_hash
  );
END;
$$;

REVOKE ALL ON FUNCTION public._compute_cancellation_preview(text, uuid, uuid, public.user_role) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._compute_cancellation_preview(text, uuid, uuid, public.user_role) TO service_role;

CREATE OR REPLACE FUNCTION public._close_live_payment_sessions_for_milestones(
  p_milestone_ids uuid[]
)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_closed int := 0;
BEGIN
  IF p_milestone_ids IS NULL OR array_length(p_milestone_ids, 1) IS NULL THEN
    RETURN 0;
  END IF;

  -- SKIP LOCKED prevents AB-BA deadlock against complete_payment() which locks payments -> contract
  WITH locked_sessions AS (
    SELECT p.id
    FROM public.payments p
    WHERE p.milestone_id = ANY (p_milestone_ids)
      AND p.purpose IN ('host_escrow', 'vendor_escrow')
      AND p.status IN ('initiated', 'processing')
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.payments p
  SET
    status = 'cancelled'::public.payment_status,
    failure_reason = 'contract_cancelled'
  FROM locked_sessions ls
  WHERE p.id = ls.id;

  GET DIAGNOSTICS v_closed = ROW_COUNT;
  RETURN v_closed;
END;
$$;

REVOKE ALL ON FUNCTION public._close_live_payment_sessions_for_milestones(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._close_live_payment_sessions_for_milestones(uuid[]) TO service_role;

CREATE OR REPLACE FUNCTION public._settle_single_refund_payment(
  p_payment_id uuid,
  p_mode text,
  p_reference text DEFAULT NULL,
  p_note text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_refund public.payments%ROWTYPE;
  v_orig_id uuid;
  v_orig public.payments%ROWTYPE;
  v_settled_sum numeric(12, 2);
  v_now timestamptz := now();
  v_new_meta jsonb;
  v_ref text := NULLIF(btrim(COALESCE(p_reference, '')), '');
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
BEGIN
  SELECT *
  INTO v_refund
  FROM public.payments
  WHERE id = p_payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_refund.purpose <> 'refund' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Payment is not a refund row' USING ERRCODE = '22023';
  END IF;

  IF v_refund.status = 'succeeded' THEN
    RETURN false;
  END IF;

  IF v_refund.status <> 'initiated' THEN
    RETURN false;
  END IF;

  v_new_meta := COALESCE(v_refund.metadata, '{}'::jsonb) || jsonb_build_object(
    'direction', 'out',
    'mode', p_mode
  );
  IF v_ref IS NOT NULL THEN
    v_new_meta := v_new_meta || jsonb_build_object('bank_reference', v_ref);
  END IF;
  IF v_note IS NOT NULL THEN
    v_new_meta := v_new_meta || jsonb_build_object('admin_note', v_note);
  END IF;

  UPDATE public.payments
  SET
    status = 'succeeded'::public.payment_status,
    paid_at = v_now,
    metadata = v_new_meta
  WHERE id = v_refund.id;

  -- Mark linked milestone refunded if it is still pending/cancelled (e.g. S11a late conflict)
  IF v_refund.milestone_id IS NOT NULL THEN
    UPDATE public.escrow_milestones
    SET
      status = 'refunded'::public.milestone_status,
      refunded_amount = CASE
        WHEN refunded_amount = 0 AND retained_amount = 0 THEN LEAST(gross_amount, v_refund.amount)
        ELSE refunded_amount
      END,
      retained_amount = CASE
        WHEN refunded_amount = 0 AND retained_amount = 0 THEN GREATEST(0.00, gross_amount - LEAST(gross_amount, v_refund.amount))
        ELSE retained_amount
      END,
      retained_commission_amount = CASE
        WHEN refunded_amount = 0 AND retained_amount = 0 THEN round(GREATEST(0.00, gross_amount - LEAST(gross_amount, v_refund.amount)) * commission_rate_pct / 100.0, 2)
        ELSE retained_commission_amount
      END,
      retained_net_payout_amount = CASE
        WHEN refunded_amount = 0 AND retained_amount = 0 THEN
          GREATEST(0.00, gross_amount - LEAST(gross_amount, v_refund.amount))
          - round(GREATEST(0.00, gross_amount - LEAST(gross_amount, v_refund.amount)) * commission_rate_pct / 100.0, 2)
        ELSE retained_net_payout_amount
      END
    WHERE id = v_refund.milestone_id
      AND status IN ('pending', 'cancelled');
  END IF;

  -- D4: Mark original payment 'refunded' ONLY when total settled refunds equal its full amount
  IF NULLIF(v_refund.metadata ->> 'original_payment_id', '') IS NOT NULL THEN
    BEGIN
      v_orig_id := (v_refund.metadata ->> 'original_payment_id')::uuid;
      SELECT * INTO v_orig
      FROM public.payments
      WHERE id = v_orig_id
      FOR UPDATE;

      IF FOUND AND v_orig.status = 'succeeded' THEN
        SELECT COALESCE(SUM(p.amount), 0.00)
        INTO v_settled_sum
        FROM public.payments p
        WHERE p.purpose = 'refund'
          AND p.status = 'succeeded'
          AND (p.metadata ->> 'original_payment_id') = v_orig.id::text;

        IF v_settled_sum >= v_orig.amount THEN
          UPDATE public.payments
          SET status = 'refunded'::public.payment_status
          WHERE id = v_orig.id;
        END IF;
      END IF;
    EXCEPTION
      WHEN invalid_text_representation THEN
        NULL;
    END;
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public._settle_single_refund_payment(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._settle_single_refund_payment(uuid, text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public._apply_contract_milestone_cancellation(
  p_milestone_ids uuid[],
  p_days_before int,
  p_is_payer_cancel boolean,
  p_cancellation_ref uuid,
  p_reason_class text,
  p_target_type text,
  p_now timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ms public.escrow_milestones%ROWTYPE;
  v_orig_payment public.payments%ROWTYPE;
  v_payout_mode text := public.get_payout_mode();
  v_pct numeric(5, 2);
  v_ref_amt numeric(12, 2);
  v_ret_amt numeric(12, 2);
  v_ret_comm numeric(12, 2);
  v_ret_net numeric(12, 2);
  v_refund_id uuid;
  v_payout_id uuid;
  v_ref text;
  v_attempts int;
  v_new_refund_ids uuid[] := ARRAY[]::uuid[];
  v_total_refund numeric(12, 2) := 0.00;
  v_total_retained numeric(12, 2) := 0.00;
  v_total_retained_comm numeric(12, 2) := 0.00;
  v_total_retained_net numeric(12, 2) := 0.00;
BEGIN
  IF p_milestone_ids IS NULL OR array_length(p_milestone_ids, 1) IS NULL THEN
    RETURN jsonb_build_object(
      'refund_payment_ids', to_jsonb(v_new_refund_ids),
      'total_refund', 0.00,
      'total_retained', 0.00,
      'total_retained_comm', 0.00,
      'total_retained_net', 0.00
    );
  END IF;

  FOR v_ms IN
    SELECT *
    FROM public.escrow_milestones
    WHERE id = ANY (p_milestone_ids)
    ORDER BY id ASC
  LOOP
    IF v_ms.status = 'pending' THEN
      UPDATE public.escrow_milestones
      SET
        status = 'cancelled'::public.milestone_status,
        cancelled_at = p_now,
        cancellation_ref = p_cancellation_ref
      WHERE id = v_ms.id;

    ELSIF v_ms.status = 'funded' THEN
      v_pct := public.cancellation_refund_pct(
        p_days_before,
        (v_ms.milestone_type = 'advance'),
        p_is_payer_cancel
      );
      v_ref_amt := round(v_ms.gross_amount * v_pct / 100.0, 2);
      v_ret_amt := v_ms.gross_amount - v_ref_amt;
      v_ret_comm := round(v_ret_amt * v_ms.commission_rate_pct / 100.0, 2);
      v_ret_net := v_ret_amt - v_ret_comm;

      v_total_refund := v_total_refund + v_ref_amt;
      v_total_retained := v_total_retained + v_ret_amt;
      v_total_retained_comm := v_total_retained_comm + v_ret_comm;
      v_total_retained_net := v_total_retained_net + v_ret_net;

      v_orig_payment := NULL;
      IF v_ms.funded_payment_id IS NOT NULL THEN
        SELECT * INTO v_orig_payment
        FROM public.payments
        WHERE id = v_ms.funded_payment_id;
      END IF;

      -- Retention payout for payer cancellations with retained_net_payout_amount > 0
      v_payout_id := NULL;
      IF p_is_payer_cancel AND v_ret_net > 0 THEN
        v_attempts := 0;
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
              'payout'::public.payment_purpose,
              'manual_bank'::public.payment_gateway,
              v_ms.id,
              v_ret_net,
              'BDT',
              CASE
                WHEN v_payout_mode = 'sandbox_auto' THEN 'succeeded'::public.payment_status
                ELSE 'initiated'::public.payment_status
              END,
              CASE WHEN v_payout_mode = 'sandbox_auto' THEN p_now ELSE NULL END,
              jsonb_build_object(
                'direction', 'out',
                'kind', 'cancellation_fee',
                'mode', CASE WHEN v_payout_mode = 'sandbox_auto' THEN 'sandbox_simulated' ELSE 'admin_manual' END,
                'track', v_ms.track::text,
                'milestone_type', v_ms.milestone_type::text,
                'sequence_order', v_ms.sequence_order,
                'milestone_title', v_ms.title,
                'event_id', v_ms.event_id,
                'booking_id', v_ms.booking_id,
                'gross_amount', v_ret_amt,
                'commission_rate_pct', v_ms.commission_rate_pct,
                'commission_amount', v_ret_comm,
                'net_payout_amount', v_ret_net,
                'cancellation_ref', p_cancellation_ref,
                'reason_class', p_reason_class
              )
            )
            RETURNING id INTO v_payout_id;
            EXIT;
          EXCEPTION
            WHEN unique_violation THEN
              IF v_attempts >= 5 THEN
                RAISE;
              END IF;
          END;
        END LOOP;
      END IF;

      UPDATE public.escrow_milestones
      SET
        status = 'refunded'::public.milestone_status,
        refunded_amount = v_ref_amt,
        retained_amount = v_ret_amt,
        retained_commission_amount = v_ret_comm,
        retained_net_payout_amount = v_ret_net,
        cancelled_at = p_now,
        cancellation_ref = p_cancellation_ref,
        payout_payment_id = COALESCE(v_payout_id, payout_payment_id)
      WHERE id = v_ms.id;

      -- Refund obligation row for refunded_amount > 0
      IF v_ref_amt > 0 THEN
        v_attempts := 0;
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
              v_ms.payer_id,
              NULL,
              'refund'::public.payment_purpose,
              COALESCE(v_orig_payment.gateway, 'sslcommerz'::public.payment_gateway),
              v_ms.id,
              v_ref_amt,
              'BDT',
              'initiated'::public.payment_status,
              jsonb_build_object(
                'direction', 'out',
                'kind', 'cancellation',
                'original_payment_id', v_orig_payment.id,
                'original_payment_reference', v_orig_payment.payment_reference,
                'milestone_id', v_ms.id,
                'milestone_title', v_ms.title,
                'event_id', v_ms.event_id,
                'booking_id', v_ms.booking_id,
                'target_type', p_target_type,
                'target_id', p_cancellation_ref,
                'reason_class', p_reason_class,
                'refund_pct', v_pct
              )
            )
            RETURNING id INTO v_refund_id;
            v_new_refund_ids := array_append(v_new_refund_ids, v_refund_id);
            EXIT;
          EXCEPTION
            WHEN unique_violation THEN
              IF v_attempts >= 5 THEN
                RAISE;
              END IF;
          END;
        END LOOP;
      END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'refund_payment_ids', to_jsonb(v_new_refund_ids),
    'total_refund', v_total_refund,
    'total_retained', v_total_retained,
    'total_retained_comm', v_total_retained_comm,
    'total_retained_net', v_total_retained_net
  );
END;
$$;

REVOKE ALL ON FUNCTION public._apply_contract_milestone_cancellation(uuid[], int, boolean, uuid, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._apply_contract_milestone_cancellation(uuid[], int, boolean, uuid, text, text, timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public._record_provider_strike(
  p_provider_type text,
  p_provider_id uuid,
  p_owner_profile_id uuid,
  p_source text,
  p_booking_id uuid,
  p_event_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_strike_id uuid;
  v_count_90d int := 0;
  v_provider_name text;
  v_admin_id uuid;
  v_already_notified boolean := false;
  v_inserted boolean := false;
BEGIN
  PERFORM pg_advisory_xact_lock(
    hashtext('provider_strike:' || p_provider_type || ':' || p_provider_id::text)
  );

  INSERT INTO public.provider_strikes (
    provider_type,
    provider_id,
    owner_profile_id,
    source,
    booking_id,
    event_id,
    reason
  )
  VALUES (
    p_provider_type,
    p_provider_id,
    p_owner_profile_id,
    p_source,
    p_booking_id,
    p_event_id,
    p_reason
  )
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_strike_id;

  v_inserted := (v_strike_id IS NOT NULL);

  SELECT count(*)::int
  INTO v_count_90d
  FROM public.provider_strikes ps
  WHERE ps.provider_type = p_provider_type
    AND ps.provider_id = p_provider_id
    AND ps.created_at >= now() - interval '90 days';

  IF v_count_90d >= 3 THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.notifications n
      WHERE n.type = 'strike_threshold'::text::public.notification_type
        AND n.entity_type = p_provider_type
        AND n.entity_id = p_provider_id
        AND n.created_at >= now() - interval '90 days'
    ) INTO v_already_notified;

    IF NOT v_already_notified THEN
      IF p_provider_type = 'company' THEN
        SELECT company_name INTO v_provider_name
        FROM public.companies WHERE id = p_provider_id;
      ELSE
        SELECT business_name INTO v_provider_name
        FROM public.vendors WHERE id = p_provider_id;
      END IF;

      FOR v_admin_id IN
        SELECT p.id
        FROM public.profiles p
        WHERE p.role = 'admin'
          AND p.is_active = true
          AND p.deleted_at IS NULL
      LOOP
        BEGIN
          PERFORM public.create_notification(
            v_admin_id,
            'strike_threshold'::text::public.notification_type,
            'Provider reached 3 strikes in 90 days',
            COALESCE(v_provider_name, p_provider_type) || ' has ' || v_count_90d::text || ' strikes in the last 90 days and requires manual review.',
            '/admin/dashboard',
            p_provider_type,
            p_provider_id,
            jsonb_build_object(
              'providerType', p_provider_type,
              'providerName', COALESCE(v_provider_name, p_provider_type),
              'strikeCount', v_count_90d
            )
          );
        EXCEPTION
          WHEN OTHERS THEN
            PERFORM public._record_notification_trigger_failure();
        END;
      END LOOP;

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
        p_owner_profile_id,
        p_provider_type,
        'strike_threshold_reached',
        p_provider_type,
        p_provider_id,
        NULL,
        jsonb_build_object(
          'strikes_last_90d', v_count_90d,
          'source', p_source
        )
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'inserted', v_inserted,
    'strike_id', v_strike_id,
    'strikes_last_90d', v_count_90d
  );
END;
$$;

REVOKE ALL ON FUNCTION public._record_provider_strike(text, uuid, uuid, text, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._record_provider_strike(text, uuid, uuid, text, uuid, uuid, text) TO service_role;

-- 8. CLIENT-CALLABLE preview_cancellation (D5)
CREATE OR REPLACE FUNCTION public.preview_cancellation(
  p_target_type text,
  p_target_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role NOT IN ('host', 'company', 'vendor') THEN
    RAISE EXCEPTION 'FORBIDDEN: Active account required' USING ERRCODE = '42501';
  END IF;

  RETURN public._compute_cancellation_preview(p_target_type, p_target_id, v_uid, v_role);
END;
$$;

REVOKE ALL ON FUNCTION public.preview_cancellation(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.preview_cancellation(text, uuid) TO authenticated;

-- 9. EXTENDED cancel_event (DROP old 2-arg overload cleanly) (D2, D5)
DROP FUNCTION IF EXISTS public.cancel_event(uuid, text);

CREATE OR REPLACE FUNCTION public.cancel_event(
  p_event_id uuid,
  p_reason text,
  p_expected_hash text DEFAULT NULL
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
  v_now timestamptz := now();
  v_today_dhaka date := (v_now AT TIME ZONE 'Asia/Dhaka')::date;
  v_refund_mode text := public.get_refund_mode();
  v_preview jsonb;
  v_ms_ids uuid[];
  v_bk record;
  v_bk_ms_ids uuid[];
  v_bk_res jsonb;
  v_t1_res jsonb;
  v_refund_id uuid;
  v_all_new_refunds uuid[] := ARRAY[]::uuid[];
  v_rfq_id uuid;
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

  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Event ID is required' USING ERRCODE = '22023';
  END IF;

  -- Lock order: event -> bookings (by id) -> milestones (by id)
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

  -- Pre-award S3/S4 behavior unchanged
  IF v_event.status IN ('draft', 'published', 'bidding_closed') THEN
    IF v_reason IS NULL OR char_length(v_reason) < 10 OR char_length(v_reason) > 1000 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Cancellation reason must be between 10 and 1000 characters'
        USING ERRCODE = '22023';
    END IF;
    v_reason := public.redact_contact_info(v_reason);

    UPDATE public.events
    SET
      status = 'cancelled',
      cancellation_reason = v_reason,
      cancelled_by = v_uid,
      cancelled_at = v_now
    WHERE id = p_event_id;

    UPDATE public.bids
    SET status = 'expired'
    WHERE event_id = p_event_id
      AND status IN ('submitted', 'shortlisted');

    RETURN 'cancelled'::public.event_status;
  END IF;

  IF v_event.status NOT IN ('awarded', 'in_progress') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Event cannot be cancelled from its current status'
      USING ERRCODE = '22023';
  END IF;

  IF v_reason IS NULL OR char_length(v_reason) < 10 OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Cancellation reason must be between 10 and 500 characters'
      USING ERRCODE = '22023';
  END IF;
  v_reason := public.redact_contact_info(v_reason);
  IF char_length(v_reason) < 10 OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Cancellation reason must be between 10 and 500 characters after contact redaction'
      USING ERRCODE = '22023';
  END IF;

  -- Lock winning bid, bookings (by id), and milestones (by id)
  IF v_event.winning_bid_id IS NOT NULL THEN
    PERFORM 1 FROM public.bids WHERE id = v_event.winning_bid_id FOR UPDATE;
  END IF;
  PERFORM 1 FROM public.bookings WHERE event_id = v_event.id ORDER BY id ASC FOR UPDATE;
  PERFORM 1 FROM public.escrow_milestones WHERE event_id = v_event.id ORDER BY id ASC FOR UPDATE;

  IF v_event.event_date <= v_today_dhaka THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Cannot cancel on or after the event date; please use the dispute path (Slice S12)'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.escrow_milestones em
    WHERE em.event_id = v_event.id
      AND em.status IN ('release_requested', 'approved_for_release', 'disputed')
      AND (
        em.track = 'host_to_company'
        OR em.booking_id IN (
          SELECT b.id FROM public.bookings b
          WHERE b.event_id = v_event.id
            AND b.status IN ('pending_advance', 'confirmed', 'in_delivery')
        )
      )
  ) THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Approve or resolve the pending release first'
      USING ERRCODE = '22023';
  END IF;

  v_preview := public._compute_cancellation_preview('event', v_event.id, v_uid, v_role);
  IF p_expected_hash IS NULL OR btrim(p_expected_hash) = '' OR (v_preview ->> 'preview_hash') IS DISTINCT FROM btrim(p_expected_hash) THEN
    RAISE EXCEPTION 'PREVIEW_CHANGED: Cancellation preview is out of date; please review the updated amounts'
      USING ERRCODE = 'P0001';
  END IF;

  -- Close live payment sessions on Track 1 and cascaded Track 2 milestones
  SELECT COALESCE(array_agg(em.id ORDER BY em.id ASC), ARRAY[]::uuid[])
  INTO v_ms_ids
  FROM public.escrow_milestones em
  WHERE em.event_id = v_event.id
    AND (
      em.track = 'host_to_company'
      OR em.booking_id IN (
        SELECT b.id FROM public.bookings b
        WHERE b.event_id = v_event.id
          AND b.status IN ('pending_advance', 'confirmed', 'in_delivery')
      )
    );
  PERFORM public._close_live_payment_sessions_for_milestones(v_ms_ids);

  -- Cancel open RFQs & reject active quotations (S9 trigger locks RFQ chats)
  FOR v_rfq_id IN
    SELECT r.id FROM public.rfqs r
    WHERE r.event_id = v_event.id
      AND r.status IN ('sent', 'quoted', 'negotiating')
    ORDER BY r.id ASC
    FOR UPDATE
  LOOP
    UPDATE public.quotations
    SET status = 'rejected'::public.quotation_status
    WHERE rfq_id = v_rfq_id
      AND status IN ('submitted', 'countered_by_company', 'revised_by_vendor');

    UPDATE public.rfqs
    SET status = 'cancelled'::public.rfq_status
    WHERE id = v_rfq_id;
  END LOOP;

  -- Cascade non-terminal bookings (company as payer tier on each booking's service_date; zero strikes)
  FOR v_bk IN
    SELECT b.id, b.status, b.service_date
    FROM public.bookings b
    WHERE b.event_id = v_event.id
      AND b.status IN ('pending_advance', 'confirmed', 'in_delivery')
    ORDER BY b.id ASC
  LOOP
    SELECT COALESCE(array_agg(em.id ORDER BY em.id ASC), ARRAY[]::uuid[])
    INTO v_bk_ms_ids
    FROM public.escrow_milestones em
    WHERE em.booking_id = v_bk.id
      AND em.track = 'company_to_vendor';

    v_bk_res := public._apply_contract_milestone_cancellation(
      v_bk_ms_ids,
      (v_bk.service_date - v_today_dhaka),
      true,
      v_bk.id,
      'event_cancelled_cascade',
      'booking',
      v_now
    );

    FOR v_refund_id IN
      SELECT value::uuid FROM jsonb_array_elements_text(COALESCE(v_bk_res -> 'refund_payment_ids', '[]'::jsonb))
    LOOP
      v_all_new_refunds := array_append(v_all_new_refunds, v_refund_id);
    END LOOP;

    IF v_bk.status IN ('confirmed', 'in_delivery') THEN
      PERFORM public.release_booking_dates(v_bk.id);
    END IF;

    UPDATE public.bookings
    SET
      status = 'cancelled'::public.booking_status,
      cancelled_by = v_uid,
      cancelled_at = v_now,
      cancellation_reason = left('Event cancelled: ' || v_reason, 500)
    WHERE id = v_bk.id;
  END LOOP;

  -- Track 1 milestones updated BEFORE event row so AFTER UPDATE trigger reads exact amounts
  SELECT COALESCE(array_agg(em.id ORDER BY em.id ASC), ARRAY[]::uuid[])
  INTO v_ms_ids
  FROM public.escrow_milestones em
  WHERE em.event_id = v_event.id
    AND em.track = 'host_to_company';

  v_t1_res := public._apply_contract_milestone_cancellation(
    v_ms_ids,
    (v_event.event_date - v_today_dhaka),
    true,
    v_event.id,
    'host_cancelled',
    'event',
    v_now
  );

  FOR v_refund_id IN
    SELECT value::uuid FROM jsonb_array_elements_text(COALESCE(v_t1_res -> 'refund_payment_ids', '[]'::jsonb))
  LOOP
    v_all_new_refunds := array_append(v_all_new_refunds, v_refund_id);
  END LOOP;

  UPDATE public.events
  SET
    status = 'cancelled'::public.event_status,
    cancellation_reason = v_reason,
    cancelled_by = v_uid,
    cancelled_at = v_now
  WHERE id = v_event.id;

  -- Settle newly created refund obligations immediately in sandbox_auto mode
  IF v_refund_mode = 'sandbox_auto' THEN
    FOREACH v_refund_id IN ARRAY v_all_new_refunds
    LOOP
      PERFORM public._settle_single_refund_payment(v_refund_id, 'sandbox_simulated', NULL, NULL);
    END LOOP;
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
    v_uid,
    'host',
    'cancel_event',
    'event',
    v_event.id,
    jsonb_build_object('status', v_event.status),
    jsonb_build_object(
      'status', 'cancelled',
      'cancellation_reason', v_reason,
      'days_before', (v_event.event_date - v_today_dhaka),
      'refund_total', v_t1_res -> 'total_refund',
      'retained_total', v_t1_res -> 'total_retained',
      'retained_commission', v_t1_res -> 'total_retained_comm',
      'retained_net_payout', v_t1_res -> 'total_retained_net',
      'refund_mode', v_refund_mode
    )
  );

  RETURN 'cancelled'::public.event_status;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_event(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_event(uuid, text, text) TO authenticated;

-- 10. company_withdraw_from_event (D2, D5, D6)
CREATE OR REPLACE FUNCTION public.company_withdraw_from_event(
  p_event_id uuid,
  p_reason text,
  p_expected_hash text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_comp public.companies%ROWTYPE;
  v_event public.events%ROWTYPE;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_now timestamptz := now();
  v_today_dhaka date := (v_now AT TIME ZONE 'Asia/Dhaka')::date;
  v_refund_mode text := public.get_refund_mode();
  v_preview jsonb;
  v_ms_ids uuid[];
  v_bk record;
  v_bk_ms_ids uuid[];
  v_bk_res jsonb;
  v_t1_res jsonb;
  v_refund_id uuid;
  v_all_new_refunds uuid[] := ARRAY[]::uuid[];
  v_rfq_id uuid;
  v_convo_id uuid;
  v_strike_res jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL;

  IF NOT FOUND OR v_role <> 'company' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active company accounts may withdraw from events'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_comp
  FROM public.companies
  WHERE owner_id = v_uid AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN: Company profile not found' USING ERRCODE = '42501';
  END IF;

  IF v_comp.verification_status = 'suspended' THEN
    RAISE EXCEPTION 'FORBIDDEN: Suspended companies cannot withdraw from events'
      USING ERRCODE = '42501';
  END IF;

  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Event ID is required' USING ERRCODE = '22023';
  END IF;

  IF v_reason IS NULL OR char_length(v_reason) < 10 OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Withdrawal reason must be between 10 and 500 characters'
      USING ERRCODE = '22023';
  END IF;
  v_reason := public.redact_contact_info(v_reason);
  IF char_length(v_reason) < 10 OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Withdrawal reason must be between 10 and 500 characters after contact redaction'
      USING ERRCODE = '22023';
  END IF;

  -- Lock order: event -> winning bid -> bookings (by id) -> milestones (by id)
  SELECT *
  INTO v_event
  FROM public.events
  WHERE id = p_event_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Event not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_event.awarded_company_id IS DISTINCT FROM v_comp.id THEN
    RAISE EXCEPTION 'FORBIDDEN: Your company is not the awarded company for this event'
      USING ERRCODE = '42501';
  END IF;

  IF v_event.status NOT IN ('awarded', 'in_progress') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Can only withdraw from awarded or in_progress events'
      USING ERRCODE = '22023';
  END IF;

  IF v_event.winning_bid_id IS NOT NULL THEN
    PERFORM 1 FROM public.bids WHERE id = v_event.winning_bid_id FOR UPDATE;
  END IF;
  PERFORM 1 FROM public.bookings WHERE event_id = v_event.id ORDER BY id ASC FOR UPDATE;
  PERFORM 1 FROM public.escrow_milestones WHERE event_id = v_event.id ORDER BY id ASC FOR UPDATE;

  IF v_event.event_date <= v_today_dhaka THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Cannot withdraw on or after the event date; please use the dispute path (Slice S12)'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.escrow_milestones em
    WHERE em.event_id = v_event.id
      AND em.status IN ('release_requested', 'approved_for_release', 'disputed')
      AND (
        em.track = 'host_to_company'
        OR em.booking_id IN (
          SELECT b.id FROM public.bookings b
          WHERE b.event_id = v_event.id
            AND b.status IN ('pending_advance', 'confirmed', 'in_delivery')
        )
      )
  ) THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Approve or resolve the pending release first'
      USING ERRCODE = '22023';
  END IF;

  v_preview := public._compute_cancellation_preview('company_withdrawal', v_event.id, v_uid, v_role);
  IF p_expected_hash IS NULL OR btrim(p_expected_hash) = '' OR (v_preview ->> 'preview_hash') IS DISTINCT FROM btrim(p_expected_hash) THEN
    RAISE EXCEPTION 'PREVIEW_CHANGED: Cancellation preview is out of date; please review the updated amounts'
      USING ERRCODE = 'P0001';
  END IF;

  -- Close live sessions
  SELECT COALESCE(array_agg(em.id ORDER BY em.id ASC), ARRAY[]::uuid[])
  INTO v_ms_ids
  FROM public.escrow_milestones em
  WHERE em.event_id = v_event.id
    AND (
      em.track = 'host_to_company'
      OR em.booking_id IN (
        SELECT b.id FROM public.bookings b
        WHERE b.event_id = v_event.id
          AND b.status IN ('pending_advance', 'confirmed', 'in_delivery')
      )
    );
  PERFORM public._close_live_payment_sessions_for_milestones(v_ms_ids);

  -- Cancel open RFQs
  FOR v_rfq_id IN
    SELECT r.id FROM public.rfqs r
    WHERE r.event_id = v_event.id
      AND r.status IN ('sent', 'quoted', 'negotiating')
    ORDER BY r.id ASC
    FOR UPDATE
  LOOP
    UPDATE public.quotations
    SET status = 'rejected'::public.quotation_status
    WHERE rfq_id = v_rfq_id
      AND status IN ('submitted', 'countered_by_company', 'revised_by_vendor');

    UPDATE public.rfqs
    SET status = 'cancelled'::public.rfq_status
    WHERE id = v_rfq_id;
  END LOOP;

  -- Cascade non-terminal bookings (company as payer tier)
  FOR v_bk IN
    SELECT b.id, b.status, b.service_date
    FROM public.bookings b
    WHERE b.event_id = v_event.id
      AND b.status IN ('pending_advance', 'confirmed', 'in_delivery')
    ORDER BY b.id ASC
  LOOP
    SELECT COALESCE(array_agg(em.id ORDER BY em.id ASC), ARRAY[]::uuid[])
    INTO v_bk_ms_ids
    FROM public.escrow_milestones em
    WHERE em.booking_id = v_bk.id
      AND em.track = 'company_to_vendor';

    v_bk_res := public._apply_contract_milestone_cancellation(
      v_bk_ms_ids,
      (v_bk.service_date - v_today_dhaka),
      true,
      v_bk.id,
      'company_withdrawal_cascade',
      'booking',
      v_now
    );

    FOR v_refund_id IN
      SELECT value::uuid FROM jsonb_array_elements_text(COALESCE(v_bk_res -> 'refund_payment_ids', '[]'::jsonb))
    LOOP
      v_all_new_refunds := array_append(v_all_new_refunds, v_refund_id);
    END LOOP;

    IF v_bk.status IN ('confirmed', 'in_delivery') THEN
      PERFORM public.release_booking_dates(v_bk.id);
    END IF;

    UPDATE public.bookings
    SET
      status = 'cancelled'::public.booking_status,
      cancelled_by = v_uid,
      cancelled_at = v_now,
      cancellation_reason = left('Company withdrew: ' || v_reason, 500)
    WHERE id = v_bk.id;
  END LOOP;

  -- Track 1: PAYEE cancellation (100% refund to host, 0 retention)
  SELECT COALESCE(array_agg(em.id ORDER BY em.id ASC), ARRAY[]::uuid[])
  INTO v_ms_ids
  FROM public.escrow_milestones em
  WHERE em.event_id = v_event.id
    AND em.track = 'host_to_company';

  v_t1_res := public._apply_contract_milestone_cancellation(
    v_ms_ids,
    (v_event.event_date - v_today_dhaka),
    false,
    v_event.id,
    'company_withdrawal',
    'company_withdrawal',
    v_now
  );

  FOR v_refund_id IN
    SELECT value::uuid FROM jsonb_array_elements_text(COALESCE(v_t1_res -> 'refund_payment_ids', '[]'::jsonb))
  LOOP
    v_all_new_refunds := array_append(v_all_new_refunds, v_refund_id);
  END LOOP;

  -- Append strike_recorded system message BEFORE locking host_company thread
  v_strike_res := public._record_provider_strike(
    'company',
    v_comp.id,
    v_uid,
    'event_withdrawal',
    NULL,
    v_event.id,
    v_reason
  );

  SELECT c.id INTO v_convo_id
  FROM public.conversations c
  WHERE c.type = 'host_company'
    AND c.event_id = v_event.id
    AND c.company_id = v_comp.id;

  IF v_convo_id IS NOT NULL THEN
    BEGIN
      PERFORM public.append_system_message(
        v_convo_id,
        'strike_recorded',
        jsonb_build_object(
          'providerName', v_comp.company_name,
          'eventTitle', v_event.title
        ),
        'A policy strike was recorded on ' || v_comp.company_name || ' for withdrawing after award.'
      );
    EXCEPTION
      WHEN OTHERS THEN
        PERFORM public._record_notification_trigger_failure();
    END;
  END IF;

  -- Mark accepted bid withdrawn (S9 bid trigger skips pre-award lock when OLD.status = 'accepted')
  IF v_event.winning_bid_id IS NOT NULL THEN
    UPDATE public.bids
    SET
      status = 'withdrawn'::public.bid_status,
      withdrawn_at = v_now
    WHERE id = v_event.winning_bid_id
      AND status = 'accepted';
  END IF;

  UPDATE public.events
  SET
    status = 'cancelled'::public.event_status,
    cancellation_reason = left('Company withdrew: ' || v_reason, 500),
    cancelled_by = v_uid,
    cancelled_at = v_now
  WHERE id = v_event.id;

  IF v_refund_mode = 'sandbox_auto' THEN
    FOREACH v_refund_id IN ARRAY v_all_new_refunds
    LOOP
      PERFORM public._settle_single_refund_payment(v_refund_id, 'sandbox_simulated', NULL, NULL);
    END LOOP;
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
    v_uid,
    'company',
    'company_withdraw',
    'event',
    v_event.id,
    jsonb_build_object('status', v_event.status),
    jsonb_build_object(
      'status', 'cancelled',
      'cancellation_reason', v_reason,
      'refund_total', v_t1_res -> 'total_refund',
      'retained_total', 0.00,
      'strike_recorded', true,
      'strikes_last_90d', v_strike_res -> 'strikes_last_90d',
      'refund_mode', v_refund_mode
    )
  );

  RETURN jsonb_build_object(
    'event_id', v_event.id,
    'status', 'cancelled',
    'total_refund_to_payer', v_t1_res -> 'total_refund',
    'strikes_last_90d', v_strike_res -> 'strikes_last_90d'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.company_withdraw_from_event(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.company_withdraw_from_event(uuid, text, text) TO authenticated;

-- 11. EXTENDED cancel_booking (DROP old 2-arg overload cleanly) (D2, D5, D6)
DROP FUNCTION IF EXISTS public.cancel_booking(uuid, text);

CREATE OR REPLACE FUNCTION public.cancel_booking(
  p_booking_id uuid,
  p_reason text,
  p_expected_hash text DEFAULT NULL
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
  v_event_id uuid;
  v_reason text;
  v_now timestamptz := now();
  v_today_dhaka date := (v_now AT TIME ZONE 'Asia/Dhaka')::date;
  v_refund_mode text := public.get_refund_mode();
  v_is_payer_cancel boolean;
  v_preview jsonb;
  v_ms_ids uuid[];
  v_res jsonb;
  v_refund_id uuid;
  v_convo_id uuid;
  v_strike_res jsonb := NULL;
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

  SELECT event_id INTO v_event_id
  FROM public.bookings
  WHERE id = p_booking_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Booking not found' USING ERRCODE = 'P0002';
  END IF;

  -- Fixed lock order: event -> booking -> milestones (by id) -> vendor
  PERFORM 1 FROM public.events WHERE id = v_event_id FOR UPDATE;

  SELECT *
  INTO v_booking
  FROM public.bookings
  WHERE id = p_booking_id
  FOR UPDATE;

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
    v_is_payer_cancel := true;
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
    v_is_payer_cancel := false;
  END IF;

  PERFORM 1 FROM public.escrow_milestones
  WHERE booking_id = v_booking.id AND track = 'company_to_vendor'
  ORDER BY id ASC
  FOR UPDATE;

  -- Pending advance (no money, no strike, optional hash)
  IF v_booking.status = 'pending_advance' THEN
    SELECT COALESCE(array_agg(em.id ORDER BY em.id ASC), ARRAY[]::uuid[])
    INTO v_ms_ids
    FROM public.escrow_milestones em
    WHERE em.booking_id = v_booking.id AND em.track = 'company_to_vendor';

    PERFORM public._close_live_payment_sessions_for_milestones(v_ms_ids);

    UPDATE public.escrow_milestones
    SET
      status = 'cancelled'::public.milestone_status,
      cancelled_at = v_now,
      cancellation_ref = v_booking.id
    WHERE booking_id = v_booking.id
      AND track = 'company_to_vendor';

    UPDATE public.bookings
    SET
      status = 'cancelled'::public.booking_status,
      cancelled_by = v_uid,
      cancelled_at = v_now,
      cancellation_reason = v_reason
    WHERE id = v_booking.id;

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
  END IF;

  -- Funded booking eligibility (D2)
  IF v_role = 'company' THEN
    IF v_booking.status <> 'confirmed' THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Companies can only cancel pending_advance or confirmed bookings'
        USING ERRCODE = '22023';
    END IF;
    IF v_booking.service_date <= v_today_dhaka THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Cannot cancel on or after the service date; please use the dispute path (Slice S12)'
        USING ERRCODE = '22023';
    END IF;
  ELSE
    IF v_booking.status NOT IN ('confirmed', 'in_delivery') THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Delivered or completed bookings cannot be cancelled'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.escrow_milestones em
    WHERE em.booking_id = v_booking.id
      AND em.track = 'company_to_vendor'
      AND em.status IN ('release_requested', 'approved_for_release', 'disputed')
  ) THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Approve or resolve the pending release first'
      USING ERRCODE = '22023';
  END IF;

  v_preview := public._compute_cancellation_preview('booking', v_booking.id, v_uid, v_role);
  IF p_expected_hash IS NULL OR btrim(p_expected_hash) = '' OR (v_preview ->> 'preview_hash') IS DISTINCT FROM btrim(p_expected_hash) THEN
    RAISE EXCEPTION 'PREVIEW_CHANGED: Cancellation preview is out of date; please review the updated amounts'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT COALESCE(array_agg(em.id ORDER BY em.id ASC), ARRAY[]::uuid[])
  INTO v_ms_ids
  FROM public.escrow_milestones em
  WHERE em.booking_id = v_booking.id AND em.track = 'company_to_vendor';

  PERFORM public._close_live_payment_sessions_for_milestones(v_ms_ids);

  v_res := public._apply_contract_milestone_cancellation(
    v_ms_ids,
    (v_booking.service_date - v_today_dhaka),
    v_is_payer_cancel,
    v_booking.id,
    CASE WHEN v_is_payer_cancel THEN 'company_cancelled_booking' ELSE 'vendor_cancelled_booking' END,
    'booking',
    v_now
  );

  PERFORM public.release_booking_dates(v_booking.id);

  IF NOT v_is_payer_cancel THEN
    v_strike_res := public._record_provider_strike(
      'vendor',
      v_vendor.id,
      v_uid,
      'booking_cancellation',
      v_booking.id,
      v_booking.event_id,
      v_reason
    );

    SELECT c.id INTO v_convo_id
    FROM public.conversations c
    WHERE c.type = 'company_vendor'
      AND c.rfq_id = v_booking.rfq_id;

    IF v_convo_id IS NOT NULL THEN
      BEGIN
        PERFORM public.append_system_message(
          v_convo_id,
          'strike_recorded',
          jsonb_build_object(
            'providerName', v_vendor.business_name,
            'bookingReference', v_booking.booking_reference
          ),
          'A policy strike was recorded on ' || v_vendor.business_name || ' for cancelling booking ' || v_booking.booking_reference || '.'
        );
      EXCEPTION
        WHEN OTHERS THEN
          PERFORM public._record_notification_trigger_failure();
      END;
    END IF;
  END IF;

  UPDATE public.bookings
  SET
    status = 'cancelled'::public.booking_status,
    cancelled_by = v_uid,
    cancelled_at = v_now,
    cancellation_reason = v_reason
  WHERE id = v_booking.id;

  IF v_refund_mode = 'sandbox_auto' THEN
    FOR v_refund_id IN
      SELECT value::uuid FROM jsonb_array_elements_text(COALESCE(v_res -> 'refund_payment_ids', '[]'::jsonb))
    LOOP
      PERFORM public._settle_single_refund_payment(v_refund_id, 'sandbox_simulated', NULL, NULL);
    END LOOP;
  END IF;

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
    'cancel_booking',
    'booking',
    v_booking.id,
    jsonb_build_object('status', v_booking.status),
    jsonb_build_object(
      'status', 'cancelled',
      'cancelled_by', v_uid,
      'cancelled_at', v_now,
      'cancellation_reason', v_reason,
      'refund_total', v_res -> 'total_refund',
      'retained_total', v_res -> 'total_retained',
      'retained_commission', v_res -> 'total_retained_comm',
      'retained_net_payout', v_res -> 'total_retained_net',
      'strike_recorded', (NOT v_is_payer_cancel),
      'strikes_last_90d', COALESCE(v_strike_res -> 'strikes_last_90d', 'null'::jsonb),
      'refund_mode', v_refund_mode
    )
  );

  RETURN 'cancelled'::public.booking_status;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_booking(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_booking(uuid, text, text) TO authenticated;

-- 12. settle_pending_refunds (service_role ONLY) & admin_log_refund (admin ONLY) (D5)
CREATE OR REPLACE FUNCTION public.settle_pending_refunds(
  p_limit int DEFAULT 100
)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mode text := public.get_refund_mode();
  v_limit int := GREATEST(1, LEAST(COALESCE(p_limit, 100), 500));
  v_rec record;
  v_count int := 0;
BEGIN
  IF v_mode <> 'sandbox_auto' THEN
    RETURN 0;
  END IF;

  FOR v_rec IN
    SELECT p.id
    FROM public.payments p
    WHERE p.purpose = 'refund'
      AND p.status = 'initiated'
    ORDER BY p.created_at ASC, p.id ASC
    LIMIT v_limit
  LOOP
    IF public._settle_single_refund_payment(v_rec.id, 'sandbox_simulated', NULL, NULL) THEN
      v_count := v_count + 1;
    END IF;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.settle_pending_refunds(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_pending_refunds(int) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_log_refund(
  p_payment_id uuid,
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
  v_payment public.payments%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: Only platform admins may log manual refunds' USING ERRCODE = '42501';
  END IF;

  IF p_payment_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: payment_id is required' USING ERRCODE = '22023';
  END IF;

  IF v_ref IS NULL OR char_length(v_ref) < 3 OR char_length(v_ref) > 100 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Refund reference must be between 3 and 100 characters'
      USING ERRCODE = '22023';
  END IF;

  IF v_note IS NOT NULL AND char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Refund note must be at most 500 characters'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_payment
  FROM public.payments
  WHERE id = p_payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Refund payment not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_payment.purpose <> 'refund' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Target payment is not a refund obligation'
      USING ERRCODE = '22023';
  END IF;

  IF v_payment.status <> 'initiated' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Refund must be in initiated status to settle'
      USING ERRCODE = '22023';
  END IF;

  PERFORM public._settle_single_refund_payment(v_payment.id, 'admin_manual', v_ref, v_note);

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
    'admin_refund_logged',
    'payment',
    v_payment.id,
    jsonb_build_object('status', v_payment.status),
    jsonb_build_object(
      'status', 'succeeded',
      'bank_reference', v_ref,
      'amount', v_payment.amount,
      'milestone_id', v_payment.milestone_id
    )
  );

  RETURN jsonb_build_object(
    'payment_id', v_payment.id,
    'status', 'succeeded',
    'amount', v_payment.amount,
    'mode', 'admin_manual',
    'bank_reference', v_ref
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_log_refund(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_log_refund(uuid, text, text) TO authenticated;

-- Extend admin_log_payout so manual cancellation retention payouts can also be logged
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
  v_payout public.payments%ROWTYPE;
  v_settlement jsonb;
  v_now timestamptz := now();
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

  -- S11c: Support settling initiated cancellation retention payout rows
  IF v_ms.status = 'refunded' AND v_ms.payout_payment_id IS NOT NULL THEN
    SELECT * INTO v_payout
    FROM public.payments
    WHERE id = v_ms.payout_payment_id
    FOR UPDATE;

    IF FOUND AND v_payout.purpose = 'payout' AND v_payout.status = 'initiated' THEN
      UPDATE public.payments
      SET
        status = 'succeeded'::public.payment_status,
        paid_at = v_now,
        metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
          'mode', 'admin_manual',
          'bank_reference', v_ref
        ) || CASE WHEN v_note IS NOT NULL THEN jsonb_build_object('admin_note', v_note) ELSE '{}'::jsonb END
      WHERE id = v_payout.id;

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
        jsonb_build_object('payout_status', 'initiated'),
        jsonb_build_object(
          'payout_status', 'succeeded',
          'bank_reference', v_ref,
          'payout_payment_id', v_payout.id,
          'net_payout_amount', v_payout.amount,
          'kind', 'cancellation_fee'
        )
      );

      RETURN jsonb_build_object(
        'milestone_id', v_ms.id,
        'status', 'refunded',
        'payout_mode', 'admin_manual',
        'settled', true,
        'payout_payment_id', v_payout.id,
        'net_payout_amount', v_payout.amount
      );
    END IF;
  END IF;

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

REVOKE ALL ON FUNCTION public.admin_log_payout(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_log_payout(uuid, text, text) TO authenticated;

-- 13. UPDATE complete_payment FOR contract_cancelled LATE-CONFLICT RECOVERY (D5)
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

  -- S11c: allow verified captures whose session was cancelled by a racing contract cancellation
  -- to flow into the late-conflict refund obligation path so money is never lost.
  IF v_payment.status NOT IN ('initiated', 'processing')
    AND NOT (
      v_payment.status = 'cancelled'
      AND v_payment.failure_reason = 'contract_cancelled'
      AND v_payment.purpose IN ('host_escrow', 'vendor_escrow')
    )
  THEN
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
        v_conflict_reason := CASE
          WHEN v_evt.status = 'cancelled' THEN 'Automatic: event was cancelled before payment completed'
          ELSE 'Automatic: contract no longer fundable'
        END;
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

    -- Late-conflict refund obligation (keep chk_escrow_milestones_refunded_math satisfied)
    IF v_ms.status IN ('pending', 'cancelled', 'refunded') THEN
      UPDATE public.escrow_milestones
      SET
        status = 'refunded',
        refunded_amount = v_payment.amount,
        retained_amount = GREATEST(0.00, gross_amount - v_payment.amount),
        retained_commission_amount = round(GREATEST(0.00, gross_amount - v_payment.amount) * commission_rate_pct / 100.0, 2),
        retained_net_payout_amount =
          GREATEST(0.00, gross_amount - v_payment.amount)
          - round(GREATEST(0.00, gross_amount - v_payment.amount) * commission_rate_pct / 100.0, 2),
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
            'kind', 'late_conflict',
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

-- 14. UPDATED get_receipt (Refund advice + retention payout advice) (D8)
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
  v_payment_kind text;
  v_is_retention_payout boolean := false;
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

  v_payment_kind := NULLIF(v_payment.metadata ->> 'kind', '');
  v_is_retention_payout := (v_payment.purpose = 'payout' AND v_payment_kind = 'cancellation_fee');

  IF v_is_admin THEN
    v_is_authorized := true;
  ELSIF v_payment.purpose IN ('payout', 'refund') THEN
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

  -- Refund advice must NEVER expose provider commission
  v_show_commission := CASE
    WHEN v_payment.purpose = 'refund' THEN false
    ELSE COALESCE(
      v_is_admin
      OR v_payment.purpose = 'payout'
      OR (v_payment.payee_id IS NOT NULL AND v_payment.payee_id = v_uid)
      OR (v_ms.id IS NOT NULL AND v_ms.payee_id = v_uid),
      false
    )
  END;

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

      v_post_award := v_evt.id IS NOT NULL AND (
        v_evt.status IN ('awarded', 'in_progress', 'completed', 'disputed')
        OR (v_evt.status = 'cancelled' AND v_evt.awarded_company_id IS NOT NULL)
      );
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
    'payment_kind', v_payment_kind,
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
    'refund_mode', CASE WHEN v_payment.purpose = 'refund' THEN NULLIF(v_payment.metadata ->> 'mode', '') ELSE NULL END,
    'original_payment_reference', NULLIF(v_payment.metadata ->> 'original_payment_reference', ''),
    'refund_reason', CASE WHEN v_payment.purpose = 'refund' THEN NULLIF(v_payment.metadata ->> 'reason_class', '') ELSE NULL END,
    'from_label', v_from_label,
    'to_label', v_to_label,
    'show_commission', v_show_commission,
    'gross_amount', CASE
      WHEN NOT v_show_commission OR v_ms.id IS NULL THEN NULL
      WHEN v_is_retention_payout THEN v_ms.retained_amount
      ELSE v_ms.gross_amount
    END,
    'commission_rate_pct', CASE WHEN v_show_commission AND v_ms.id IS NOT NULL THEN v_ms.commission_rate_pct ELSE NULL END,
    'commission_amount', CASE
      WHEN NOT v_show_commission OR v_ms.id IS NULL THEN NULL
      WHEN v_is_retention_payout THEN v_ms.retained_commission_amount
      ELSE v_ms.commission_amount
    END,
    'net_payout_amount', CASE
      WHEN NOT v_show_commission OR v_ms.id IS NULL THEN NULL
      WHEN v_is_retention_payout THEN v_ms.retained_net_payout_amount
      ELSE v_ms.net_payout_amount
    END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_receipt(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_receipt(uuid) TO authenticated;

-- 15. VIEWS: admin_strike_review, company_awarded_events, my_payment_ledger, my_escrow_milestones_ledger (D4, D6, D8)
CREATE OR REPLACE VIEW public.admin_strike_review
WITH (security_barrier = true)
AS
SELECT
  ps.provider_type,
  ps.provider_id,
  COALESCE(c.company_name, v.business_name, ps.provider_type) AS provider_name,
  ps.owner_profile_id,
  count(*) FILTER (WHERE ps.created_at >= now() - interval '90 days')::int AS strikes_last_90d,
  count(*)::int AS total_strikes,
  max(ps.created_at) AS last_strike_at,
  (count(*) FILTER (WHERE ps.created_at >= now() - interval '90 days') >= 3) AS needs_review,
  jsonb_agg(
    jsonb_build_object(
      'strike_id', ps.id,
      'source', ps.source,
      'event_id', ps.event_id,
      'booking_id', ps.booking_id,
      'created_at', ps.created_at
    )
    ORDER BY ps.created_at DESC
  ) AS contract_refs
FROM public.provider_strikes ps
LEFT JOIN public.companies c ON ps.provider_type = 'company' AND c.id = ps.provider_id
LEFT JOIN public.vendors v ON ps.provider_type = 'vendor' AND v.id = ps.provider_id
WHERE public.is_admin()
GROUP BY ps.provider_type, ps.provider_id, c.company_name, v.business_name, ps.owner_profile_id;

REVOKE ALL ON public.admin_strike_review FROM PUBLIC, anon;
GRANT SELECT ON public.admin_strike_review TO authenticated, service_role;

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
  e.completed_at,
  e.cancelled_at,
  e.cancelled_by,
  e.cancellation_reason
FROM public.events e
WHERE e.awarded_company_id = public.current_company_id()
  AND e.status IN ('awarded', 'in_progress', 'completed', 'cancelled')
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
    WHEN em.track IN ('host_to_company', 'company_to_vendor') THEN e.title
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
        WHEN e.status IN ('awarded', 'in_progress', 'completed', 'disputed')
          OR (e.status = 'cancelled' AND e.awarded_company_id IS NOT NULL) THEN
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
  CASE
    WHEN p.purpose = 'payout' AND (p.metadata ->> 'kind') = 'cancellation_fee' THEN em.retained_amount
    ELSE em.gross_amount
  END AS gross_amount,
  CASE
    WHEN p.purpose = 'payout' AND (p.metadata ->> 'kind') = 'cancellation_fee' THEN em.retained_commission_amount
    WHEN p.purpose = 'payout' OR p.payee_id = auth.uid() THEN em.commission_amount
    ELSE NULL
  END AS commission_amount,
  CASE
    WHEN p.purpose = 'payout' AND (p.metadata ->> 'kind') = 'cancellation_fee' THEN em.retained_net_payout_amount
    WHEN p.purpose = 'payout' OR p.payee_id = auth.uid() THEN em.net_payout_amount
    ELSE NULL
  END AS net_payout_amount,
  NULLIF(p.metadata ->> 'mode', '') AS payout_mode,
  p.paid_at,
  p.created_at,
  COALESCE(
    (
      SELECT SUM(r.amount)::numeric(12, 2)
      FROM public.payments r
      WHERE r.purpose = 'refund'
        AND r.status = 'succeeded'
        AND (r.metadata ->> 'original_payment_id') = p.id::text
    ),
    0.00::numeric(12, 2)
  ) AS refunded_total,
  NULLIF(p.metadata ->> 'kind', '') AS payment_kind,
  CASE WHEN p.purpose = 'refund' THEN NULLIF(p.metadata ->> 'mode', '') ELSE NULL END AS refund_mode,
  NULLIF(p.metadata ->> 'original_payment_reference', '') AS original_payment_reference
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
        WHEN e.status IN ('awarded', 'in_progress', 'completed', 'disputed')
          OR (e.status = 'cancelled' AND e.awarded_company_id IS NOT NULL) THEN
          COALESCE(NULLIF(split_part(btrim(COALESCE(host_p.full_name, '')), ' ', 1), ''), 'Host')
        ELSE 'Host'
      END
    ELSE
      CASE
        WHEN em.payer_id = auth.uid() THEN COALESCE(NULLIF(btrim(vnd.business_name), ''), 'Vendor')
        ELSE COALESCE(NULLIF(btrim(comp.company_name), ''), 'Company')
      END
  END AS counterpart_label,
  em.created_at,
  em.retained_amount,
  em.retained_commission_amount,
  em.retained_net_payout_amount,
  em.cancelled_at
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

-- 16. EXCEPTION-ISOLATED TRIGGERS: S11a SCOPING, S9 CANCELLATION & S11c REFUND SETTLED (D7)

-- Scope S11a milestone refund trigger to non-cancellation late conflicts only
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

  ELSIF NEW.status = 'refunded' AND NEW.refunded_amount > 0 AND NEW.cancellation_ref IS NULL THEN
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

-- Scope S11a refund INSERT trigger to non-cancellation late conflicts only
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
  IF NEW.purpose <> 'refund'
    OR NEW.status <> 'initiated'
    OR COALESCE(NEW.metadata ->> 'kind', '') = 'cancellation'
  THEN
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

-- Update S9 bids trigger: skip pre-award bid_withdrawn notification/lock when OLD.status = 'accepted'
CREATE OR REPLACE FUNCTION public.trg_fn_s09_bids()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_host_id uuid;
  v_event_title text;
  v_comp_owner_id uuid;
  v_comp_name text;
  v_convo_id uuid;
  v_status_changed boolean;
BEGIN
  v_status_changed := (TG_OP = 'INSERT') OR (OLD.status IS DISTINCT FROM NEW.status);
  IF NOT v_status_changed THEN
    RETURN NEW;
  END IF;

  SELECT e.host_id, e.title INTO v_host_id, v_event_title FROM public.events e WHERE e.id = NEW.event_id;
  SELECT c.owner_id, c.company_name INTO v_comp_owner_id, v_comp_name FROM public.companies c WHERE c.id = NEW.company_id;

  IF TG_OP = 'INSERT' AND NEW.status = 'submitted' THEN
    BEGIN
      IF v_host_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_host_id,
          'bid_received'::public.notification_type,
          'New bid received',
          COALESCE(v_comp_name, 'A company') || ' submitted a bid for "' || COALESCE(v_event_title, 'your event') || '".',
          '/host/events/' || NEW.event_id::text || '/bids',
          'bid',
          NEW.id,
          jsonb_build_object(
            'eventTitle', COALESCE(v_event_title, ''),
            'companyName', COALESCE(v_comp_name, ''),
            'amount', NEW.proposed_amount
          )
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
    RETURN NEW;
  END IF;

  IF NEW.status = 'shortlisted' THEN
    v_convo_id := public.ensure_host_company_conversation(NEW.event_id, NEW.company_id);
    PERFORM public.append_system_message(
      v_convo_id,
      'bid_shortlisted',
      jsonb_build_object('eventTitle', COALESCE(v_event_title, ''), 'companyName', COALESCE(v_comp_name, '')),
      'Bid shortlisted — pre-award Q&A chat is now open.'
    );
    BEGIN
      IF v_comp_owner_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_comp_owner_id,
          'bid_shortlisted'::public.notification_type,
          'Bid shortlisted',
          'Your bid for "' || COALESCE(v_event_title, 'an event') || '" was shortlisted. Chat is now open.',
          '/messages/' || v_convo_id::text,
          'bid',
          NEW.id,
          jsonb_build_object('eventTitle', COALESCE(v_event_title, ''), 'companyName', COALESCE(v_comp_name, ''))
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
    RETURN NEW;
  END IF;

  IF NEW.status = 'accepted' THEN
    v_convo_id := public.ensure_host_company_conversation(NEW.event_id, NEW.company_id);
    PERFORM public.append_system_message(
      v_convo_id,
      'bid_accepted',
      jsonb_build_object(
        'eventTitle', COALESCE(v_event_title, ''),
        'companyName', COALESCE(v_comp_name, ''),
        'amount', NEW.proposed_amount
      ),
      'Bid accepted — event awarded. Contact details unlock after the advance milestone is funded.'
    );
    BEGIN
      IF v_comp_owner_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_comp_owner_id,
          'bid_accepted'::public.notification_type,
          'Bid accepted — event awarded',
          'Congratulations! Your bid for "' || COALESCE(v_event_title, 'an event') || '" was accepted.',
          '/company/events/' || NEW.event_id::text,
          'bid',
          NEW.id,
          jsonb_build_object(
            'eventTitle', COALESCE(v_event_title, ''),
            'companyName', COALESCE(v_comp_name, ''),
            'amount', NEW.proposed_amount
          )
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
    RETURN NEW;
  END IF;

  IF NEW.status = 'rejected' THEN
    SELECT c.id INTO v_convo_id
    FROM public.conversations c
    WHERE c.type = 'host_company'
      AND c.event_id = NEW.event_id
      AND c.company_id = NEW.company_id
    FOR UPDATE;

    IF v_convo_id IS NOT NULL THEN
      UPDATE public.conversations SET is_locked = true WHERE id = v_convo_id AND is_locked = false;
      PERFORM public.append_system_message(
        v_convo_id,
        'bid_rejected',
        jsonb_build_object('eventTitle', COALESCE(v_event_title, '')),
        'Bid was not selected — this conversation is now closed.'
      );
    END IF;

    BEGIN
      IF v_comp_owner_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_comp_owner_id,
          'bid_rejected'::public.notification_type,
          'Bid not selected',
          'Your bid for "' || COALESCE(v_event_title, 'an event') || '" was not selected.',
          '/company/bids',
          'bid',
          NEW.id,
          jsonb_build_object('eventTitle', COALESCE(v_event_title, ''))
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
    RETURN NEW;
  END IF;

  IF NEW.status = 'withdrawn' THEN
    -- Post-award withdrawal is handled by trg_fn_s09_events with contract_cancelled
    IF OLD.status = 'accepted' THEN
      RETURN NEW;
    END IF;

    SELECT c.id INTO v_convo_id
    FROM public.conversations c
    WHERE c.type = 'host_company'
      AND c.event_id = NEW.event_id
      AND c.company_id = NEW.company_id
    FOR UPDATE;

    IF v_convo_id IS NOT NULL THEN
      UPDATE public.conversations SET is_locked = true WHERE id = v_convo_id AND is_locked = false;
      PERFORM public.append_system_message(
        v_convo_id,
        'bid_withdrawn',
        jsonb_build_object('eventTitle', COALESCE(v_event_title, ''), 'companyName', COALESCE(v_comp_name, '')),
        'Bid withdrawn — this conversation is now closed.'
      );
    END IF;

    BEGIN
      IF v_host_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_host_id,
          'bid_withdrawn'::public.notification_type,
          'Bid withdrawn',
          COALESCE(v_comp_name, 'A company') || ' withdrew their bid for "' || COALESCE(v_event_title, 'your event') || '".',
          '/host/events/' || NEW.event_id::text || '/bids',
          'bid',
          NEW.id,
          jsonb_build_object('eventTitle', COALESCE(v_event_title, ''), 'companyName', COALESCE(v_comp_name, ''))
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
    RETURN NEW;
  END IF;

  IF NEW.status = 'expired' THEN
    UPDATE public.conversations
    SET is_locked = true
    WHERE type = 'host_company'
      AND event_id = NEW.event_id
      AND company_id = NEW.company_id
      AND is_locked = false;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_fn_s09_bids() FROM PUBLIC, anon, authenticated;

-- Update S9 events trigger: append cancelled_by_payer/payee BEFORE locking + emit contract_cancelled
CREATE OR REPLACE FUNCTION public.trg_fn_s09_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_convo_id uuid;
  v_comp_owner_id uuid;
  v_is_payee_cancel boolean := false;
  v_refunded numeric(12, 2) := 0.00;
  v_retained numeric(12, 2) := 0.00;
  v_retained_net numeric(12, 2) := 0.00;
  v_sys_key text;
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'cancelled' THEN
    IF OLD.status IN ('awarded', 'in_progress', 'disputed') AND NEW.awarded_company_id IS NOT NULL THEN
      SELECT co.owner_id INTO v_comp_owner_id
      FROM public.companies co
      WHERE co.id = NEW.awarded_company_id;

      v_is_payee_cancel := (NEW.cancelled_by IS NOT NULL AND v_comp_owner_id IS NOT NULL AND NEW.cancelled_by = v_comp_owner_id);
      v_sys_key := CASE WHEN v_is_payee_cancel THEN 'cancelled_by_payee' ELSE 'cancelled_by_payer' END;

      SELECT
        COALESCE(SUM(em.refunded_amount), 0.00),
        COALESCE(SUM(em.retained_amount), 0.00),
        COALESCE(SUM(em.retained_net_payout_amount), 0.00)
      INTO v_refunded, v_retained, v_retained_net
      FROM public.escrow_milestones em
      WHERE em.event_id = NEW.id
        AND em.track = 'host_to_company'
        AND em.status = 'refunded';

      -- Append system message BEFORE locking each host_company conversation (D7)
      FOR v_convo_id IN
        SELECT c.id
        FROM public.conversations c
        WHERE c.type = 'host_company'
          AND c.event_id = NEW.id
        FOR UPDATE
      LOOP
        BEGIN
          PERFORM public.append_system_message(
            v_convo_id,
            v_sys_key,
            jsonb_build_object(
              'eventTitle', COALESCE(NEW.title, ''),
              'refundedAmount', to_char(v_refunded, 'FM999999990.00'),
              'retainedAmount', to_char(v_retained, 'FM999999990.00')
            ),
            CASE
              WHEN v_is_payee_cancel THEN 'Contract cancelled by provider — this conversation is now closed.'
              ELSE 'Contract cancelled by payer — this conversation is now closed.'
            END
          );
        EXCEPTION
          WHEN OTHERS THEN
            PERFORM public._record_notification_trigger_failure();
        END;
        UPDATE public.conversations SET is_locked = true WHERE id = v_convo_id AND is_locked = false;
      END LOOP;

      -- Notify host (refund/retained gross; NEVER company commission)
      BEGIN
        PERFORM public.create_notification(
          NEW.host_id,
          'contract_cancelled'::text::public.notification_type,
          'Event contract cancelled',
          '"' || COALESCE(NEW.title, '') || '" was cancelled. Refund to host: BDT ' || to_char(v_refunded, 'FM999999990.00') || '.',
          '/host/events/' || NEW.id::text,
          'event',
          NEW.id,
          jsonb_build_object(
            'eventTitle', COALESCE(NEW.title, ''),
            'refundedAmount', to_char(v_refunded, 'FM999999990.00'),
            'retainedAmount', to_char(v_retained, 'FM999999990.00'),
            'cancelledByRole', CASE WHEN v_is_payee_cancel THEN 'company' ELSE 'host' END
          )
        );
      EXCEPTION
        WHEN OTHERS THEN
          PERFORM public._record_notification_trigger_failure();
      END;

      -- Notify company (includes net retention payout; flags strikeRecorded if company withdrew)
      IF v_comp_owner_id IS NOT NULL THEN
        BEGIN
          PERFORM public.create_notification(
            v_comp_owner_id,
            'contract_cancelled'::text::public.notification_type,
            CASE WHEN v_is_payee_cancel THEN 'Withdrawal recorded (strike issued)' ELSE 'Event contract cancelled' END,
            CASE
              WHEN v_is_payee_cancel THEN 'Your withdrawal from "' || COALESCE(NEW.title, '') || '" is complete. A policy strike has been recorded.'
              ELSE 'The host cancelled "' || COALESCE(NEW.title, '') || '". Net retention payout: BDT ' || to_char(v_retained_net, 'FM999999990.00') || '.'
            END,
            '/company/events/' || NEW.id::text,
            'event',
            NEW.id,
            jsonb_build_object(
              'eventTitle', COALESCE(NEW.title, ''),
              'refundedAmount', to_char(v_refunded, 'FM999999990.00'),
              'retainedAmount', to_char(v_retained, 'FM999999990.00'),
              'retainedNetAmount', to_char(v_retained_net, 'FM999999990.00'),
              'cancelledByRole', CASE WHEN v_is_payee_cancel THEN 'company' ELSE 'host' END,
              'strikeRecorded', v_is_payee_cancel
            )
          );
        EXCEPTION
          WHEN OTHERS THEN
            PERFORM public._record_notification_trigger_failure();
        END;
      END IF;

      RETURN NEW;
    END IF;

    -- Pre-award S9 behavior
    FOR v_convo_id IN
      SELECT c.id
      FROM public.conversations c
      WHERE c.type = 'host_company'
        AND c.event_id = NEW.id
      FOR UPDATE
    LOOP
      PERFORM public.append_system_message(
        v_convo_id,
        'event_cancelled',
        jsonb_build_object('eventTitle', COALESCE(NEW.title, '')),
        'Event cancelled — this conversation is now closed.'
      );
      UPDATE public.conversations SET is_locked = true WHERE id = v_convo_id AND is_locked = false;
    END LOOP;

    BEGIN
      FOR v_comp_owner_id IN
        SELECT DISTINCT co.owner_id
        FROM public.bids b
        JOIN public.companies co ON co.id = b.company_id
        WHERE b.event_id = NEW.id
          AND b.status IN ('submitted', 'shortlisted')
      LOOP
        PERFORM public.create_notification(
          v_comp_owner_id,
          'event_cancelled'::public.notification_type,
          'Event cancelled',
          'The event "' || COALESCE(NEW.title, '') || '" was cancelled by the host.',
          '/company/bids',
          'event',
          NEW.id,
          jsonb_build_object('eventTitle', COALESCE(NEW.title, ''))
        );
      END LOOP;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
    RETURN NEW;
  END IF;

  IF NEW.status = 'completed' AND NEW.awarded_company_id IS NOT NULL THEN
    SELECT c.id INTO v_convo_id
    FROM public.conversations c
    WHERE c.type = 'host_company'
      AND c.event_id = NEW.id
      AND c.company_id = NEW.awarded_company_id;

    IF v_convo_id IS NOT NULL THEN
      PERFORM public.append_system_message(
        v_convo_id,
        'event_completed',
        jsonb_build_object('eventTitle', COALESCE(NEW.title, '')),
        'Event marked as completed.'
      );
    END IF;

    BEGIN
      SELECT co.owner_id INTO v_comp_owner_id
      FROM public.companies co
      WHERE co.id = NEW.awarded_company_id;

      IF v_comp_owner_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_comp_owner_id,
          'event_completed'::public.notification_type,
          'Event completed',
          'The host confirmed completion for "' || COALESCE(NEW.title, '') || '".',
          '/company/events/' || NEW.id::text,
          'event',
          NEW.id,
          jsonb_build_object('eventTitle', COALESCE(NEW.title, ''))
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_fn_s09_events() FROM PUBLIC, anon, authenticated;

-- Update S9 bookings trigger: append cancelled_by_payer/payee BEFORE locking + emit contract_cancelled
CREATE OR REPLACE FUNCTION public.trg_fn_s09_bookings()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_comp_owner_id uuid;
  v_comp_name text;
  v_vend_owner_id uuid;
  v_vend_name text;
  v_convo_id uuid;
  v_is_vendor_cancel boolean := false;
  v_is_cascade boolean := false;
  v_refunded numeric(12, 2) := 0.00;
  v_retained numeric(12, 2) := 0.00;
  v_retained_net numeric(12, 2) := 0.00;
  v_sys_key text;
BEGIN
  SELECT c.owner_id, c.company_name INTO v_comp_owner_id, v_comp_name FROM public.companies c WHERE c.id = NEW.company_id;
  SELECT v.owner_id, v.business_name INTO v_vend_owner_id, v_vend_name FROM public.vendors v WHERE v.id = NEW.vendor_id;

  IF TG_OP = 'INSERT' THEN
    v_convo_id := public.ensure_company_vendor_conversation(NEW.rfq_id, NEW.id);
    IF NEW.status = 'cancelled' THEN
      UPDATE public.conversations SET is_locked = true WHERE id = v_convo_id AND is_locked = false;
    END IF;
    PERFORM public.append_system_message(
      v_convo_id,
      'quotation_accepted',
      jsonb_build_object(
        'bookingReference', NEW.booking_reference,
        'amount', NEW.agreed_amount,
        'companyName', COALESCE(v_comp_name, '')
      ),
      'Quotation accepted — booking ' || NEW.booking_reference || ' created. Contact details unlock once the advance milestone is funded.'
    );
    BEGIN
      IF v_vend_owner_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_vend_owner_id,
          'booking_created'::public.notification_type,
          'New booking created',
          COALESCE(v_comp_name, 'A company') || ' accepted your quotation (' || NEW.booking_reference || ').',
          '/vendor/bookings/' || NEW.id::text,
          'booking',
          NEW.id,
          jsonb_build_object('bookingReference', NEW.booking_reference, 'companyName', COALESCE(v_comp_name, ''), 'amount', NEW.agreed_amount)
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
    RETURN NEW;
  END IF;

  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  v_convo_id := public.ensure_company_vendor_conversation(NEW.rfq_id, NEW.id);

  IF NEW.status = 'delivered' THEN
    PERFORM public.append_system_message(
      v_convo_id,
      'booking_delivered',
      jsonb_build_object('bookingReference', NEW.booking_reference, 'vendorName', COALESCE(v_vend_name, '')),
      'Vendor marked booking ' || NEW.booking_reference || ' as delivered.'
    );
    BEGIN
      IF v_comp_owner_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_comp_owner_id,
          'booking_delivered'::public.notification_type,
          'Booking marked as delivered',
          COALESCE(v_vend_name, 'The vendor') || ' marked booking ' || NEW.booking_reference || ' as delivered.',
          '/company/bookings/' || NEW.id::text,
          'booking',
          NEW.id,
          jsonb_build_object('bookingReference', NEW.booking_reference, 'vendorName', COALESCE(v_vend_name, ''))
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
  ELSIF NEW.status = 'completed' THEN
    PERFORM public.append_system_message(
      v_convo_id,
      'booking_completed',
      jsonb_build_object('bookingReference', NEW.booking_reference, 'companyName', COALESCE(v_comp_name, '')),
      'Booking ' || NEW.booking_reference || ' confirmed completed.'
    );
    BEGIN
      IF v_vend_owner_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_vend_owner_id,
          'booking_completed'::public.notification_type,
          'Booking completed',
          COALESCE(v_comp_name, 'The company') || ' confirmed booking ' || NEW.booking_reference || ' is completed.',
          '/vendor/bookings/' || NEW.id::text,
          'booking',
          NEW.id,
          jsonb_build_object('bookingReference', NEW.booking_reference, 'companyName', COALESCE(v_comp_name, ''))
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
  ELSIF NEW.status = 'cancelled' THEN
    IF OLD.status IN ('confirmed', 'in_delivery', 'disputed') THEN
      v_is_cascade := COALESCE(NEW.cancellation_reason, '') LIKE 'Event cancelled:%'
        OR COALESCE(NEW.cancellation_reason, '') LIKE 'Company withdrew:%';
      v_is_vendor_cancel := (NOT v_is_cascade AND NEW.cancelled_by IS NOT NULL AND v_vend_owner_id IS NOT NULL AND NEW.cancelled_by = v_vend_owner_id);
      v_sys_key := CASE WHEN v_is_vendor_cancel THEN 'cancelled_by_payee' ELSE 'cancelled_by_payer' END;

      SELECT
        COALESCE(SUM(em.refunded_amount), 0.00),
        COALESCE(SUM(em.retained_amount), 0.00),
        COALESCE(SUM(em.retained_net_payout_amount), 0.00)
      INTO v_refunded, v_retained, v_retained_net
      FROM public.escrow_milestones em
      WHERE em.booking_id = NEW.id
        AND em.track = 'company_to_vendor'
        AND em.status = 'refunded';

      -- Append system message BEFORE locking thread (D7)
      BEGIN
        PERFORM public.append_system_message(
          v_convo_id,
          v_sys_key,
          jsonb_build_object(
            'bookingReference', NEW.booking_reference,
            'refundedAmount', to_char(v_refunded, 'FM999999990.00'),
            'retainedAmount', to_char(v_retained, 'FM999999990.00')
          ),
          CASE
            WHEN v_is_vendor_cancel THEN 'Booking ' || NEW.booking_reference || ' cancelled by vendor — this conversation is now closed.'
            ELSE 'Booking ' || NEW.booking_reference || ' cancelled — this conversation is now closed.'
          END
        );
      EXCEPTION
        WHEN OTHERS THEN
          PERFORM public._record_notification_trigger_failure();
      END;
      UPDATE public.conversations SET is_locked = true WHERE id = v_convo_id AND is_locked = false;

      -- Notify company (payer; never vendor commission)
      IF v_comp_owner_id IS NOT NULL THEN
        BEGIN
          PERFORM public.create_notification(
            v_comp_owner_id,
            'contract_cancelled'::text::public.notification_type,
            'Booking cancelled',
            'Booking ' || NEW.booking_reference || ' was cancelled. Refund to company: BDT ' || to_char(v_refunded, 'FM999999990.00') || '.',
            '/company/bookings/' || NEW.id::text,
            'booking',
            NEW.id,
            jsonb_build_object(
              'bookingReference', NEW.booking_reference,
              'refundedAmount', to_char(v_refunded, 'FM999999990.00'),
              'retainedAmount', to_char(v_retained, 'FM999999990.00'),
              'cancelledByRole', CASE WHEN v_is_vendor_cancel THEN 'vendor' ELSE 'company' END
            )
          );
        EXCEPTION
          WHEN OTHERS THEN
            PERFORM public._record_notification_trigger_failure();
        END;
      END IF;

      -- Notify vendor (net retention payout; strikeRecorded when vendor cancelled)
      IF v_vend_owner_id IS NOT NULL THEN
        BEGIN
          PERFORM public.create_notification(
            v_vend_owner_id,
            'contract_cancelled'::text::public.notification_type,
            CASE WHEN v_is_vendor_cancel THEN 'Booking cancellation recorded (strike issued)' ELSE 'Booking cancelled' END,
            CASE
              WHEN v_is_vendor_cancel THEN 'Booking ' || NEW.booking_reference || ' was cancelled. A policy strike has been recorded.'
              ELSE 'Booking ' || NEW.booking_reference || ' was cancelled. Net retention payout: BDT ' || to_char(v_retained_net, 'FM999999990.00') || '.'
            END,
            '/vendor/bookings/' || NEW.id::text,
            'booking',
            NEW.id,
            jsonb_build_object(
              'bookingReference', NEW.booking_reference,
              'refundedAmount', to_char(v_refunded, 'FM999999990.00'),
              'retainedAmount', to_char(v_retained, 'FM999999990.00'),
              'retainedNetAmount', to_char(v_retained_net, 'FM999999990.00'),
              'cancelledByRole', CASE WHEN v_is_vendor_cancel THEN 'vendor' ELSE 'company' END,
              'strikeRecorded', v_is_vendor_cancel
            )
          );
        EXCEPTION
          WHEN OTHERS THEN
            PERFORM public._record_notification_trigger_failure();
        END;
      END IF;
    ELSE
      -- Pre-funded (pending_advance) S9 behavior
      PERFORM public.append_system_message(
        v_convo_id,
        'booking_cancelled',
        jsonb_build_object('bookingReference', NEW.booking_reference),
        'Booking ' || NEW.booking_reference || ' cancelled — this conversation is now closed.'
      );
      UPDATE public.conversations SET is_locked = true WHERE id = v_convo_id AND is_locked = false;

      BEGIN
        IF NEW.cancelled_by IS NULL OR NEW.cancelled_by <> v_vend_owner_id THEN
          IF v_vend_owner_id IS NOT NULL THEN
            PERFORM public.create_notification(
              v_vend_owner_id,
              'booking_cancelled'::public.notification_type,
              'Booking cancelled',
              'Booking ' || NEW.booking_reference || ' was cancelled.',
              '/vendor/bookings/' || NEW.id::text,
              'booking',
              NEW.id,
              jsonb_build_object('bookingReference', NEW.booking_reference)
            );
          END IF;
        END IF;

        IF NEW.cancelled_by IS NULL OR NEW.cancelled_by <> v_comp_owner_id THEN
          IF v_comp_owner_id IS NOT NULL THEN
            PERFORM public.create_notification(
              v_comp_owner_id,
              'booking_cancelled'::public.notification_type,
              'Booking cancelled',
              'Booking ' || NEW.booking_reference || ' was cancelled.',
              '/company/bookings/' || NEW.id::text,
              'booking',
              NEW.id,
              jsonb_build_object('bookingReference', NEW.booking_reference)
            );
          END IF;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        PERFORM public._record_notification_trigger_failure();
      END;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_fn_s09_bookings() FROM PUBLIC, anon, authenticated;

-- New S11c trigger: refund settled notification + chat system message
CREATE OR REPLACE FUNCTION public.trg_fn_s11c_payments_refund_settled_notify()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ms public.escrow_milestones%ROWTYPE;
  v_convo_id uuid;
  v_company_id uuid;
  v_event_title text;
  v_booking_ref text;
  v_amount_text text := to_char(NEW.amount, 'FM999999990.00');
BEGIN
  IF NEW.purpose <> 'refund'
    OR OLD.status IS NOT DISTINCT FROM NEW.status
    OR NEW.status <> 'succeeded'
  THEN
    RETURN NEW;
  END IF;

  IF NEW.milestone_id IS NOT NULL THEN
    SELECT * INTO v_ms FROM public.escrow_milestones WHERE id = NEW.milestone_id;
    IF FOUND THEN
      SELECT title INTO v_event_title FROM public.events WHERE id = v_ms.event_id;
      IF v_ms.track = 'host_to_company' THEN
        SELECT b.company_id INTO v_company_id FROM public.bids b WHERE b.id = v_ms.bid_id;
        IF v_company_id IS NOT NULL THEN
          SELECT c.id INTO v_convo_id
          FROM public.conversations c
          WHERE c.type = 'host_company'
            AND c.event_id = v_ms.event_id
            AND c.company_id = v_company_id;
        END IF;
      ELSE
        SELECT booking_reference INTO v_booking_ref FROM public.bookings WHERE id = v_ms.booking_id;
        SELECT c.id INTO v_convo_id
        FROM public.conversations c
        WHERE c.type = 'company_vendor'
          AND c.booking_id = v_ms.booking_id;
      END IF;
    END IF;
  END IF;

  BEGIN
    PERFORM public.create_notification(
      NEW.payer_id,
      'refund_settled'::text::public.notification_type,
      'Refund settled',
      'Your refund of BDT ' || v_amount_text || ' (' || NEW.payment_reference || ') has been settled.',
      '/payments/receipt/' || NEW.id::text,
      'payment',
      NEW.id,
      jsonb_build_object(
        'paymentReference', NEW.payment_reference,
        'refundedAmount', v_amount_text,
        'milestoneTitle', COALESCE(v_ms.title, ''),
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
        'refund_settled',
        jsonb_build_object(
          'paymentReference', NEW.payment_reference,
          'refundedAmount', v_amount_text,
          'milestoneTitle', COALESCE(v_ms.title, ''),
          'bookingReference', COALESCE(v_booking_ref, '')
        ),
        'Refund ' || NEW.payment_reference || ' settled (BDT ' || v_amount_text || ').'
      );
    EXCEPTION
      WHEN OTHERS THEN
        PERFORM public._record_notification_trigger_failure();
    END;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_fn_s11c_payments_refund_settled_notify() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_s11c_payments_refund_settled_notify ON public.payments;
CREATE TRIGGER trg_s11c_payments_refund_settled_notify
  AFTER UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_s11c_payments_refund_settled_notify();
