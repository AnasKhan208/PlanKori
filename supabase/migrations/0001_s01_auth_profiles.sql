-- ============================================================================
-- PlanKori — Slice S1 Migration: Auth, Profiles, Plans, Subscriptions & RLS
-- File: supabase/migrations/0001_s01_auth_profiles.sql
-- Target: Hosted Supabase PostgreSQL 15+ (Apply via Supabase SQL Editor)
-- Scope: Faithful S1 subset of docs/sql/schema.sql + docs/sql/rls_policies.sql
--        incorporating Decisions D3 (strict profiles SELECT) & D4 (revoked RPC).
-- ============================================================================

-- 1. EXTENSIONS
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- 2. ENUMERATED TYPES (S1 Subset)
CREATE TYPE public.user_role AS ENUM ('host', 'company', 'vendor', 'admin');

CREATE TYPE public.plan_tier AS ENUM ('free', 'basic', 'premium');

CREATE TYPE public.billing_cycle AS ENUM ('monthly', 'annual');

CREATE TYPE public.subscription_status AS ENUM (
  'trialing',
  'active',
  'past_due',
  'expired',
  'cancelled'
);

-- 3. UTILITY TRIGGER FUNCTION (updated_at)
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- 4. S1 TABLES
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.user_role NOT NULL DEFAULT 'host',
  full_name text NOT NULL,
  email text NOT NULL,
  phone text,
  avatar_url text,
  preferred_locale text NOT NULL DEFAULT 'en' CHECK (preferred_locale IN ('en', 'bn')),
  division text,
  district text,
  is_active boolean NOT NULL DEFAULT true,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.subscription_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  target_role public.user_role NOT NULL CHECK (target_role IN ('host', 'company', 'vendor')),
  tier public.plan_tier NOT NULL,
  name_en text NOT NULL,
  name_bn text NOT NULL,
  price_monthly_bdt numeric(12, 2) NOT NULL CHECK (price_monthly_bdt >= 0),
  price_annual_bdt numeric(12, 2) NOT NULL CHECK (price_annual_bdt >= 0),
  max_events_per_month int CHECK (max_events_per_month IS NULL OR max_events_per_month >= 0),
  max_bids_per_month int CHECK (max_bids_per_month IS NULL OR max_bids_per_month >= 0),
  max_rfqs_per_month int CHECK (max_rfqs_per_month IS NULL OR max_rfqs_per_month >= 0),
  max_quotations_per_month int CHECK (max_quotations_per_month IS NULL OR max_quotations_per_month >= 0),
  max_active_services int CHECK (max_active_services IS NULL OR max_active_services >= 0),
  max_portfolio_images int NOT NULL DEFAULT 4 CHECK (max_portfolio_images >= 0),
  commission_rate_pct numeric(5, 2) NOT NULL DEFAULT 0.00 CHECK (commission_rate_pct >= 0 AND commission_rate_pct <= 100),
  is_featured_eligible boolean NOT NULL DEFAULT false,
  has_analytics_access boolean NOT NULL DEFAULT false,
  has_priority_badge boolean NOT NULL DEFAULT false,
  features_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscriber_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL REFERENCES public.subscription_plans(id),
  billing_cycle public.billing_cycle NOT NULL DEFAULT 'monthly',
  status public.subscription_status NOT NULL DEFAULT 'active',
  current_period_start timestamptz NOT NULL DEFAULT now(),
  current_period_end timestamptz NOT NULL,
  grace_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  scheduled_downgrade_plan_id uuid REFERENCES public.subscription_plans(id),
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX idx_subscriptions_one_current_per_user
  ON public.subscriptions (subscriber_id)
  WHERE status IN ('trialing', 'active', 'past_due');

