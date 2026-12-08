-- ============================================================================
-- PlanKori — Slice S10: One-Paid-Plan-Per-Role Subscriptions, Platform Commission
--            & Cron-Independent Server-Side Gating
-- File: supabase/migrations/0010_s10_subscription_model.sql
--
-- Implements Decisions D1–D11:
--   1) Schema extensions (subscription_plans.can_transact, max_events_lifetime;
--      events.published_at + backfill + index)
--   2) Six active plans (host_free, host_monthly, company_free, company_pro,
--      vendor_free, vendor_pro), legacy subscription migration, legacy plan
--      deactivation, and deprecation of subscription_plans.commission_rate_pct
--   3) public.platform_settings table (commission_company_pct, commission_vendor_pct)
--      with RLS enabled and zero direct client privileges
--   4) Tightened client privileges on subscription_plans, subscriptions,
--      subscription_usage, platform_settings, and events.published_at
--   5) Cron-independent effective_plan(), get_my_subscription_summary(),
--      get_commission_rate(), admin_set_commission_rate(), get_public_pricing(),
--      schedule_cancel_at_period_end(), resume_subscription(), activate_subscription(),
--      admin_grant_subscription(), admin_revoke_subscription(),
--      admin_search_user_subscriptions(), and idempotent process_subscription_expiries()
--   6) Updated S3–S8 functions, views, and triggers to enforce D5 gating,
--      platform commission snapshotting, and public_vendors.accepts_rfqs
-- ============================================================================

-- 1. SCHEMA EXTENSIONS (D2, D5)
ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS can_transact boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS max_events_lifetime int;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_subscription_plans_max_events_lifetime'
  ) THEN
    ALTER TABLE public.subscription_plans
      ADD CONSTRAINT chk_subscription_plans_max_events_lifetime
      CHECK (max_events_lifetime IS NULL OR max_events_lifetime >= 0);
  END IF;
END;
$$;

COMMENT ON COLUMN public.subscription_plans.commission_rate_pct IS
  'DEPRECATED in S10 (ADR-068): Commission rates are now configured globally in public.platform_settings.';

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS published_at timestamptz;

-- Backfill existing non-draft events as published (no production data; dev/seed only)
UPDATE public.events
SET published_at = COALESCE(updated_at, created_at, now())
WHERE status <> 'draft'
  AND published_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_events_host_published_at
  ON public.events (host_id)
  WHERE published_at IS NOT NULL;

-- 2. SIX ACTIVE PLANS, LEGACY SUBSCRIPTION MIGRATION & LEGACY DEACTIVATION (D1, D2)
INSERT INTO public.subscription_plans (
  code,
  target_role,
  tier,
  name_en,
  name_bn,
  price_monthly_bdt,
  price_annual_bdt,
  can_transact,
  max_events_lifetime,
  max_events_per_month,
  max_invites_per_event,
  max_bids_per_month,
  max_rfqs_per_month,
  max_quotations_per_month,
  max_active_services,
  max_portfolio_images,
  commission_rate_pct,
  is_featured_eligible,
  has_analytics_access,
  has_priority_badge,
  features_json,
  is_active
) VALUES
  (
    'host_free',
    'host',
    'free',
    'Host Free',
    'হোস্ট ফ্রি',
    0.00,
    0.00,
    false,
    5,
    NULL,
    10,
    NULL,
    NULL,
    NULL,
    NULL,
    0,
    0.00,
    false,
    false,
    false,
    '{"lifetime_free_events": 5, "invite_only_allowed": true}'::jsonb,
    true
  ),
  (
    'host_monthly',
    'host',
    'basic',
    'Host Monthly',
    'হোস্ট মাসিক',
    100.00,
    1000.00,
    true,
    NULL,
    NULL,
    10,
    NULL,
    NULL,
    NULL,
    NULL,
    0,
    0.00,
    false,
    true,
    false,
    '{"unlimited_events": true, "invite_only_allowed": true}'::jsonb,
    true
  ),
  (
    'company_free',
    'company',
    'free',
    'Company Free',
    'কোম্পানি ফ্রি',
    0.00,
    0.00,
    false,
    NULL,
    NULL,
    NULL,
    0,
    0,
    NULL,
    NULL,
    6,
    0.00,
    false,
    false,
    false,
    '{"profile_and_kyc_free": true, "directory_listed": true}'::jsonb,
    true
  ),
  (
    'company_pro',
    'company',
    'basic',
    'Company Pro',
    'কোম্পানি প্রো',
    3000.00,
    30000.00,
    true,
    NULL,
    NULL,
    NULL,
    100,
    200,
    NULL,
    NULL,
    20,
    0.00,
    false,
    true,
    false,
    '{"job_board_access": true, "fair_use_bids_per_month": 100, "fair_use_rfqs_per_month": 200}'::jsonb,
    true
  ),
  (
    'vendor_free',
    'vendor',
    'free',
    'Vendor Free',
    'ভেন্ডর ফ্রি',
    0.00,
    0.00,
    false,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    0,
    3,
    4,
    0.00,
    false,
    false,
    false,
    '{"services_and_calendar_free": true, "max_active_services": 3}'::jsonb,
    true
  ),
  (
    'vendor_pro',
    'vendor',
    'basic',
    'Vendor Pro',
    'ভেন্ডর প্রো',
    2500.00,
    25000.00,
    true,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    200,
    NULL,
    10,
    0.00,
    false,
    true,
    false,
    '{"accepts_rfqs": true, "unlimited_services": true, "fair_use_quotations_per_month": 200}'::jsonb,
    true
  )
ON CONFLICT (code) DO UPDATE SET
  target_role = EXCLUDED.target_role,
  tier = EXCLUDED.tier,
  name_en = EXCLUDED.name_en,
  name_bn = EXCLUDED.name_bn,
  price_monthly_bdt = EXCLUDED.price_monthly_bdt,
  price_annual_bdt = EXCLUDED.price_annual_bdt,
  can_transact = EXCLUDED.can_transact,
  max_events_lifetime = EXCLUDED.max_events_lifetime,
  max_events_per_month = EXCLUDED.max_events_per_month,
  max_invites_per_event = EXCLUDED.max_invites_per_event,
  max_bids_per_month = EXCLUDED.max_bids_per_month,
  max_rfqs_per_month = EXCLUDED.max_rfqs_per_month,
  max_quotations_per_month = EXCLUDED.max_quotations_per_month,
  max_active_services = EXCLUDED.max_active_services,
  max_portfolio_images = EXCLUDED.max_portfolio_images,
  commission_rate_pct = EXCLUDED.commission_rate_pct,
  is_featured_eligible = EXCLUDED.is_featured_eligible,
  has_analytics_access = EXCLUDED.has_analytics_access,
  has_priority_badge = EXCLUDED.has_priority_badge,
  features_json = EXCLUDED.features_json,
  is_active = true,
  updated_at = now();

-- Migrate existing subscription rows from legacy paid plans to new paid plans
DO $$
DECLARE
  v_host_monthly_id uuid;
  v_company_pro_id uuid;
  v_vendor_pro_id uuid;
BEGIN
  SELECT id INTO v_host_monthly_id FROM public.subscription_plans WHERE code = 'host_monthly' LIMIT 1;
  SELECT id INTO v_company_pro_id FROM public.subscription_plans WHERE code = 'company_pro' LIMIT 1;
  SELECT id INTO v_vendor_pro_id FROM public.subscription_plans WHERE code = 'vendor_pro' LIMIT 1;

  UPDATE public.subscriptions s
  SET plan_id = v_host_monthly_id
  FROM public.subscription_plans sp
  WHERE s.plan_id = sp.id
    AND sp.code IN ('host_basic', 'host_premium');

  UPDATE public.subscriptions s
  SET plan_id = v_company_pro_id
  FROM public.subscription_plans sp
  WHERE s.plan_id = sp.id
    AND sp.code IN ('company_basic', 'company_premium');

  UPDATE public.subscriptions s
  SET plan_id = v_vendor_pro_id
  FROM public.subscription_plans sp
  WHERE s.plan_id = sp.id
    AND sp.code IN ('vendor_basic', 'vendor_premium');

  UPDATE public.subscriptions s
  SET scheduled_downgrade_plan_id = v_host_monthly_id
  FROM public.subscription_plans sp
  WHERE s.scheduled_downgrade_plan_id = sp.id
    AND sp.code IN ('host_basic', 'host_premium');

  UPDATE public.subscriptions s
  SET scheduled_downgrade_plan_id = v_company_pro_id
  FROM public.subscription_plans sp
  WHERE s.scheduled_downgrade_plan_id = sp.id
    AND sp.code IN ('company_basic', 'company_premium');

  UPDATE public.subscriptions s
  SET scheduled_downgrade_plan_id = v_vendor_pro_id
  FROM public.subscription_plans sp
  WHERE s.scheduled_downgrade_plan_id = sp.id
    AND sp.code IN ('vendor_basic', 'vendor_premium');
