-- ============================================================================
-- PlanKori — Slice S1 SQL Integration Verification Script (Hosted Supabase)
-- File: docs/sql/tests/s1-verify.sql
-- Usage: Paste into the Supabase SQL Editor after applying
--        supabase/migrations/0001_s01_auth_profiles.sql and click Run.
-- Expected Output: Every check row prints status = 'PASS' (0 'FAIL' rows).
-- Cleanup: Synthetic @s1-verify.plankori.local test rows are removed before exit.
-- ============================================================================

CREATE TEMP TABLE IF NOT EXISTS pg_temp.s1_verify_results (
  check_no int PRIMARY KEY,
  status text NOT NULL,
  check_name text NOT NULL,
  details text NOT NULL
);
GRANT ALL ON TABLE pg_temp.s1_verify_results TO authenticated, anon;
TRUNCATE TABLE pg_temp.s1_verify_results;

DO $$
DECLARE
  v_host_id uuid := '00000000-0000-4000-8000-000000000101';
  v_company_id uuid := '00000000-0000-4000-8000-000000000102';
  v_vendor_id uuid := '00000000-0000-4000-8000-000000000103';
  v_tampered_admin_id uuid := '00000000-0000-4000-8000-000000000104';
  v_invalid_role_id uuid := '00000000-0000-4000-8000-000000000105';
  v_real_admin_id uuid := '00000000-0000-4000-8000-000000000106';

  v_rls_count int;
  v_plans_count int;
  v_role public.user_role;
  v_locale text;
  v_plan_code text;
  v_visible_profiles int;
  v_other_profile_visible int;
  v_blocked_role boolean := false;
  v_blocked_active boolean := false;
  v_blocked_deleted boolean := false;
  v_blocked_email boolean := false;
  v_safe_update_ok boolean := false;
  v_anon_exec boolean;
  v_auth_exec boolean;
  v_srv_exec boolean;
  v_trigger_exec_exposed boolean;
  v_rl_1 boolean;
  v_rl_2 boolean;
  v_rl_3 boolean;
  v_rl_select_denied boolean := false;
  rec record;