CREATE TABLE public.rate_limit_buckets (
  key text PRIMARY KEY,
  tokens int NOT NULL,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 5. ATTACH updated_at TRIGGERS FOR S1 TABLES
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_subscription_plans_updated_at
  BEFORE UPDATE ON public.subscription_plans
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_subscriptions_updated_at
  BEFORE UPDATE ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_rate_limit_buckets_updated_at
  BEFORE UPDATE ON public.rate_limit_buckets
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 6. SEED 9 CANONICAL SUBSCRIPTION PLANS (Before signup trigger uses them)
INSERT INTO public.subscription_plans (
  code, target_role, tier, name_en, name_bn,
  price_monthly_bdt, price_annual_bdt,
  max_events_per_month, max_bids_per_month, max_rfqs_per_month, max_quotations_per_month,
  max_active_services, max_portfolio_images, commission_rate_pct,
  is_featured_eligible, has_analytics_access, has_priority_badge
) VALUES
  ('host_free', 'host', 'free', 'Host Free', 'হোস্ট ফ্রি', 0.00, 0.00, 2, NULL, NULL, NULL, NULL, 0, 0.00, false, false, false),
  ('host_basic', 'host', 'basic', 'Host Basic', 'হোস্ট বেসিক', 499.00, 4990.00, 8, NULL, NULL, NULL, NULL, 0, 0.00, false, false, true),
  ('host_premium', 'host', 'premium', 'Host Premium', 'হোস্ট প্রিমিয়াম', 1499.00, 14990.00, NULL, NULL, NULL, NULL, NULL, 0, 0.00, false, true, true),

  ('company_free', 'company', 'free', 'Company Free', 'কোম্পানি ফ্রি', 0.00, 0.00, NULL, 3, 10, NULL, NULL, 6, 5.00, false, false, false),
  ('company_basic', 'company', 'basic', 'Company Basic', 'কোম্পানি বেসিক', 1499.00, 14990.00, NULL, 20, 60, NULL, NULL, 20, 3.00, false, true, true),
  ('company_premium', 'company', 'premium', 'Company Premium', 'কোম্পানি প্রিমিয়াম', 3999.00, 39990.00, NULL, NULL, NULL, NULL, NULL, 50, 1.50, true, true, true),

  ('vendor_free', 'vendor', 'free', 'Vendor Free', 'ভেন্ডর ফ্রি', 0.00, 0.00, NULL, NULL, NULL, 5, 2, 4, 5.00, false, false, false),
  ('vendor_basic', 'vendor', 'basic', 'Vendor Basic', 'ভেন্ডর বেসিক', 999.00, 9990.00, NULL, NULL, NULL, 30, 10, 6, 3.00, false, true, true),
  ('vendor_premium', 'vendor', 'premium', 'Vendor Premium', 'ভেন্ডর প্রিমিয়াম', 2499.00, 24990.00, NULL, NULL, NULL, NULL, NULL, 10, 1.50, true, true, true)
ON CONFLICT (code) DO NOTHING;

-- 7. AUTH SIGNUP PROVISIONING TRIGGER (S1 Form: profiles + free subscription ONLY)
--    S2 will update this function to also insert companies/vendors 1:1 stubs.
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_raw_role text;
  v_role public.user_role;
  v_full_name text;
  v_locale text;
  v_free_plan_id uuid;
BEGIN
  v_raw_role := COALESCE(NEW.raw_user_meta_data ->> 'role', 'host');
  IF v_raw_role NOT IN ('host', 'company', 'vendor') THEN
    v_role := 'host';
  ELSE
    v_role := v_raw_role::public.user_role;
  END IF;

  v_full_name := COALESCE(NULLIF(trim(NEW.raw_user_meta_data ->> 'full_name'), ''), split_part(COALESCE(NEW.email, 'user'), '@', 1));
  v_locale := COALESCE(NULLIF(NEW.raw_user_meta_data ->> 'preferred_locale', ''), 'en');
  IF v_locale NOT IN ('en', 'bn') THEN
    v_locale := 'en';
  END IF;

  INSERT INTO public.profiles (id, role, full_name, email, preferred_locale)
  VALUES (NEW.id, v_role, v_full_name, COALESCE(NEW.email, ''), v_locale);

  SELECT id INTO v_free_plan_id
  FROM public.subscription_plans
  WHERE target_role = v_role AND tier = 'free' AND is_active = true
  LIMIT 1;

  IF v_free_plan_id IS NOT NULL THEN
    INSERT INTO public.subscriptions (subscriber_id, plan_id, billing_cycle, status, current_period_start, current_period_end)
    VALUES (NEW.id, v_free_plan_id, 'monthly', 'active', now(), now() + interval '100 years');
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

-- 8. ZERO-COST POSTGRES RATE LIMITER RPC (Decision D4: service_role ONLY)
CREATE OR REPLACE FUNCTION public.check_rate_limit(
  p_key text,
  p_max_requests int,
  p_window_seconds int
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_tokens int;
  v_window_start timestamptz;
BEGIN
  INSERT INTO public.rate_limit_buckets (key, tokens, window_started_at)
  VALUES (p_key, 1, v_now)
  ON CONFLICT (key) DO NOTHING;

  IF FOUND THEN
    RETURN true;
  END IF;

  SELECT tokens, window_started_at
  INTO v_tokens, v_window_start
  FROM public.rate_limit_buckets
  WHERE key = p_key
  FOR UPDATE;

  IF v_now >= v_window_start + make_interval(secs => p_window_seconds) THEN
    UPDATE public.rate_limit_buckets
    SET tokens = 1, window_started_at = v_now
    WHERE key = p_key;
    RETURN true;
  ELSIF v_tokens < p_max_requests THEN
    UPDATE public.rate_limit_buckets
    SET tokens = tokens + 1
    WHERE key = p_key;
    RETURN true;
  ELSE
    RETURN false;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.check_rate_limit(text, int, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(text, int, int) TO service_role;

-- 9. RLS POLICY HELPER FUNCTIONS
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS public.user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid() AND deleted_at IS NULL;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin' AND is_active = true AND deleted_at IS NULL
  );
$$;

-- 10. PRIVILEGE-ESCALATION COLUMN GUARD TRIGGER ON PROFILES
CREATE OR REPLACE FUNCTION public.protect_profile_sensitive_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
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

CREATE TRIGGER trg_protect_profiles_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_sensitive_columns();

-- 11. ENABLE ROW LEVEL SECURITY & POLICIES (S1 Tables)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;

-- Profiles (Decision D3: strictly owner or admin)
CREATE POLICY "profiles_select" ON public.profiles
  FOR SELECT USING (
    id = auth.uid()
    OR public.is_admin()
  );

CREATE POLICY "profiles_update_own_or_admin" ON public.profiles
  FOR UPDATE USING (id = auth.uid() OR public.is_admin())
  WITH CHECK (id = auth.uid() OR public.is_admin());

-- Subscription Plans (Public active plans readable; admin manages catalog)
CREATE POLICY "subscription_plans_select" ON public.subscription_plans
  FOR SELECT USING (is_active = true OR public.is_admin());

CREATE POLICY "subscription_plans_admin_all" ON public.subscription_plans
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Subscriptions (Owner or admin readable; admin manages direct writes)
CREATE POLICY "subscriptions_select" ON public.subscriptions
  FOR SELECT USING (subscriber_id = auth.uid() OR public.is_admin());

CREATE POLICY "subscriptions_admin_all" ON public.subscriptions
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- rate_limit_buckets intentionally has NO permissive client policies;
-- accessed strictly via service_role calling check_rate_limit().