END;
$$;

-- Deactivate legacy plan rows (kept solely for FK integrity)
UPDATE public.subscription_plans
SET
  is_active = false,
  can_transact = false,
  commission_rate_pct = 0.00,
  is_featured_eligible = false,
  has_priority_badge = false,
  updated_at = now()
WHERE code IN (
  'host_basic',
  'host_premium',
  'company_basic',
  'company_premium',
  'vendor_basic',
  'vendor_premium'
);

-- 3. PLATFORM SETTINGS TABLE & SEEDS (D4)
CREATE TABLE IF NOT EXISTS public.platform_settings (
  key text PRIMARY KEY,
  value_numeric numeric(5, 2) NOT NULL CHECK (value_numeric >= 0 AND value_numeric <= 100),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_platform_settings_updated_at ON public.platform_settings;
CREATE TRIGGER trg_platform_settings_updated_at
  BEFORE UPDATE ON public.platform_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.platform_settings (key, value_numeric)
VALUES
  ('commission_company_pct', 3.00),
  ('commission_vendor_pct', 3.00)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "platform_settings_select" ON public.platform_settings;
DROP POLICY IF EXISTS "platform_settings_admin_all" ON public.platform_settings;

REVOKE ALL ON TABLE public.platform_settings FROM PUBLIC, anon, authenticated;

-- 4. TIGHTEN CLIENT PRIVILEGES & RLS ON SUBSCRIPTION TABLES + events.published_at (D7)
ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_usage ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "subscription_plans_admin_all" ON public.subscription_plans;
DROP POLICY IF EXISTS "subscription_plans_select" ON public.subscription_plans;
CREATE POLICY "subscription_plans_select" ON public.subscription_plans
  FOR SELECT USING (is_active = true OR public.is_admin());

DROP POLICY IF EXISTS "subscriptions_admin_all" ON public.subscriptions;
DROP POLICY IF EXISTS "subscriptions_select" ON public.subscriptions;
CREATE POLICY "subscriptions_select" ON public.subscriptions
  FOR SELECT USING (subscriber_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "subscription_usage_admin_all" ON public.subscription_usage;
DROP POLICY IF EXISTS "subscription_usage_select" ON public.subscription_usage;
CREATE POLICY "subscription_usage_select" ON public.subscription_usage
  FOR SELECT USING (subscriber_id = auth.uid() OR public.is_admin());

REVOKE ALL ON TABLE public.subscription_plans FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.subscription_plans TO anon, authenticated;

REVOKE ALL ON TABLE public.subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.subscriptions TO authenticated;

REVOKE ALL ON TABLE public.subscription_usage FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.subscription_usage TO authenticated;

-- Re-assert column-scoped privileges on public.events (ensures published_at is never client-writable)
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

-- 5. CORE S10 FUNCTIONS (D3, D4, D6)

-- 5.1 Cron-independent single source of truth for effective plan
CREATE OR REPLACE FUNCTION public.effective_plan(p_user_id uuid)
RETURNS TABLE (
  plan_id uuid,
  plan_code text,
  target_role public.user_role,
  tier public.plan_tier,
  name_en text,
  name_bn text,
  can_transact boolean,
  max_events_lifetime int,
  max_events_per_month int,
  max_invites_per_event int,
  max_bids_per_month int,
  max_rfqs_per_month int,
  max_quotations_per_month int,
  max_active_services int,
  max_portfolio_images int,
  is_paid boolean,
  is_in_grace boolean,
  subscription_id uuid,
  subscription_status public.subscription_status,
  billing_cycle public.billing_cycle,
  current_period_start timestamptz,
  current_period_end timestamptz,
  grace_period_end timestamptz,
  cancel_at_period_end boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role public.user_role;
  v_sub record;
  v_has_sub boolean := false;
  v_free public.subscription_plans%ROWTYPE;
  v_now timestamptz := now();
  v_grace_end timestamptz;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN;
  END IF;

  SELECT p.role INTO v_role
  FROM public.profiles p
  WHERE p.id = p_user_id;

  IF NOT FOUND OR v_role NOT IN ('host', 'company', 'vendor') THEN
    RETURN;
  END IF;

  SELECT
    s.id AS sub_id,
    s.status AS sub_status,
    s.billing_cycle AS sub_billing_cycle,
    s.current_period_start AS sub_period_start,
    s.current_period_end AS sub_period_end,
    s.grace_period_end AS sub_grace_end,
    s.cancel_at_period_end AS sub_cancel_at_period_end,
    sp.id AS p_id,
    sp.code AS p_code,
    sp.target_role AS p_target_role,
    sp.tier AS p_tier,
    sp.name_en AS p_name_en,
    sp.name_bn AS p_name_bn,
    sp.can_transact AS p_can_transact,
    sp.max_events_lifetime AS p_max_events_lifetime,
    sp.max_events_per_month AS p_max_events_per_month,
    sp.max_invites_per_event AS p_max_invites_per_event,
    sp.max_bids_per_month AS p_max_bids_per_month,
    sp.max_rfqs_per_month AS p_max_rfqs_per_month,
    sp.max_quotations_per_month AS p_max_quotations_per_month,
    sp.max_active_services AS p_max_active_services,
    sp.max_portfolio_images AS p_max_portfolio_images
  INTO v_sub
  FROM public.subscriptions s
  JOIN public.subscription_plans sp ON sp.id = s.plan_id
  WHERE s.subscriber_id = p_user_id
    AND s.status IN ('trialing', 'active', 'past_due')
  ORDER BY s.created_at DESC
  LIMIT 1;

  v_has_sub := FOUND;

  IF v_has_sub AND v_sub.p_tier <> 'free' THEN
    v_grace_end := COALESCE(v_sub.sub_grace_end, v_sub.sub_period_end + interval '3 days');

    IF v_sub.sub_status IN ('active', 'trialing') AND v_now <= v_sub.sub_period_end THEN
      RETURN QUERY SELECT
        v_sub.p_id,
        v_sub.p_code,
        v_sub.p_target_role,
        v_sub.p_tier,
        v_sub.p_name_en,
        v_sub.p_name_bn,
        v_sub.p_can_transact,
        v_sub.p_max_events_lifetime,
        v_sub.p_max_events_per_month,
        v_sub.p_max_invites_per_event,
        v_sub.p_max_bids_per_month,
        v_sub.p_max_rfqs_per_month,
        v_sub.p_max_quotations_per_month,
        v_sub.p_max_active_services,
        v_sub.p_max_portfolio_images,
        true,
        false,
        v_sub.sub_id,
        v_sub.sub_status,
        v_sub.sub_billing_cycle,
        v_sub.sub_period_start,
        v_sub.sub_period_end,
        v_grace_end,
        v_sub.sub_cancel_at_period_end;
      RETURN;
    ELSIF v_sub.sub_status IN ('active', 'trialing', 'past_due') AND v_now <= v_grace_end THEN
      RETURN QUERY SELECT
        v_sub.p_id,
        v_sub.p_code,
        v_sub.p_target_role,
        v_sub.p_tier,
        v_sub.p_name_en,
        v_sub.p_name_bn,
        v_sub.p_can_transact,
        v_sub.p_max_events_lifetime,
        v_sub.p_max_events_per_month,
        v_sub.p_max_invites_per_event,
        v_sub.p_max_bids_per_month,
        v_sub.p_max_rfqs_per_month,
        v_sub.p_max_quotations_per_month,
        v_sub.p_max_active_services,
        v_sub.p_max_portfolio_images,
        true,
        true,
        v_sub.sub_id,
        v_sub.sub_status,
        v_sub.sub_billing_cycle,
        v_sub.sub_period_start,
        v_sub.sub_period_end,
        v_grace_end,
        v_sub.sub_cancel_at_period_end;
      RETURN;
    END IF;
  END IF;

  -- Fallback to the role's active free plan
  SELECT *
  INTO v_free
  FROM public.subscription_plans sp
  WHERE sp.target_role = v_role
    AND sp.tier = 'free'
    AND sp.is_active = true
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  RETURN QUERY SELECT
    v_free.id,
    v_free.code,
    v_free.target_role,
    v_free.tier,
    v_free.name_en,
    v_free.name_bn,
    v_free.can_transact,
    v_free.max_events_lifetime,
    v_free.max_events_per_month,
    v_free.max_invites_per_event,
    v_free.max_bids_per_month,
    v_free.max_rfqs_per_month,
    v_free.max_quotations_per_month,
    v_free.max_active_services,
    v_free.max_portfolio_images,
    false,
    false,
    CASE WHEN v_has_sub THEN v_sub.sub_id ELSE NULL::uuid END,
    CASE WHEN v_has_sub THEN v_sub.sub_status ELSE NULL::public.subscription_status END,
    CASE WHEN v_has_sub THEN v_sub.sub_billing_cycle ELSE NULL::public.billing_cycle END,
    CASE WHEN v_has_sub THEN v_sub.sub_period_start ELSE NULL::timestamptz END,
    CASE WHEN v_has_sub THEN v_sub.sub_period_end ELSE NULL::timestamptz END,
    CASE WHEN v_has_sub THEN v_sub.sub_grace_end ELSE NULL::timestamptz END,
    CASE WHEN v_has_sub THEN COALESCE(v_sub.sub_cancel_at_period_end, false) ELSE false END;
END;
$$;

REVOKE ALL ON FUNCTION public.effective_plan(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.effective_plan(uuid) TO service_role;

-- Safe SECURITY DEFINER wrappers so views and INVOKER triggers never require direct EXECUTE on effective_plan() (D3, D7)
CREATE OR REPLACE FUNCTION public.my_effective_plan_can_transact()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((
    SELECT ep.can_transact
    FROM public.effective_plan(auth.uid()) ep
    LIMIT 1
  ), false);
$$;

REVOKE ALL ON FUNCTION public.my_effective_plan_can_transact() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_effective_plan_can_transact() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.my_effective_max_portfolio_images()
RETURNS int
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT ep.max_portfolio_images
  FROM public.effective_plan(auth.uid()) ep
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.my_effective_max_portfolio_images() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_effective_max_portfolio_images() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.vendor_accepts_rfqs(p_vendor_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((
    SELECT ep.can_transact
    FROM public.vendors v
    CROSS JOIN LATERAL public.effective_plan(v.owner_id) ep
    WHERE v.id = p_vendor_id
      AND v.verification_status = 'verified'
      AND v.deleted_at IS NULL
    LIMIT 1
  ), false);
$$;

REVOKE ALL ON FUNCTION public.vendor_accepts_rfqs(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vendor_accepts_rfqs(uuid) TO anon, authenticated, service_role;

-- 5.2 Internal commission rate helper (D4)
CREATE OR REPLACE FUNCTION public.get_commission_rate(p_party text)
RETURNS numeric(5, 2)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_key text;
  v_rate numeric(5, 2);
BEGIN
  IF p_party = 'company' THEN
    v_key := 'commission_company_pct';
  ELSIF p_party = 'vendor' THEN
    v_key := 'commission_vendor_pct';
  ELSE
    RAISE EXCEPTION 'VALIDATION_ERROR: Party must be company or vendor'
      USING ERRCODE = '22023';
  END IF;

  SELECT ps.value_numeric
  INTO v_rate
  FROM public.platform_settings ps
  WHERE ps.key = v_key
  LIMIT 1;

  RETURN COALESCE(v_rate, 3.00);
END;
$$;

REVOKE ALL ON FUNCTION public.get_commission_rate(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_commission_rate(text) TO service_role;

-- 5.3 Admin commission rate setter (D4)
CREATE OR REPLACE FUNCTION public.admin_set_commission_rate(
  p_party text,
  p_pct numeric
)
RETURNS numeric(5, 2)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_key text;
  v_old_rate numeric(5, 2);
  v_new_rate numeric(5, 2);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: Only platform admins may update commission rates'
      USING ERRCODE = '42501';
  END IF;

  IF p_party = 'company' THEN
    v_key := 'commission_company_pct';
  ELSIF p_party = 'vendor' THEN
    v_key := 'commission_vendor_pct';
  ELSE
    RAISE EXCEPTION 'VALIDATION_ERROR: Party must be company or vendor'
      USING ERRCODE = '22023';
  END IF;

  IF p_pct IS NULL OR p_pct < 3.00 OR p_pct > 5.00 OR p_pct <> round(p_pct, 2) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Commission rate must be between 3.00 and 5.00 with at most 2 decimal places'
      USING ERRCODE = '22023';
  END IF;

  v_new_rate := round(p_pct, 2);

  SELECT ps.value_numeric
  INTO v_old_rate
  FROM public.platform_settings ps
  WHERE ps.key = v_key
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.platform_settings (key, value_numeric, updated_by)
    VALUES (v_key, v_new_rate, v_uid);
    v_old_rate := NULL;
  ELSE
    UPDATE public.platform_settings
    SET
      value_numeric = v_new_rate,
      updated_by = v_uid,
      updated_at = now()
    WHERE key = v_key;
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
    'admin',
    'commission_rate_updated',
    'platform_settings',
    NULL,
    jsonb_build_object('key', v_key, 'party', p_party, 'pct', v_old_rate),
    jsonb_build_object('key', v_key, 'party', p_party, 'pct', v_new_rate)
  );

  RETURN v_new_rate;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_commission_rate(text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_commission_rate(text, numeric) TO authenticated;

-- 5.4 Public pricing RPC (D4 — safe for anon & authenticated)
CREATE OR REPLACE FUNCTION public.get_public_pricing()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'plans',
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'code', sp.code,
          'targetRole', sp.target_role,
          'tier', sp.tier,
          'nameEn', sp.name_en,
          'nameBn', sp.name_bn,
          'priceMonthlyBdt', sp.price_monthly_bdt,
          'priceAnnualBdt', sp.price_annual_bdt,
          'canTransact', sp.can_transact,
          'maxEventsLifetime', sp.max_events_lifetime,
          'maxInvitesPerEvent', sp.max_invites_per_event,
          'maxBidsPerMonth', sp.max_bids_per_month,
          'maxRfqsPerMonth', sp.max_rfqs_per_month,
          'maxQuotationsPerMonth', sp.max_quotations_per_month,
          'maxActiveServices', sp.max_active_services,
          'maxPortfolioImages', sp.max_portfolio_images
        )
        ORDER BY
          CASE sp.target_role
            WHEN 'host' THEN 1
            WHEN 'company' THEN 2
            WHEN 'vendor' THEN 3
            ELSE 4
          END,
          sp.price_monthly_bdt ASC
      )
      FROM public.subscription_plans sp
      WHERE sp.is_active = true
    ), '[]'::jsonb),
    'commission',
    jsonb_build_object(
      'companyPct', public.get_commission_rate('company'),
      'vendorPct', public.get_commission_rate('vendor'),
      'minPct', 3.00,
      'maxPct', 5.00
    )
  );
$$;

REVOKE ALL ON FUNCTION public.get_public_pricing() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_pricing() TO anon, authenticated, service_role;

-- 5.5 Authenticated caller subscription summary wrapper (D3)
CREATE OR REPLACE FUNCTION public.get_my_subscription_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_ep record;
  v_cancelled_at timestamptz := NULL;
  v_paid_plan public.subscription_plans%ROWTYPE;
  v_usage public.subscription_usage%ROWTYPE;
  v_month date := date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_now timestamptz := now();
  v_lifetime_published int := 0;
  v_active_services int := 0;
  v_days_remaining int := 0;
  v_grace_days_remaining int := 0;
  v_expiring_soon boolean := false;
  v_commission_pct numeric(5, 2) := 0.00;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT p.role INTO v_role
  FROM public.profiles p
  WHERE p.id = v_uid AND p.is_active = true AND p.deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN: Active profile required' USING ERRCODE = '42501';
  END IF;

  IF v_role = 'admin' THEN
    RETURN jsonb_build_object(
      'userId', v_uid,
      'role', 'admin',
      'effectivePlanCode', 'admin',
      'effectiveTier', 'admin',
      'effectivePlanNameEn', 'Platform Admin',
      'effectivePlanNameBn', 'প্ল্যাটফর্ম অ্যাডমিন',
      'canTransact', false,
      'isPaid', false,
      'isInGrace', false,
      'expiringSoon', false,
      'daysRemaining', 0,
      'graceDaysRemaining', 0,
      'subscriptionId', NULL,
      'subscriptionStatus', NULL,
      'billingCycle', NULL,
      'currentPeriodStart', NULL,
      'currentPeriodEnd', NULL,
      'gracePeriodEnd', NULL,
      'cancelAtPeriodEnd', false,
      'cancelledAt', NULL,
      'limits', jsonb_build_object(
        'maxEventsLifetime', NULL,
        'maxInvitesPerEvent', NULL,
        'maxBidsPerMonth', NULL,
        'maxRfqsPerMonth', NULL,
        'maxQuotationsPerMonth', NULL,
        'maxActiveServices', NULL,
        'maxPortfolioImages', 0
      ),
      'usage', jsonb_build_object(
        'periodMonth', to_char(v_month, 'YYYY-MM-DD'),
        'eventsPostedCount', 0,
        'bidsSubmittedCount', 0,
        'rfqsSentCount', 0,
        'quotationsSubmittedCount', 0,
        'lifetimeEventsPublished', 0,
        'activeServicesCount', 0
      ),
      'paidPlanOption', NULL,
      'commissionRatePct', 0
    );
  END IF;

  SELECT * INTO v_ep
  FROM public.effective_plan(v_uid)
  LIMIT 1;

  IF v_ep.subscription_id IS NOT NULL THEN
    SELECT s.cancelled_at INTO v_cancelled_at
    FROM public.subscriptions s
    WHERE s.id = v_ep.subscription_id;
  END IF;

  SELECT * INTO v_usage
  FROM public.subscription_usage su
  WHERE su.subscriber_id = v_uid
    AND su.period_month = v_month;

  IF v_role = 'host' THEN
    SELECT count(*)::int INTO v_lifetime_published
    FROM public.events e
    WHERE e.host_id = v_uid
      AND e.published_at IS NOT NULL;
  ELSIF v_role = 'vendor' THEN
    SELECT count(*)::int INTO v_active_services
    FROM public.vendor_services vs
    JOIN public.vendors v ON v.id = vs.vendor_id
    WHERE v.owner_id = v_uid
      AND v.deleted_at IS NULL
      AND vs.is_active = true
      AND vs.deleted_at IS NULL;
  END IF;

  IF v_ep.is_paid AND v_ep.current_period_end IS NOT NULL THEN
    IF v_ep.is_in_grace THEN
      v_days_remaining := 0;
      v_grace_days_remaining := GREATEST(
        1,
        CEIL(EXTRACT(EPOCH FROM (COALESCE(v_ep.grace_period_end, v_ep.current_period_end + interval '3 days') - v_now)) / 86400.0)::int
      );
      v_expiring_soon := true;
    ELSE
      v_days_remaining := GREATEST(
        0,
        CEIL(EXTRACT(EPOCH FROM (v_ep.current_period_end - v_now)) / 86400.0)::int
      );
      v_grace_days_remaining := 3;
      v_expiring_soon := (v_ep.current_period_end - v_now) <= interval '7 days';
    END IF;
  END IF;

  SELECT * INTO v_paid_plan
  FROM public.subscription_plans sp
  WHERE sp.target_role = v_role
    AND sp.tier <> 'free'
    AND sp.is_active = true
  LIMIT 1;

  IF v_role = 'company' THEN
    v_commission_pct := public.get_commission_rate('company');
  ELSIF v_role = 'vendor' THEN
    v_commission_pct := public.get_commission_rate('vendor');
  ELSE
    v_commission_pct := 0.00;
  END IF;

  RETURN jsonb_build_object(
    'userId', v_uid,
    'role', v_role,
    'effectivePlanCode', v_ep.plan_code,
    'effectiveTier', v_ep.tier,
    'effectivePlanNameEn', v_ep.name_en,
    'effectivePlanNameBn', v_ep.name_bn,
    'canTransact', v_ep.can_transact,
    'isPaid', v_ep.is_paid,
    'isInGrace', v_ep.is_in_grace,
    'expiringSoon', v_expiring_soon,
    'daysRemaining', v_days_remaining,
    'graceDaysRemaining', v_grace_days_remaining,
    'subscriptionId', v_ep.subscription_id,
    'subscriptionStatus', v_ep.subscription_status,
    'billingCycle', v_ep.billing_cycle,
    'currentPeriodStart', v_ep.current_period_start,
    'currentPeriodEnd', v_ep.current_period_end,
    'gracePeriodEnd', v_ep.grace_period_end,
    'cancelAtPeriodEnd', COALESCE(v_ep.cancel_at_period_end, false),
    'cancelledAt', v_cancelled_at,
    'limits', jsonb_build_object(
      'maxEventsLifetime', v_ep.max_events_lifetime,
      'maxInvitesPerEvent', v_ep.max_invites_per_event,
      'maxBidsPerMonth', v_ep.max_bids_per_month,
      'maxRfqsPerMonth', v_ep.max_rfqs_per_month,
      'maxQuotationsPerMonth', v_ep.max_quotations_per_month,
      'maxActiveServices', v_ep.max_active_services,
      'maxPortfolioImages', v_ep.max_portfolio_images
    ),
    'usage', jsonb_build_object(
      'periodMonth', to_char(v_month, 'YYYY-MM-DD'),
      'eventsPostedCount', COALESCE(v_usage.events_posted_count, 0),
      'bidsSubmittedCount', COALESCE(v_usage.bids_submitted_count, 0),
      'rfqsSentCount', COALESCE(v_usage.rfqs_sent_count, 0),
      'quotationsSubmittedCount', COALESCE(v_usage.quotations_submitted_count, 0),
      'lifetimeEventsPublished', v_lifetime_published,
      'activeServicesCount', v_active_services
    ),
    'paidPlanOption', CASE
      WHEN v_paid_plan.id IS NULL THEN NULL
      ELSE jsonb_build_object(
        'code', v_paid_plan.code,
        'nameEn', v_paid_plan.name_en,
        'nameBn', v_paid_plan.name_bn,
        'priceMonthlyBdt', v_paid_plan.price_monthly_bdt,
        'priceAnnualBdt', v_paid_plan.price_annual_bdt
      )
    END,
    'commissionRatePct', v_commission_pct
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_subscription_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_subscription_summary() TO authenticated;

-- 5.6 Owner-only cancel-at-period-end & resume RPCs (D6)
CREATE OR REPLACE FUNCTION public.schedule_cancel_at_period_end()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_sub record;
  v_cancelled_at timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT p.role INTO v_role
  FROM public.profiles p
  WHERE p.id = v_uid AND p.is_active = true AND p.deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND OR v_role NOT IN ('host', 'company', 'vendor') THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active subscriber accounts may cancel subscriptions'
      USING ERRCODE = '42501';
  END IF;

  SELECT s.*, sp.tier AS plan_tier, sp.code AS plan_code
  INTO v_sub
  FROM public.subscriptions s
  JOIN public.subscription_plans sp ON sp.id = s.plan_id
  WHERE s.subscriber_id = v_uid
    AND s.status IN ('trialing', 'active', 'past_due')
  ORDER BY s.created_at DESC
  LIMIT 1
  FOR UPDATE OF s;

  IF NOT FOUND OR v_sub.plan_tier = 'free' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Only an active paid subscription can be cancelled'
      USING ERRCODE = '22023';
  END IF;

  IF v_sub.status NOT IN ('active', 'trialing') OR now() > v_sub.current_period_end THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Subscription period has already ended'
      USING ERRCODE = '22023';
  END IF;

  v_cancelled_at := COALESCE(v_sub.cancelled_at, now());

  UPDATE public.subscriptions
  SET
    cancel_at_period_end = true,
    cancelled_at = v_cancelled_at
  WHERE id = v_sub.id;

  RETURN jsonb_build_object(
    'subscriptionId', v_sub.id,
    'planCode', v_sub.plan_code,
    'cancelAtPeriodEnd', true,
    'cancelledAt', v_cancelled_at,
    'currentPeriodEnd', v_sub.current_period_end
  );
END;
$$;

REVOKE ALL ON FUNCTION public.schedule_cancel_at_period_end() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.schedule_cancel_at_period_end() TO authenticated;

CREATE OR REPLACE FUNCTION public.resume_subscription()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_sub record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT p.role INTO v_role
  FROM public.profiles p
  WHERE p.id = v_uid AND p.is_active = true AND p.deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND OR v_role NOT IN ('host', 'company', 'vendor') THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active subscriber accounts may resume subscriptions'
      USING ERRCODE = '42501';
  END IF;

  SELECT s.*, sp.tier AS plan_tier, sp.code AS plan_code
  INTO v_sub
  FROM public.subscriptions s
  JOIN public.subscription_plans sp ON sp.id = s.plan_id
  WHERE s.subscriber_id = v_uid
    AND s.status IN ('trialing', 'active', 'past_due')
  ORDER BY s.created_at DESC
  LIMIT 1
  FOR UPDATE OF s;

  IF NOT FOUND OR v_sub.plan_tier = 'free' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Only an active paid subscription can be resumed'
      USING ERRCODE = '22023';
  END IF;

  IF v_sub.status NOT IN ('active', 'trialing') OR now() > v_sub.current_period_end THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: Subscription period has already ended'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.subscriptions
  SET
    cancel_at_period_end = false,
    cancelled_at = NULL,
    scheduled_downgrade_plan_id = NULL
  WHERE id = v_sub.id;

  RETURN jsonb_build_object(
    'subscriptionId', v_sub.id,
    'planCode', v_sub.plan_code,
    'cancelAtPeriodEnd', false,
    'currentPeriodEnd', v_sub.current_period_end
  );
END;
$$;

REVOKE ALL ON FUNCTION public.resume_subscription() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resume_subscription() TO authenticated;

-- 5.7 Service-role-only activate_subscription (D6)
CREATE OR REPLACE FUNCTION public.activate_subscription(
  p_user_id uuid,
  p_plan_code text,
  p_billing_cycle public.billing_cycle DEFAULT 'monthly',
  p_period_start timestamptz DEFAULT now()
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_plan public.subscription_plans%ROWTYPE;
  v_current record;
  v_now timestamptz := COALESCE(p_period_start, now());
  v_duration interval;
  v_grace_end timestamptz;
  v_new_end timestamptz;
  v_sub_id uuid;
BEGIN
  IF p_user_id IS NULL OR NULLIF(btrim(COALESCE(p_plan_code, '')), '') IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: user_id and plan_code are required'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = p_user_id AND is_active = true AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND OR v_profile.role NOT IN ('host', 'company', 'vendor') THEN
    RAISE EXCEPTION 'NOT_FOUND: Active subscriber profile not found'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_plan
  FROM public.subscription_plans sp
  WHERE sp.code = btrim(p_plan_code)
    AND sp.is_active = true
  LIMIT 1;

  IF NOT FOUND OR v_plan.tier = 'free' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Target plan must be an active paid plan'
      USING ERRCODE = '22023';
  END IF;

  IF v_plan.target_role <> v_profile.role THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Plan % does not match user role %', v_plan.code, v_profile.role
      USING ERRCODE = '22023';
  END IF;

  v_duration := CASE
    WHEN p_billing_cycle = 'annual' THEN interval '365 days'
    ELSE interval '30 days'
  END;

  SELECT s.*, sp.tier AS plan_tier
  INTO v_current
  FROM public.subscriptions s
  JOIN public.subscription_plans sp ON sp.id = s.plan_id
  WHERE s.subscriber_id = p_user_id
    AND s.status IN ('trialing', 'active', 'past_due')
  ORDER BY s.created_at DESC
  LIMIT 1
  FOR UPDATE OF s;

  IF FOUND THEN
    IF v_current.plan_tier <> 'free' THEN
      v_grace_end := COALESCE(v_current.grace_period_end, v_current.current_period_end + interval '3 days');
      IF v_now <= v_grace_end THEN
        -- Extend from existing current_period_end when still active or in grace
        v_new_end := v_current.current_period_end + v_duration;
        UPDATE public.subscriptions
        SET
          plan_id = v_plan.id,
          billing_cycle = p_billing_cycle,
          status = 'active',
          current_period_end = v_new_end,
          grace_period_end = NULL,
          cancel_at_period_end = false,
          scheduled_downgrade_plan_id = NULL,
          cancelled_at = NULL
        WHERE id = v_current.id;
        RETURN v_current.id;
      END IF;
    END IF;

    UPDATE public.subscriptions
    SET status = 'expired'
    WHERE id = v_current.id;
  END IF;

  INSERT INTO public.subscriptions (
    subscriber_id,
    plan_id,
    billing_cycle,
    status,
    current_period_start,
    current_period_end,
    grace_period_end,
    cancel_at_period_end,
    scheduled_downgrade_plan_id,
    cancelled_at
  ) VALUES (
    p_user_id,
    v_plan.id,
    p_billing_cycle,
    'active',
    v_now,
    v_now + v_duration,
    NULL,
    false,
    NULL,
    NULL
  )
  RETURNING id INTO v_sub_id;

  RETURN v_sub_id;
END;
$$;

REVOKE ALL ON FUNCTION public.activate_subscription(uuid, text, public.billing_cycle, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_subscription(uuid, text, public.billing_cycle, timestamptz) TO service_role;

-- 5.8 Admin grant & revoke subscription RPCs (D6, D8)
CREATE OR REPLACE FUNCTION public.admin_grant_subscription(
  p_user_id uuid,
  p_plan_code text,
  p_days int,
  p_status public.subscription_status,
  p_reason text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_plan public.subscription_plans%ROWTYPE;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_now timestamptz := now();
  v_old_sub jsonb;
  v_existing_paid_end timestamptz := NULL;
  v_current record;
  v_sub_id uuid;
BEGIN
  IF v_admin_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: Only platform admins may grant subscriptions'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Target user_id is required' USING ERRCODE = '22023';
  END IF;

  IF p_days IS NULL OR p_days < 1 OR p_days > 365 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Grant duration must be between 1 and 365 days'
      USING ERRCODE = '22023';
  END IF;

  IF p_status IS NULL OR p_status NOT IN ('trialing', 'active') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Grant status must be trialing or active'
      USING ERRCODE = '22023';
  END IF;

  IF v_reason IS NULL OR char_length(v_reason) < 3 OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Audit reason must be between 3 and 500 characters'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = p_user_id AND is_active = true AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND OR v_profile.role NOT IN ('host', 'company', 'vendor') THEN
    RAISE EXCEPTION 'NOT_FOUND: Active subscriber account not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_plan
  FROM public.subscription_plans sp
  WHERE sp.code = btrim(COALESCE(p_plan_code, ''))
    AND sp.is_active = true
  LIMIT 1;

  IF NOT FOUND OR v_plan.tier = 'free' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Granted plan must be an active paid plan'
      USING ERRCODE = '22023';
  END IF;

  IF v_plan.target_role <> v_profile.role THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Plan % does not match user role %', v_plan.code, v_profile.role
      USING ERRCODE = '22023';
  END IF;

  SELECT
    s.id,
    s.status,
    s.current_period_end,
    s.grace_period_end,
    sp.code AS plan_code,
    sp.tier AS plan_tier
  INTO v_current
  FROM public.subscriptions s
  JOIN public.subscription_plans sp ON sp.id = s.plan_id
  WHERE s.subscriber_id = p_user_id
    AND s.status IN ('trialing', 'active', 'past_due')
  ORDER BY s.created_at DESC
  LIMIT 1
  FOR UPDATE OF s;

  IF FOUND THEN
    v_old_sub := jsonb_build_object(
      'subscription_id', v_current.id,
      'plan_code', v_current.plan_code,
      'status', v_current.status,
      'current_period_end', v_current.current_period_end
    );
    IF v_current.plan_tier <> 'free'
       AND v_now <= COALESCE(v_current.grace_period_end, v_current.current_period_end + interval '3 days') THEN
      v_existing_paid_end := v_current.current_period_end;
    END IF;
  ELSE
    v_old_sub := NULL;
  END IF;

  v_sub_id := public.activate_subscription(p_user_id, v_plan.code, 'monthly', v_now);

  UPDATE public.subscriptions
  SET
    status = p_status,
    current_period_end = COALESCE(v_existing_paid_end, v_now) + make_interval(days => p_days),
    grace_period_end = NULL,
    cancel_at_period_end = false,
    cancelled_at = NULL,
    scheduled_downgrade_plan_id = NULL
  WHERE id = v_sub_id;

  INSERT INTO public.audit_logs (
    actor_id,
    actor_role,
    action,
    entity_type,
    entity_id,
    old_values,
    new_values
  ) VALUES (
    v_admin_uid,
    'admin',
    'subscription_granted',
    'subscription',
    v_sub_id,
    v_old_sub,
    jsonb_build_object(
      'user_id', p_user_id,
      'plan_code', v_plan.code,
      'status', p_status,
      'days', p_days,
      'reason', v_reason
    )
  );

  RETURN v_sub_id;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_grant_subscription(uuid, text, int, public.subscription_status, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_grant_subscription(uuid, text, int, public.subscription_status, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_revoke_subscription(
  p_user_id uuid,
  p_reason text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_current record;
  v_free_plan public.subscription_plans%ROWTYPE;
  v_new_sub_id uuid;
  v_paused_count int := 0;
  v_vendor_id uuid;
BEGIN
  IF v_admin_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: Only platform admins may revoke subscriptions'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Target user_id is required' USING ERRCODE = '22023';
  END IF;

  IF v_reason IS NULL OR char_length(v_reason) < 3 OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Audit reason must be between 3 and 500 characters'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = p_user_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND OR v_profile.role NOT IN ('host', 'company', 'vendor') THEN
    RAISE EXCEPTION 'NOT_FOUND: Subscriber account not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT s.*, sp.code AS plan_code, sp.tier AS plan_tier
  INTO v_current
  FROM public.subscriptions s
  JOIN public.subscription_plans sp ON sp.id = s.plan_id
  WHERE s.subscriber_id = p_user_id
    AND s.status IN ('trialing', 'active', 'past_due')
  ORDER BY s.created_at DESC
  LIMIT 1
  FOR UPDATE OF s;

  IF NOT FOUND OR v_current.plan_tier = 'free' THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: User does not have a paid subscription to revoke'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_free_plan
  FROM public.subscription_plans sp
  WHERE sp.target_role = v_profile.role
    AND sp.tier = 'free'
    AND sp.is_active = true
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INTERNAL_ERROR: Free fallback plan missing for role %', v_profile.role
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.subscriptions
  SET
    status = 'cancelled',
    cancelled_at = COALESCE(cancelled_at, now())
  WHERE id = v_current.id;

  INSERT INTO public.subscriptions (
    subscriber_id,
    plan_id,
    billing_cycle,
    status,
    current_period_start,
    current_period_end
  ) VALUES (
    p_user_id,
    v_free_plan.id,
    'monthly',
    'active',
    now(),
    now() + interval '100 years'
  )
  RETURNING id INTO v_new_sub_id;

  -- Pause excess active vendor services above free cap (keep oldest created_at active)
  IF v_profile.role = 'vendor' AND v_free_plan.max_active_services IS NOT NULL THEN
    SELECT id INTO v_vendor_id
    FROM public.vendors
    WHERE owner_id = p_user_id AND deleted_at IS NULL
    FOR UPDATE;

    IF FOUND THEN
      WITH ranked AS (
        SELECT
          vs.id,
          row_number() OVER (ORDER BY vs.created_at ASC, vs.id ASC) AS rn
        FROM public.vendor_services vs
        WHERE vs.vendor_id = v_vendor_id
          AND vs.is_active = true
          AND vs.deleted_at IS NULL
      ),
      paused AS (
        UPDATE public.vendor_services vs
        SET is_active = false
        FROM ranked r
        WHERE vs.id = r.id
          AND r.rn > v_free_plan.max_active_services
        RETURNING vs.id
      )
      SELECT count(*)::int INTO v_paused_count FROM paused;
    END IF;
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
    v_admin_uid,
    'admin',
    'subscription_revoked',
    'subscription',
    v_current.id,
    jsonb_build_object(
      'user_id', p_user_id,
      'plan_code', v_current.plan_code,
      'status', v_current.status,
      'current_period_end', v_current.current_period_end
    ),
    jsonb_build_object(
      'user_id', p_user_id,
      'plan_code', v_free_plan.code,
      'new_subscription_id', v_new_sub_id,
      'services_paused', v_paused_count,
      'reason', v_reason
    )
  );

  RETURN v_new_sub_id;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_revoke_subscription(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_revoke_subscription(uuid, text) TO authenticated;

-- 5.9 Admin user subscription search RPC (D8)
CREATE OR REPLACE FUNCTION public.admin_search_user_subscriptions(
  p_query text DEFAULT NULL,
  p_limit int DEFAULT 20
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_q text := NULLIF(btrim(COALESCE(p_query, '')), '');
  v_q_escaped text;
  v_limit int := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
  v_month date := date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka')::date;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: Only platform admins may search subscriber accounts'
      USING ERRCODE = '42501';
  END IF;

  IF v_q IS NOT NULL THEN
    v_q_escaped := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_');
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(row_obj ORDER BY created_at DESC)
    FROM (
      SELECT
        p.created_at,
        jsonb_build_object(
          'userId', p.id,
          'email', p.email,
          'fullName', p.full_name,
          'role', p.role,
          'isActive', p.is_active,
          'effectivePlanCode', ep.plan_code,
          'effectivePlanNameEn', ep.name_en,
          'effectivePlanNameBn', ep.name_bn,
          'isPaid', ep.is_paid,
          'isInGrace', ep.is_in_grace,
          'subscriptionStatus', ep.subscription_status,
          'billingCycle', ep.billing_cycle,
          'currentPeriodStart', ep.current_period_start,
          'currentPeriodEnd', ep.current_period_end,
          'gracePeriodEnd', ep.grace_period_end,
          'cancelAtPeriodEnd', COALESCE(ep.cancel_at_period_end, false),
          'usage', jsonb_build_object(
            'eventsPostedCount', COALESCE(su.events_posted_count, 0),
            'bidsSubmittedCount', COALESCE(su.bids_submitted_count, 0),
            'rfqsSentCount', COALESCE(su.rfqs_sent_count, 0),
            'quotationsSubmittedCount', COALESCE(su.quotations_submitted_count, 0),
            'lifetimeEventsPublished', CASE
              WHEN p.role = 'host' THEN (
                SELECT count(*)::int FROM public.events e
                WHERE e.host_id = p.id AND e.published_at IS NOT NULL
              )
              ELSE 0
            END
          )
        ) AS row_obj
      FROM public.profiles p
      LEFT JOIN LATERAL public.effective_plan(p.id) ep ON true
      LEFT JOIN public.subscription_usage su
        ON su.subscriber_id = p.id
       AND su.period_month = v_month
      WHERE p.role IN ('host', 'company', 'vendor')
        AND p.deleted_at IS NULL
        AND (
          v_q IS NULL
          OR p.email ILIKE ('%' || v_q_escaped || '%') ESCAPE '\'
          OR p.full_name ILIKE ('%' || v_q_escaped || '%') ESCAPE '\'
        )
      ORDER BY p.created_at DESC
      LIMIT v_limit
    ) sub
  ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_search_user_subscriptions(text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_search_user_subscriptions(text, int) TO authenticated;

-- 5.10 Service-role-only idempotent expiry & reminder processor (D6)
CREATE OR REPLACE FUNCTION public.process_subscription_expiries()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_sub record;
  v_fallback_plan public.subscription_plans%ROWTYPE;
  v_vendor_id uuid;
  v_paused_now int;
  v_period_end_iso text;
  v_window text;
  v_moved_to_grace int := 0;
  v_downgraded_to_free int := 0;
  v_services_paused int := 0;
  v_reminders_7d int := 0;
  v_reminders_1d int := 0;
  v_reminders_grace int := 0;
BEGIN
  -- Pass 1: Active/trialing paid subscriptions whose period ended and are now inside the 3-day grace window
  FOR v_sub IN
    SELECT
      s.id,
      s.subscriber_id,
      s.current_period_end,
      s.grace_period_end,
      p.role,
      sp.name_en AS plan_name_en
    FROM public.subscriptions s
    JOIN public.subscription_plans sp ON sp.id = s.plan_id
    JOIN public.profiles p ON p.id = s.subscriber_id
    WHERE sp.tier <> 'free'
      AND s.status IN ('trialing', 'active')
      AND s.current_period_end < v_now
      AND v_now <= COALESCE(s.grace_period_end, s.current_period_end + interval '3 days')
    FOR UPDATE OF s
  LOOP
    UPDATE public.subscriptions
    SET
      status = 'past_due',
      grace_period_end = COALESCE(grace_period_end, current_period_end + interval '3 days')
    WHERE id = v_sub.id;

    v_moved_to_grace := v_moved_to_grace + 1;
    v_period_end_iso := to_char(v_sub.current_period_end AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');

    IF NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.recipient_id = v_sub.subscriber_id
        AND n.type = 'subscription_expiring'
        AND n.entity_id = v_sub.id
        AND n.params ->> 'window' = 'grace_start'
        AND n.params ->> 'period_end' = v_period_end_iso
    ) THEN
      PERFORM public.create_notification(
        v_sub.subscriber_id,
        'subscription_expiring'::public.notification_type,
        'Subscription grace period started',
        'Your ' || v_sub.plan_name_en || ' plan period ended. You have 3 days of grace before returning to the free plan.',
        '/settings/subscription',
        'subscription',
        v_sub.id,
        jsonb_build_object(
          'window', 'grace_start',
          'period_end', v_period_end_iso,
          'plan_name', v_sub.plan_name_en
        )
      );
      v_reminders_grace := v_reminders_grace + 1;
    END IF;
  END LOOP;

  -- Pass 2: Paid subscriptions whose 3-day grace window has ended -> fall back to free (or scheduled plan)
  FOR v_sub IN
    SELECT
      s.id,
      s.subscriber_id,
      s.cancel_at_period_end,
      s.scheduled_downgrade_plan_id,
      p.role
    FROM public.subscriptions s
    JOIN public.subscription_plans sp ON sp.id = s.plan_id
    JOIN public.profiles p ON p.id = s.subscriber_id
    WHERE sp.tier <> 'free'
      AND s.status IN ('trialing', 'active', 'past_due')
      AND v_now > COALESCE(s.grace_period_end, s.current_period_end + interval '3 days')
    FOR UPDATE OF s
  LOOP
    v_fallback_plan := NULL;

    IF v_sub.scheduled_downgrade_plan_id IS NOT NULL THEN
      SELECT * INTO v_fallback_plan
      FROM public.subscription_plans sp
      WHERE sp.id = v_sub.scheduled_downgrade_plan_id
        AND sp.is_active = true
      LIMIT 1;
    END IF;

    IF v_fallback_plan.id IS NULL THEN
      SELECT * INTO v_fallback_plan
      FROM public.subscription_plans sp
      WHERE sp.target_role = v_sub.role
        AND sp.tier = 'free'
        AND sp.is_active = true
      LIMIT 1;
    END IF;

    UPDATE public.subscriptions
    SET status = CASE WHEN v_sub.cancel_at_period_end THEN 'cancelled'::public.subscription_status ELSE 'expired'::public.subscription_status END
    WHERE id = v_sub.id;

    IF v_fallback_plan.id IS NOT NULL THEN
      INSERT INTO public.subscriptions (
        subscriber_id,
        plan_id,
        billing_cycle,
        status,
        current_period_start,
        current_period_end
      ) VALUES (
        v_sub.subscriber_id,
        v_fallback_plan.id,
        'monthly',
        'active',
        v_now,
        v_now + interval '100 years'
      );

      IF v_sub.role = 'vendor' AND v_fallback_plan.max_active_services IS NOT NULL THEN
        SELECT v.id INTO v_vendor_id
        FROM public.vendors v
        WHERE v.owner_id = v_sub.subscriber_id
          AND v.deleted_at IS NULL
        FOR UPDATE;

        IF FOUND THEN
          WITH ranked AS (
            SELECT
              vs.id,
              row_number() OVER (ORDER BY vs.created_at ASC, vs.id ASC) AS rn
            FROM public.vendor_services vs
            WHERE vs.vendor_id = v_vendor_id
              AND vs.is_active = true
              AND vs.deleted_at IS NULL
          ),
          paused AS (
            UPDATE public.vendor_services vs
            SET is_active = false
            FROM ranked r
            WHERE vs.id = r.id
              AND r.rn > v_fallback_plan.max_active_services
            RETURNING vs.id
          )
          SELECT count(*)::int INTO v_paused_now FROM paused;
          v_services_paused := v_services_paused + COALESCE(v_paused_now, 0);
        END IF;
      END IF;
    END IF;

    v_downgraded_to_free := v_downgraded_to_free + 1;
  END LOOP;

  -- Pass 3: 7-day and 1-day expiry reminders (strictly once per period per window)
  FOR v_sub IN
    SELECT
      s.id,
      s.subscriber_id,
      s.current_period_end,
      sp.name_en AS plan_name_en
    FROM public.subscriptions s
    JOIN public.subscription_plans sp ON sp.id = s.plan_id
    WHERE sp.tier <> 'free'
      AND s.status IN ('trialing', 'active')
      AND s.current_period_end > v_now
      AND s.current_period_end <= v_now + interval '7 days'
  LOOP
    v_window := CASE
      WHEN v_sub.current_period_end <= v_now + interval '1 day' THEN '1d'
      ELSE '7d'
    END;
    v_period_end_iso := to_char(v_sub.current_period_end AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');

    IF NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.recipient_id = v_sub.subscriber_id
        AND n.type = 'subscription_expiring'
        AND n.entity_id = v_sub.id
        AND n.params ->> 'window' = v_window
        AND n.params ->> 'period_end' = v_period_end_iso
    ) THEN
      PERFORM public.create_notification(
        v_sub.subscriber_id,
        'subscription_expiring'::public.notification_type,
        CASE
          WHEN v_window = '1d' THEN 'Subscription ends in 1 day'
          ELSE 'Subscription expiring in 7 days'
        END,
        CASE
          WHEN v_window = '1d' THEN 'Your ' || v_sub.plan_name_en || ' period ends within 24 hours. Visit subscription settings to manage your plan.'
          ELSE 'Your ' || v_sub.plan_name_en || ' period ends within 7 days. Visit subscription settings to review your plan.'
        END,
        '/settings/subscription',
        'subscription',
        v_sub.id,
        jsonb_build_object(
          'window', v_window,
          'period_end', v_period_end_iso,
          'plan_name', v_sub.plan_name_en
        )
      );

      IF v_window = '1d' THEN
        v_reminders_1d := v_reminders_1d + 1;
      ELSE
        v_reminders_7d := v_reminders_7d + 1;
      END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'moved_to_grace', v_moved_to_grace,
    'downgraded_to_free', v_downgraded_to_free,
    'services_paused', v_services_paused,
    'reminders_7d', v_reminders_7d,
    'reminders_1d', v_reminders_1d,
    'reminders_grace', v_reminders_grace
  );
END;
$$;

REVOKE ALL ON FUNCTION public.process_subscription_expiries() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_subscription_expiries() TO service_role;

-- 6. UPDATE EXISTING FUNCTIONS, VIEWS & TRIGGERS FOR S10 (D3, D4, D5, D7)

-- 6.1 Protect events.published_at from direct non-admin client tampering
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
         OR NEW.published_at IS NOT NULL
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
       OR NEW.published_at IS DISTINCT FROM OLD.published_at
       OR NEW.ready_for_completion_at IS DISTINCT FROM OLD.ready_for_completion_at
       OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
       OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
      RAISE EXCEPTION 'FORBIDDEN: Protected event columns cannot be modified directly'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.status = 'published' THEN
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

-- 6.2 consume_monthly_quota using effective_plan() (D3, D5)
-- Note: For 'rfq', lapsed companies fulfilling an already-awarded event retain the 200/mo fair-use cap.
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
  v_ep record;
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

  PERFORM 1
  FROM public.subscription_usage
  WHERE subscriber_id = p_user_id AND period_month = v_month
  FOR UPDATE;

  SELECT * INTO v_ep
  FROM public.effective_plan(p_user_id)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  v_limit := CASE p_quota_type
    WHEN 'event' THEN NULL
    WHEN 'bid' THEN v_ep.max_bids_per_month
    WHEN 'rfq' THEN CASE
      WHEN COALESCE(v_ep.can_transact, false) THEN v_ep.max_rfqs_per_month
      ELSE COALESCE((SELECT sp.max_rfqs_per_month FROM public.subscription_plans sp WHERE sp.code = 'company_pro' LIMIT 1), 200)
    END
    WHEN 'quotation' THEN v_ep.max_quotations_per_month
  END;

  IF p_quota_type = 'event' THEN
    UPDATE public.subscription_usage
    SET events_posted_count = events_posted_count + 1
    WHERE subscriber_id = p_user_id AND period_month = v_month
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

-- 6.3 publish_event: locks host profile FOR UPDATE, enforces 5 lifetime free events, removes invite-only plan block (D5)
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
  v_max_lifetime int;
  v_published_count int;
  v_quota_ok boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  -- Lock host profile row FIRST so concurrent publishes serialize safely on lifetime count (D5)
  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid AND is_active = true AND deleted_at IS NULL
  FOR UPDATE;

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

  SELECT ep.max_events_lifetime INTO v_max_lifetime
  FROM public.effective_plan(v_uid) ep
  LIMIT 1;

  IF v_max_lifetime IS NOT NULL THEN
    SELECT count(*)::int INTO v_published_count
    FROM public.events e
    WHERE e.host_id = v_uid
      AND e.published_at IS NOT NULL;

    IF v_published_count >= v_max_lifetime THEN
      RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED: Your 5 free lifetime published events are used. Upgrade to Host Monthly to continue publishing.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  UPDATE public.events
  SET
    status = 'published',
    published_at = COALESCE(published_at, now())
  WHERE id = p_event_id;

  -- Metering only (unlimited monthly events in S10)
  v_quota_ok := public.consume_monthly_quota(v_uid, 'event');

  RETURN 'published'::public.event_status;
END;
$$;

REVOKE ALL ON FUNCTION public.publish_event(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_event(uuid) TO authenticated;

-- 6.4 set_event_invite_only: open to all hosts (D5)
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

  UPDATE public.events
  SET is_invite_only = p_value
  WHERE id = p_event_id;

  RETURN p_value;
END;
$$;

REVOKE ALL ON FUNCTION public.set_event_invite_only(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_event_invite_only(uuid, boolean) TO authenticated;

-- 6.5 invite_company_to_event: uses effective_plan().max_invites_per_event (10 for both host plans)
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

  SELECT ep.max_invites_per_event
  INTO v_max_invites
  FROM public.effective_plan(v_uid) ep
  LIMIT 1;

  v_max_invites := COALESCE(v_max_invites, 10);

  SELECT count(*)::int
  INTO v_existing_count
  FROM public.event_invitations
  WHERE event_id = p_event_id;

  IF v_max_invites IS NOT NULL AND v_existing_count >= v_max_invites THEN
    RAISE EXCEPTION 'INVITE_LIMIT_REACHED: Direct invitation limit of % reached for this event', v_max_invites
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

-- 6.6 company_open_events view: gated by effective_plan(auth.uid()).can_transact (D5)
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
  )
  AND public.my_effective_plan_can_transact();

REVOKE ALL ON public.company_open_events FROM PUBLIC, anon;
GRANT SELECT ON public.company_open_events TO authenticated, service_role;

-- 6.7 submit_bid: requires effective_plan(v_uid).can_transact, then 100/mo fair-use cap (D5)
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
  v_can_transact boolean := false;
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

  SELECT COALESCE(ep.can_transact, false)
  INTO v_can_transact
  FROM public.effective_plan(v_uid) ep
  LIMIT 1;

  IF NOT COALESCE(v_can_transact, false) THEN
    RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED: An active Company Pro subscription is required to submit bids'
      USING ERRCODE = 'P0001';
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

  -- INSERT first so duplicate_bid / validation failures never consume a quota slot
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
    RAISE EXCEPTION 'QUOTA_EXCEEDED: Monthly fair-use bid quota reached'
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

-- 6.8 award_event_to_bid: uses get_commission_rate('company') instead of plan commission (D4)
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

  -- Snapshot live platform commission rate for companies (D4)
  v_commission_rate_pct := public.get_commission_rate('company');

  UPDATE public.bids
  SET
    status = 'accepted',
    accepted_at = now()
  WHERE id = p_bid_id;

  UPDATE public.bids
  SET status = 'rejected'
  WHERE event_id = p_event_id
    AND id <> p_bid_id
    AND status IN ('submitted', 'shortlisted');

  UPDATE public.events
  SET
    status = 'awarded',
    winning_bid_id = p_bid_id,
    awarded_company_id = v_company.id,
    agreed_total_amount = v_bid.proposed_amount
  WHERE id = p_event_id;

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
    'commission_rate_pct', v_commission_rate_pct,
    'milestones', v_milestones
  );
END;
$$;

REVOKE ALL ON FUNCTION public.award_event_to_bid(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.award_event_to_bid(uuid, uuid) TO authenticated;

-- 6.9 send_rfq: allows lapsed company on awarded event, refuses vendor without can_transact (D5)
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
  v_vendor_can_transact boolean := false;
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

  SELECT COALESCE(ep.can_transact, false)
  INTO v_vendor_can_transact
  FROM public.effective_plan(v_vendor.owner_id) ep
  LIMIT 1;

  IF NOT COALESCE(v_vendor_can_transact, false) THEN
    RAISE EXCEPTION 'VENDOR_NOT_ACCEPTING_RFQS: This vendor is not currently accepting new RFQs'
      USING ERRCODE = 'P0001';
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
    RAISE EXCEPTION 'QUOTA_EXCEEDED: Monthly fair-use RFQ quota reached'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN v_rfq_id;
END;
$$;

REVOKE ALL ON FUNCTION public.send_rfq(uuid, uuid, uuid, uuid, text, text, date, int, numeric, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_rfq(uuid, uuid, uuid, uuid, text, text, date, int, numeric, text, timestamptz) TO authenticated;

-- 6.10 submit_quotation: requires effective_plan(v_uid).can_transact, then 200/mo fair-use cap (D5)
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
  v_can_transact boolean := false;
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

  SELECT COALESCE(ep.can_transact, false)
  INTO v_can_transact
  FROM public.effective_plan(v_uid) ep
  LIMIT 1;

  IF NOT COALESCE(v_can_transact, false) THEN
    RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED: An active Vendor Pro subscription is required to submit quotations'
      USING ERRCODE = 'P0001';
  END IF;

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
    RAISE EXCEPTION 'QUOTA_EXCEEDED: Monthly fair-use quotation quota reached'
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

-- 6.11 get_quotation_commission_rate & accept_quotation: read platform_settings (D4)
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
  v_exists boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '42501';
  END IF;

  v_company_id := public.current_company_id();
  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active company accounts may inspect quotation fee preview'
      USING ERRCODE = '42501';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.quotations q
    JOIN public.rfqs r ON r.id = q.rfq_id
    JOIN public.vendors v ON v.id = q.vendor_id
    WHERE q.id = p_quotation_id
      AND r.company_id = v_company_id
      AND v.deleted_at IS NULL
  ) INTO v_exists;

  IF NOT v_exists THEN
    RAISE EXCEPTION 'NOT_FOUND: Quotation not found' USING ERRCODE = 'P0002';
  END IF;

  RETURN public.get_commission_rate('vendor');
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

  -- Snapshot live platform commission rate for vendors (D4)
  v_commission_rate_pct := public.get_commission_rate('vendor');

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

  UPDATE public.quotations
  SET
    status = 'accepted',
    accepted_at = now(),
    negotiation_history = negotiation_history || jsonb_build_array(v_accept_entry)
  WHERE id = v_q.id;

  UPDATE public.rfqs
  SET status = 'accepted'
  WHERE id = v_rfq.id;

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

-- 6.12 set_vendor_service_active & enforce_vendor_services_rules using effective_plan() (D3, D5)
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

  IF v_service.is_active THEN
    RETURN true;
  END IF;

  SELECT ep.max_active_services
  INTO v_max_active
  FROM public.effective_plan(v_uid) ep
  LIMIT 1;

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

  FOREACH v_item IN ARRAY NEW.inclusions LOOP
    v_trimmed_item := btrim(COALESCE(v_item, ''));
    IF char_length(v_trimmed_item) < 1 OR char_length(v_trimmed_item) > 200 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Each inclusion item must be between 1 and 200 characters'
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

  IF TG_OP = 'UPDATE'
     AND NEW.portfolio_images IS NOT DISTINCT FROM OLD.portfolio_images
     AND (
       (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
       OR (OLD.is_active = true AND NEW.is_active = false)
     ) THEN
    v_skip_image_cap := true;
  END IF;

  IF NOT v_skip_image_cap THEN
    IF current_user IN ('authenticated', 'anon') THEN
      IF NOT public.is_admin() THEN
        v_max_images := COALESCE(public.my_effective_max_portfolio_images(), 4);
      ELSE
        v_max_images := NULL;
      END IF;
    ELSE
      SELECT ep.max_portfolio_images
      INTO v_max_images
      FROM public.effective_plan(v_vendor.owner_id) ep
      LIMIT 1;

      v_max_images := COALESCE(v_max_images, 4);
    END IF;

    IF v_max_images IS NOT NULL AND coalesce(array_length(NEW.portfolio_images, 1), 0) > v_max_images THEN
      RAISE EXCEPTION 'QUOTA_EXCEEDED: Portfolio images exceed current plan limit of % per service', v_max_images
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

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

-- 6.13 Enforce company portfolio image cap via effective_plan() (D3)
CREATE OR REPLACE FUNCTION public.enforce_company_portfolio_limit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_max_images int;
  v_new_len int := coalesce(array_length(NEW.portfolio_images, 1), 0);
  v_old_len int := coalesce(array_length(OLD.portfolio_images, 1), 0);
BEGIN
  IF NEW.portfolio_images IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: portfolio_images cannot be null'
      USING ERRCODE = '22023';
  END IF;

  IF current_user IN ('authenticated', 'anon') AND NOT public.is_admin() THEN
    -- Allow editing profile or removing images even if company downgraded below old count
    IF v_new_len > v_old_len THEN
      v_max_images := COALESCE(public.my_effective_max_portfolio_images(), 6);

      IF v_new_len > v_max_images THEN
        RAISE EXCEPTION 'QUOTA_EXCEEDED: Portfolio images exceed current plan limit of %', v_max_images
          USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_company_portfolio_limit() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_company_portfolio_limit ON public.companies;
CREATE TRIGGER trg_enforce_company_portfolio_limit
  BEFORE UPDATE OF portfolio_images ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.enforce_company_portfolio_limit();

-- 6.14 public_vendors view & search_public_vendors with boolean accepts_rfqs (D5)
-- Appends accepts_rfqs at the end so existing column positions remain compatible.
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
  verified_at,
  public.vendor_accepts_rfqs(id) AS accepts_rfqs
FROM public.vendors
WHERE verification_status = 'verified'
  AND deleted_at IS NULL;

REVOKE ALL ON public.public_vendors FROM PUBLIC;
GRANT SELECT ON public.public_vendors TO anon, authenticated, service_role;

DROP FUNCTION IF EXISTS public.search_public_vendors(
  text, text, text, numeric, numeric, public.pricing_unit, numeric, date, text, text, int, int
);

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
  accepts_rfqs boolean,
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
    pv.accepts_rfqs,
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
    AND (
      v_division IS NULL
      OR (v_district IS NOT NULL AND pv.division = v_division)
      OR (v_district IS NULL AND (pv.division = v_division OR v_division = ANY(pv.service_areas)))
    )
    AND (
      v_district IS NULL
      OR pv.district = v_district
    )
    AND (
      p_min_rating IS NULL
      OR pv.avg_rating >= p_min_rating
    )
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