BEGIN
  -- Pre-clean any leftover synthetic test rows from interrupted runs
  DELETE FROM auth.users WHERE email LIKE '%@s1-verify.plankori.local';
  DELETE FROM public.rate_limit_buckets WHERE key = 'test:s1-verify-key';

  -- --------------------------------------------------------------------------
  -- CHECK 1: RLS enabled on all 4 S1 tables
  -- --------------------------------------------------------------------------
  SELECT count(*) INTO v_rls_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname IN ('profiles', 'subscription_plans', 'subscriptions', 'rate_limit_buckets')
    AND c.relrowsecurity = true;

  INSERT INTO pg_temp.s1_verify_results VALUES (
    1,
    CASE WHEN v_rls_count = 4 THEN 'PASS' ELSE 'FAIL' END,
    'RLS enabled on all 4 S1 tables',
    format('relrowsecurity=true count: %s / 4', v_rls_count)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 2: 9 canonical subscription plans seeded
  -- --------------------------------------------------------------------------
  SELECT count(*) INTO v_plans_count
  FROM public.subscription_plans
  WHERE code IN (
    'host_free', 'host_basic', 'host_premium',
    'company_free', 'company_basic', 'company_premium',
    'vendor_free', 'vendor_basic', 'vendor_premium'
  ) AND is_active = true;

  INSERT INTO pg_temp.s1_verify_results VALUES (
    2,
    CASE WHEN v_plans_count = 9 THEN 'PASS' ELSE 'FAIL' END,
    '9 canonical subscription plans seeded',
    format('active seeded plans count: %s / 9', v_plans_count)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 3: Signup trigger provisions host, company, vendor + matching free plan
  -- --------------------------------------------------------------------------
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  VALUES
    (v_host_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'host@s1-verify.plankori.local', 'hash', now(), '{"role":"host","full_name":"Test Host","preferred_locale":"bn"}'::jsonb, now(), now()),
    (v_company_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'company@s1-verify.plankori.local', 'hash', now(), '{"role":"company","full_name":"Test Company","business_name":"Utsab Test"}'::jsonb, now(), now()),
    (v_vendor_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'vendor@s1-verify.plankori.local', 'hash', now(), '{"role":"vendor","full_name":"Test Vendor","business_name":"Nawab Test"}'::jsonb, now(), now());

  SELECT p.role, p.preferred_locale, sp.code
  INTO v_role, v_locale, v_plan_code
  FROM public.profiles p
  JOIN public.subscriptions s ON s.subscriber_id = p.id AND s.status = 'active'
  JOIN public.subscription_plans sp ON sp.id = s.plan_id
  WHERE p.id = v_host_id;

  IF v_role = 'host' AND v_locale = 'bn' AND v_plan_code = 'host_free' THEN
    SELECT p.role, sp.code INTO v_role, v_plan_code
    FROM public.profiles p
    JOIN public.subscriptions s ON s.subscriber_id = p.id AND s.status = 'active'
    JOIN public.subscription_plans sp ON sp.id = s.plan_id
    WHERE p.id = v_company_id;

    IF v_role = 'company' AND v_plan_code = 'company_free' THEN
      SELECT p.role, sp.code INTO v_role, v_plan_code
      FROM public.profiles p
      JOIN public.subscriptions s ON s.subscriber_id = p.id AND s.status = 'active'
      JOIN public.subscription_plans sp ON sp.id = s.plan_id
      WHERE p.id = v_vendor_id;

      INSERT INTO pg_temp.s1_verify_results VALUES (
        3,
        CASE WHEN v_role = 'vendor' AND v_plan_code = 'vendor_free' THEN 'PASS' ELSE 'FAIL' END,
        'Signup trigger provisions profiles + matching free plans (host/company/vendor)',
        format('host->host_free (bn), company->company_free, vendor->%s (%s)', v_plan_code, v_role)
      );
    ELSE
      INSERT INTO pg_temp.s1_verify_results VALUES (3, 'FAIL', 'Signup trigger provisions profiles + matching free plans (host/company/vendor)', 'Company profile or company_free subscription mismatch');
    END IF;
  ELSE
    INSERT INTO pg_temp.s1_verify_results VALUES (3, 'FAIL', 'Signup trigger provisions profiles + matching free plans (host/company/vendor)', 'Host profile or host_free subscription mismatch');
  END IF;

  -- --------------------------------------------------------------------------
  -- CHECK 4: Role whitelist rejects tampered 'admin' or unknown role at signup
  -- --------------------------------------------------------------------------
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  VALUES
    (v_tampered_admin_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'tampered-admin@s1-verify.plankori.local', 'hash', now(), '{"role":"admin","full_name":"Tampered Admin"}'::jsonb, now(), now()),
    (v_invalid_role_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'invalid-role@s1-verify.plankori.local', 'hash', now(), '{"role":"superuser","full_name":"Invalid Role"}'::jsonb, now(), now()),
    (v_real_admin_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'real-admin@s1-verify.plankori.local', 'hash', now(), '{"role":"host","full_name":"Promoted Admin"}'::jsonb, now(), now());

  -- Promote v_real_admin_id via SQL as superuser (valid admin provisioning path)
  UPDATE public.profiles SET role = 'admin' WHERE id = v_real_admin_id;

  INSERT INTO pg_temp.s1_verify_results VALUES (
    4,
    CASE WHEN (
      (SELECT role FROM public.profiles WHERE id = v_tampered_admin_id) = 'host'
      AND (SELECT role FROM public.profiles WHERE id = v_invalid_role_id) = 'host'
    ) THEN 'PASS' ELSE 'FAIL' END,
    'Signup role whitelist forces tampered admin and unknown roles to host',
    format('tampered_admin=%s, invalid_role=%s',
      (SELECT role FROM public.profiles WHERE id = v_tampered_admin_id),
      (SELECT role FROM public.profiles WHERE id = v_invalid_role_id)
    )
  );

  -- --------------------------------------------------------------------------
  -- CHECK 5: Profiles SELECT RLS strictly isolates rows to owner or admin (D3)
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_host_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_id::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_visible_profiles FROM public.profiles;
  SELECT count(*) INTO v_other_profile_visible FROM public.profiles WHERE id = v_company_id;

  RESET ROLE;

  -- Verify admin can see multiple profiles
  PERFORM set_config('request.jwt.claim.sub', v_real_admin_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_real_admin_id::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  INSERT INTO pg_temp.s1_verify_results VALUES (
    5,
    CASE WHEN v_visible_profiles = 1
          AND v_other_profile_visible = 0
          AND (SELECT count(*) FROM public.profiles WHERE email LIKE '%@s1-verify.plankori.local') = 6
    THEN 'PASS' ELSE 'FAIL' END,
    'Profiles SELECT policy allows only owner or admin (Decision D3)',
    format('host_visible=%s, other_user_visible=%s', v_visible_profiles, v_other_profile_visible)
  );

  RESET ROLE;

  -- --------------------------------------------------------------------------
  -- CHECK 6: Profiles column-guard trigger blocks role, is_active, deleted_at, email
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_host_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_id::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  UPDATE public.profiles SET full_name = 'Updated Host Name' WHERE id = v_host_id;
  v_safe_update_ok := (SELECT full_name = 'Updated Host Name' FROM public.profiles WHERE id = v_host_id);

  BEGIN
    UPDATE public.profiles SET role = 'admin' WHERE id = v_host_id;
  EXCEPTION WHEN OTHERS THEN
    v_blocked_role := true;
  END;

  BEGIN
    UPDATE public.profiles SET is_active = false WHERE id = v_host_id;
  EXCEPTION WHEN OTHERS THEN
    v_blocked_active := true;
  END;

  BEGIN
    UPDATE public.profiles SET deleted_at = now() WHERE id = v_host_id;
  EXCEPTION WHEN OTHERS THEN
    v_blocked_deleted := true;
  END;

  BEGIN
    UPDATE public.profiles SET email = 'attacker@s1-verify.plankori.local' WHERE id = v_host_id;
  EXCEPTION WHEN OTHERS THEN
    v_blocked_email := true;
  END;

  RESET ROLE;

  INSERT INTO pg_temp.s1_verify_results VALUES (
    6,
    CASE WHEN v_safe_update_ok AND v_blocked_role AND v_blocked_active AND v_blocked_deleted AND v_blocked_email
    THEN 'PASS' ELSE 'FAIL' END,
    'protect_profile_sensitive_columns trigger guards role, is_active, deleted_at, email',
    format('safe_update=%s, blocked(role=%s, is_active=%s, deleted_at=%s, email=%s)',
      v_safe_update_ok, v_blocked_role, v_blocked_active, v_blocked_deleted, v_blocked_email)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 7: Revoked EXECUTE privileges on check_rate_limit & non-helper DEFINERs (D4)
  -- --------------------------------------------------------------------------
  v_anon_exec := has_function_privilege('anon', 'public.check_rate_limit(text, integer, integer)', 'EXECUTE');
  v_auth_exec := has_function_privilege('authenticated', 'public.check_rate_limit(text, integer, integer)', 'EXECUTE');
  v_srv_exec := has_function_privilege('service_role', 'public.check_rate_limit(text, integer, integer)', 'EXECUTE');
  v_trigger_exec_exposed := (
    has_function_privilege('anon', 'public.handle_new_auth_user()', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.handle_new_auth_user()', 'EXECUTE')
    OR has_function_privilege('anon', 'public.protect_profile_sensitive_columns()', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.protect_profile_sensitive_columns()', 'EXECUTE')
  );

  INSERT INTO pg_temp.s1_verify_results VALUES (
    7,
    CASE WHEN (NOT v_anon_exec) AND (NOT v_auth_exec) AND v_srv_exec AND (NOT v_trigger_exec_exposed)
    THEN 'PASS' ELSE 'FAIL' END,
    'check_rate_limit & DEFINER trigger functions revoked from anon/authenticated (Decision D4)',
    format('anon=%s, authenticated=%s, service_role=%s, trigger_exposed=%s',
      v_anon_exec, v_auth_exec, v_srv_exec, v_trigger_exec_exposed)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 8: check_rate_limit enforces bucket threshold via service_role & hides table
  -- --------------------------------------------------------------------------
  SET LOCAL ROLE service_role;
  v_rl_1 := public.check_rate_limit('test:s1-verify-key', 2, 900);
  v_rl_2 := public.check_rate_limit('test:s1-verify-key', 2, 900);
  v_rl_3 := public.check_rate_limit('test:s1-verify-key', 2, 900);
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_host_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_id::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_rl_select_denied := ((SELECT count(*) FROM public.rate_limit_buckets WHERE key = 'test:s1-verify-key') = 0);
  RESET ROLE;

  INSERT INTO pg_temp.s1_verify_results VALUES (
    8,
    CASE WHEN v_rl_1 = true AND v_rl_2 = true AND v_rl_3 = false AND v_rl_select_denied
    THEN 'PASS' ELSE 'FAIL' END,
    'check_rate_limit blocks excess requests and rate_limit_buckets denies client SELECT',
    format('req1=%s, req2=%s, req3=%s, client_hidden=%s', v_rl_1, v_rl_2, v_rl_3, v_rl_select_denied)
  );

  -- Clean up synthetic test data
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  DELETE FROM auth.users WHERE email LIKE '%@s1-verify.plankori.local';
  DELETE FROM public.rate_limit_buckets WHERE key = 'test:s1-verify-key';

  FOR rec IN SELECT * FROM pg_temp.s1_verify_results ORDER BY check_no LOOP
    RAISE NOTICE '[%] Check % — % (%)' , rec.status, rec.check_no, rec.check_name, rec.details;
  END LOOP;
END;
$$;

SELECT check_no, status, check_name, details
FROM pg_temp.s1_verify_results
ORDER BY check_no;
