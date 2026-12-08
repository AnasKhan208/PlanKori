-- ============================================================================
-- PlanKori — Slice S10 SQL Verification Script (Pasteable in Supabase SQL Editor)
-- File: docs/sql/tests/s10-verify.sql
-- Purpose: Verifies D1–D11: 6 active plans & legacy deactivation, RLS & zero
--          client write privileges, events.published_at lock, cron-independent
--          effective_plan(), host 5-event lifetime cap & invite-only/10-invite
--          rules, company job board/bid gating & 100 fair-use cap & lapsed
--          awarded-contract access, vendor quote/RFQ gating & 200 fair-use cap
--          & search_public_vendors(accepts_rfqs) privacy & 3-service free cap,
--          platform_settings commission snapshotting & admin bounds/audit,
--          public pricing anon access, admin grant/revoke, service-role lock on
--          activate_subscription/process_subscription_expiries, renewal math,
--          cancel/resume ownership, and process_subscription_expiries idempotency.
-- Cleanup: Uses marker 's10v-' / '@s10-verify.plankori.local' and cleans up
--          both BEFORE start AND AFTER execution (even on exception), and
--          restores platform_settings commission rates.
-- ============================================================================

CREATE TEMP TABLE IF NOT EXISTS pg_temp.s10_verify_results (
  check_no   int PRIMARY KEY,
  status     text NOT NULL,
  check_name text NOT NULL,
  details    text
);
TRUNCATE TABLE pg_temp.s10_verify_results;

DO $$
DECLARE
  v_host_a_uid      uuid := gen_random_uuid();
  v_host_b_uid      uuid := gen_random_uuid();
  v_comp_a_uid      uuid := gen_random_uuid();
  v_comp_b_uid      uuid := gen_random_uuid();
  v_vend_a_uid      uuid := gen_random_uuid();
  v_vend_b_uid      uuid := gen_random_uuid();
  v_admin_uid       uuid := gen_random_uuid();

  v_comp_a_id       uuid;
  v_comp_b_id       uuid;
  v_vend_a_id       uuid;
  v_vend_b_id       uuid;
  v_extra_comp_ids  uuid[] := '{}';
  v_extra_comp_uids uuid[] := '{}';
  v_tmp_uid         uuid;
  v_tmp_cid         uuid;

  v_evt_cat_id      uuid;
  v_vnd_cat_id      uuid;
  v_vnd_cat2_id     uuid;
  v_vnd_cat3_id     uuid;

  v_today_dhaka     date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_evt_date        date := ((now() AT TIME ZONE 'Asia/Dhaka')::date + 3);
  v_evt_far_date    date := ((now() AT TIME ZONE 'Asia/Dhaka')::date + 20);
  v_deadline_iso    timestamptz := now() + interval '36 hours';
  v_far_deadline    timestamptz := now() + interval '5 days';
  v_bid_valid       timestamptz := now() + interval '10 days';
  v_bid_valid_near  timestamptz := ((now() AT TIME ZONE 'Asia/Dhaka')::date + 3)::timestamp AT TIME ZONE 'Asia/Dhaka';
  v_rfq_deadline    timestamptz := now() + interval '25 hours';

  v_orig_comp_pct   numeric(5, 2);
  v_orig_vend_pct   numeric(5, 2);

  v_host_evt_ids    uuid[] := '{}';
  v_evt_id          uuid;
  v_draft_cancel_id uuid;
  v_pub_cancel_id   uuid;
  v_evt_award1_id   uuid;
  v_evt_award2_id   uuid;
  v_bid_id          uuid;
  v_bid2_id         uuid;
  v_rfq1_id         uuid;
  v_rfq2_id         uuid;
  v_rfq_decl_id     uuid;
  v_rfq_wd_id       uuid;
  v_q1_id           uuid;
  v_q2_id           uuid;
  v_q_wd_id         uuid;
  v_bkg1_id         uuid;
  v_svc_ids         uuid[] := '{}';
  v_sub_id          uuid;
  v_month           date := date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka')::date;
  i                 int;
  v_cnt             int;
  v_rate            numeric(5, 2);
  v_old_snap        numeric(5, 2);
  v_new_snap        numeric(5, 2);
  v_res_json        jsonb;
  v_ep              record;
  v_base_end        timestamptz;
  v_renew_end       timestamptz;

  -- Check flags
  v_c1_plans        boolean := false;
  v_c1_legacy       boolean := false;
  v_c1_rls          boolean := false;
  v_c1_priv         boolean := false;
  v_c1_writes_blk   boolean := false;
  v_c1_pub_at_blk   boolean := false;
  v_c1_profile_ok   boolean := false;

  v_c2_active       boolean := false;
  v_c2_trial        boolean := false;
  v_c2_past_due     boolean := false;
  v_c2_grace_nocron boolean := false;
  v_c2_exp_nocron   boolean := false;

  v_c3_five_ok      boolean := false;
  v_c3_sixth_blk    boolean := false;
  v_c3_draft_nocnt  boolean := false;
  v_c3_pub_counts   boolean := false;
  v_c3_paid_ok      boolean := false;
  v_c3_lapsed_blk   boolean := false;
  v_c3_inv_only_ok  boolean := false;
  v_c3_inv_11_blk   boolean := false;

  v_c4_free_bid_blk boolean := false;
  v_c4_free_jobs_0  boolean := false;
  v_c4_pro_jobs_ok  boolean := false;
  v_c4_pro_bid_ok   boolean := false;
  v_c4_101_quota    boolean := false;
  v_c4_lapsed_rfq   boolean := false;
  v_c4_lapsed_cnt   boolean := false;
  v_c4_lapsed_acc   boolean := false;
  v_c4_lapsed_task  boolean := false;
  v_c4_lapsed_chat  boolean := false;

  v_c5_free_q_blk   boolean := false;
  v_c5_send_rfq_blk boolean := false;
  v_c5_lapsed_rev   boolean := false;
  v_c5_lapsed_wd    boolean := false;
  v_c5_lapsed_dec   boolean := false;
  v_c5_lapsed_deliv boolean := false;
  v_c5_201_quota    boolean := false;
  v_c5_dir_flags    boolean := false;
  v_c5_svc_cap_3    boolean := false;

  v_c6_award_snap   boolean := false;
  v_c6_accept_snap  boolean := false;
  v_c6_old_intact   boolean := false;
  v_c6_admin_only   boolean := false;
  v_c6_bounds_blk   boolean := false;
  v_c6_audit_ok     boolean := false;

  v_c7_anon_pricing boolean := false;
  v_c7_admin_grant  boolean := false;
  v_c7_admin_revoke boolean := false;
  v_c7_role_chk     boolean := false;
  v_c7_svc_only_blk boolean := false;

  v_c8_fresh_math   boolean := false;
  v_c8_renew_math   boolean := false;
  v_c8_cancel_own   boolean := false;
  v_c8_cancel_other boolean := false;
  v_c8_resume_ok    boolean := false;

  v_c9_rem_once     boolean := false;
  v_c9_grace_once   boolean := false;
  v_c9_exp_free     boolean := false;
  v_c9_svc_oldest   boolean := false;
  v_c9_idempotent   boolean := false;
  v_c9_contracts_ok boolean := false;
BEGIN
  -- --------------------------------------------------------------------------
  -- CLEANUP HELPER (Before Start)
  -- --------------------------------------------------------------------------
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);

  SELECT value_numeric INTO v_orig_comp_pct FROM public.platform_settings WHERE key = 'commission_company_pct';
  SELECT value_numeric INTO v_orig_vend_pct FROM public.platform_settings WHERE key = 'commission_vendor_pct';
  v_orig_comp_pct := COALESCE(v_orig_comp_pct, 3.00);
  v_orig_vend_pct := COALESCE(v_orig_vend_pct, 3.00);

  DELETE FROM public.notifications
  WHERE recipient_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s10-verify.plankori.local');

  DELETE FROM public.conversations
  WHERE title LIKE 's10v-%'
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's10v-%' OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s10-verify.plankori.local'))
     OR rfq_id IN (
       SELECT id FROM public.rfqs
       WHERE title LIKE 's10v-%'
          OR company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local')
          OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local')
     )
     OR booking_id IN (
       SELECT id FROM public.bookings
       WHERE company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local')
          OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local')
     );

  DELETE FROM public.event_tasks
  WHERE event_id IN (SELECT id FROM public.events WHERE title LIKE 's10v-%' OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s10-verify.plankori.local'));

  DELETE FROM public.escrow_milestones
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s10-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s10-verify.plankori.local')
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's10v-%')
     OR booking_id IN (
       SELECT id FROM public.bookings
       WHERE company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local')
          OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local')
     );

  DELETE FROM public.vendor_availability
  WHERE vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local');

  DELETE FROM public.bookings
  WHERE company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local');

  DELETE FROM public.rfqs
  WHERE title LIKE 's10v-%'
     OR company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local');

  DELETE FROM public.audit_logs
  WHERE actor_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s10-verify.plankori.local');

  DELETE FROM public.vendor_services
  WHERE title LIKE 's10v-%'
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local');

  DELETE FROM public.events
  WHERE title LIKE 's10v-%'
     OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s10-verify.plankori.local');

  DELETE FROM auth.users WHERE email LIKE '%@s10-verify.plankori.local';

  -- --------------------------------------------------------------------------
  -- MAIN VERIFICATION BLOCK
  -- --------------------------------------------------------------------------
  BEGIN
    SELECT id INTO v_evt_cat_id FROM public.event_categories WHERE is_active = true ORDER BY display_order LIMIT 1;
    SELECT id INTO v_vnd_cat_id FROM public.vendor_categories WHERE is_active = true ORDER BY display_order LIMIT 1;
    SELECT id INTO v_vnd_cat2_id FROM public.vendor_categories WHERE is_active = true ORDER BY display_order OFFSET 1 LIMIT 1;
    SELECT id INTO v_vnd_cat3_id FROM public.vendor_categories WHERE is_active = true ORDER BY display_order OFFSET 2 LIMIT 1;

    -- Provision verify users (handle_new_auth_user creates profiles, companies, vendors, free subscriptions)
    INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    VALUES
      (v_host_a_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's10v-host-a@s10-verify.plankori.local', '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"host","full_name":"s10v Host A"}', now(), now()),
      (v_host_b_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's10v-host-b@s10-verify.plankori.local', '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"host","full_name":"s10v Host B"}', now(), now()),
      (v_comp_a_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's10v-comp-a@s10-verify.plankori.local', '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"company","full_name":"s10v Comp A","business_name":"s10v Alpha Planners"}', now(), now()),
      (v_comp_b_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's10v-comp-b@s10-verify.plankori.local', '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"company","full_name":"s10v Comp B","business_name":"s10v Beta Planners"}', now(), now()),
      (v_vend_a_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's10v-vend-a@s10-verify.plankori.local', '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"s10v Vend A","business_name":"s10v Caterer A"}', now(), now()),
      (v_vend_b_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's10v-vend-b@s10-verify.plankori.local', '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"s10v Vend B","business_name":"s10v Decor B"}', now(), now()),
      (v_admin_uid,  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's10v-admin@s10-verify.plankori.local',  '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"host","full_name":"s10v Admin"}', now(), now());

    UPDATE public.profiles SET phone = '+8801700001001' WHERE id IN (v_host_a_uid, v_host_b_uid);
    UPDATE public.profiles SET role = 'admin' WHERE id = v_admin_uid;

    SELECT id INTO v_comp_a_id FROM public.companies WHERE owner_id = v_comp_a_uid;
    SELECT id INTO v_comp_b_id FROM public.companies WHERE owner_id = v_comp_b_uid;
    SELECT id INTO v_vend_a_id FROM public.vendors WHERE owner_id = v_vend_a_uid;
    SELECT id INTO v_vend_b_id FROM public.vendors WHERE owner_id = v_vend_b_uid;

    UPDATE public.companies SET verification_status = 'verified', verified_at = now(), division = 'Dhaka', district = 'Dhaka' WHERE id IN (v_comp_a_id, v_comp_b_id);
    UPDATE public.vendors SET verification_status = 'verified', verified_at = now(), division = 'Dhaka', district = 'Dhaka', primary_category_id = v_vnd_cat_id WHERE id IN (v_vend_a_id, v_vend_b_id);

    -- ------------------------------------------------------------------------
    -- CHECK 1: 6 active plans, legacy inactive, RLS, privileges, events.published_at lock
    -- ------------------------------------------------------------------------
    SELECT (
      (SELECT count(*) FROM public.subscription_plans WHERE is_active = true) = 6
      AND EXISTS (SELECT 1 FROM public.subscription_plans WHERE code = 'host_free'    AND price_monthly_bdt = 0    AND price_annual_bdt = 0     AND max_events_lifetime = 5    AND can_transact = false AND max_invites_per_event = 10 AND commission_rate_pct = 0)
      AND EXISTS (SELECT 1 FROM public.subscription_plans WHERE code = 'host_monthly' AND price_monthly_bdt = 100  AND price_annual_bdt = 1000  AND max_events_lifetime IS NULL AND can_transact = true AND max_invites_per_event = 10 AND tier = 'basic' AND commission_rate_pct = 0)
      AND EXISTS (SELECT 1 FROM public.subscription_plans WHERE code = 'company_free' AND price_monthly_bdt = 0    AND price_annual_bdt = 0     AND can_transact = false AND max_bids_per_month = 0 AND max_rfqs_per_month = 0 AND max_portfolio_images = 6 AND commission_rate_pct = 0)
      AND EXISTS (SELECT 1 FROM public.subscription_plans WHERE code = 'company_pro'  AND price_monthly_bdt = 3000 AND price_annual_bdt = 30000 AND can_transact = true  AND max_bids_per_month = 100 AND max_rfqs_per_month = 200 AND max_portfolio_images = 20 AND tier = 'basic' AND commission_rate_pct = 0)
      AND EXISTS (SELECT 1 FROM public.subscription_plans WHERE code = 'vendor_free'  AND price_monthly_bdt = 0    AND price_annual_bdt = 0     AND can_transact = false AND max_active_services = 3 AND max_quotations_per_month = 0 AND max_portfolio_images = 4 AND commission_rate_pct = 0)
      AND EXISTS (SELECT 1 FROM public.subscription_plans WHERE code = 'vendor_pro'   AND price_monthly_bdt = 2500 AND price_annual_bdt = 25000 AND can_transact = true  AND max_active_services IS NULL AND max_quotations_per_month = 200 AND max_portfolio_images = 10 AND tier = 'basic' AND commission_rate_pct = 0)
    ) INTO v_c1_plans;

    SELECT (
      (SELECT count(*) FROM public.subscription_plans WHERE code IN ('host_basic','host_premium','company_basic','company_premium','vendor_basic','vendor_premium') AND is_active = false) = 6
      AND NOT EXISTS (
        SELECT 1 FROM public.subscriptions s
        JOIN public.subscription_plans sp ON sp.id = s.plan_id
        WHERE sp.code IN ('host_basic','host_premium','company_basic','company_premium','vendor_basic','vendor_premium')
      )
    ) INTO v_c1_legacy;

    SELECT (
      (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relname IN ('subscription_plans','subscriptions','subscription_usage','platform_settings') AND c.relrowsecurity = true) = 4
    ) INTO v_c1_rls;

    SELECT (
      NOT has_table_privilege('authenticated', 'public.platform_settings', 'SELECT')
      AND NOT has_table_privilege('anon', 'public.platform_settings', 'SELECT')
      AND NOT has_table_privilege('authenticated', 'public.subscriptions', 'INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated', 'public.subscription_plans', 'INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated', 'public.subscription_usage', 'INSERT,UPDATE,DELETE')
      AND NOT has_function_privilege('authenticated', 'public.effective_plan(uuid)', 'EXECUTE')
      AND NOT has_function_privilege('anon', 'public.effective_plan(uuid)', 'EXECUTE')
    ) INTO v_c1_priv;

    -- Client writes must fail
    PERFORM set_config('request.jwt.claim.sub', v_host_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;

    v_c1_writes_blk := true;
    BEGIN
      UPDATE public.subscription_plans SET price_monthly_bdt = 1 WHERE code = 'host_monthly';
      v_c1_writes_blk := false;
    EXCEPTION WHEN insufficient_privilege OR OTHERS THEN NULL;
    END;
    BEGIN
      INSERT INTO public.subscriptions (subscriber_id, plan_id, current_period_end)
      SELECT v_host_a_uid, id, now() + interval '30 days' FROM public.subscription_plans WHERE code = 'host_monthly';
      v_c1_writes_blk := false;
    EXCEPTION WHEN insufficient_privilege OR OTHERS THEN NULL;
    END;
    BEGIN
      UPDATE public.subscription_usage SET bids_submitted_count = 0 WHERE subscriber_id = v_host_a_uid;
      v_c1_writes_blk := false;
    EXCEPTION WHEN insufficient_privilege OR OTHERS THEN NULL;
    END;
    BEGIN
      PERFORM 1 FROM public.platform_settings LIMIT 1;
      v_c1_writes_blk := false;
    EXCEPTION WHEN insufficient_privilege OR OTHERS THEN NULL;
    END;

    -- events.published_at tampering must fail (column privilege + trigger)
    v_c1_pub_at_blk := true;
    INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline)
    VALUES (v_host_a_uid, v_evt_cat_id, 's10v Draft Guard Test', 'Testing that published_at cannot be set by host directly.', v_evt_far_date, 'Dhaka', 'Dhaka', 100, 50000, 100000, v_far_deadline)
    RETURNING id INTO v_evt_id;

    BEGIN
      UPDATE public.events SET published_at = now() WHERE id = v_evt_id;
      v_c1_pub_at_blk := false;
    EXCEPTION WHEN insufficient_privilege OR OTHERS THEN NULL;
    END;

    -- profiles column protection intact
    v_c1_profile_ok := true;
    BEGIN
      UPDATE public.profiles SET role = 'admin' WHERE id = v_host_a_uid;
      v_c1_profile_ok := false;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    RESET ROLE;

    DELETE FROM public.events WHERE id = v_evt_id;

    INSERT INTO pg_temp.s10_verify_results VALUES (
      1,
      CASE WHEN v_c1_plans AND v_c1_legacy AND v_c1_rls AND v_c1_priv AND v_c1_writes_blk AND v_c1_pub_at_blk AND v_c1_profile_ok THEN 'PASS' ELSE 'FAIL' END,
      'D2/D7 Six active plans, legacy deactivated, RLS, zero client writes & published_at/profile guards',
      format('plans=%s legacy=%s rls=%s priv=%s blk=%s pubAt=%s prof=%s', v_c1_plans, v_c1_legacy, v_c1_rls, v_c1_priv, v_c1_writes_blk, v_c1_pub_at_blk, v_c1_profile_ok)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 2: effective_plan() across all states WITHOUT cron
    -- ------------------------------------------------------------------------
    PERFORM public.activate_subscription(v_comp_a_uid, 'company_pro', 'monthly', now());
    SELECT * INTO v_ep FROM public.effective_plan(v_comp_a_uid) LIMIT 1;
    v_c2_active := (v_ep.plan_code = 'company_pro' AND v_ep.is_paid = true AND v_ep.is_in_grace = false AND v_ep.can_transact = true);

    UPDATE public.subscriptions SET status = 'trialing' WHERE id = v_ep.subscription_id;
    SELECT * INTO v_ep FROM public.effective_plan(v_comp_a_uid) LIMIT 1;
    v_c2_trial := (v_ep.plan_code = 'company_pro' AND v_ep.is_paid = true AND v_ep.is_in_grace = false);

    UPDATE public.subscriptions
    SET status = 'past_due', current_period_end = now() - interval '1 day', grace_period_end = now() + interval '2 days'
    WHERE id = v_ep.subscription_id;
    SELECT * INTO v_ep FROM public.effective_plan(v_comp_a_uid) LIMIT 1;
    v_c2_past_due := (v_ep.plan_code = 'company_pro' AND v_ep.is_paid = true AND v_ep.is_in_grace = true);

    -- Status still 'active', period ended 1 day ago (no cron run) -> still inside 3d grace -> paid
    UPDATE public.subscriptions
    SET status = 'active', current_period_end = now() - interval '1 day', grace_period_end = NULL
    WHERE id = v_ep.subscription_id;
    SELECT * INTO v_ep FROM public.effective_plan(v_comp_a_uid) LIMIT 1;
    v_c2_grace_nocron := (v_ep.plan_code = 'company_pro' AND v_ep.is_paid = true AND v_ep.is_in_grace = true);

    -- Status still 'active', period ended 4 days ago (no cron run) -> grace over -> company_free
    UPDATE public.subscriptions
    SET status = 'active', current_period_end = now() - interval '4 days', grace_period_end = NULL
    WHERE id = v_ep.subscription_id;
    SELECT * INTO v_ep FROM public.effective_plan(v_comp_a_uid) LIMIT 1;
    v_c2_exp_nocron := (v_ep.plan_code = 'company_free' AND v_ep.is_paid = false AND v_ep.can_transact = false);

    INSERT INTO pg_temp.s10_verify_results VALUES (
      2,
      CASE WHEN v_c2_active AND v_c2_trial AND v_c2_past_due AND v_c2_grace_nocron AND v_c2_exp_nocron THEN 'PASS' ELSE 'FAIL' END,
      'D3 effective_plan() across active, trialing, past_due, grace-without-cron & expired-without-cron',
      format('active=%s trial=%s pastDue=%s graceNoCron=%s expNoCron=%s', v_c2_active, v_c2_trial, v_c2_past_due, v_c2_grace_nocron, v_c2_exp_nocron)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 3: Host 5-event lifetime cap, cancelled drafts vs published, invite-only & 10-invite cap
    -- ------------------------------------------------------------------------
    PERFORM set_config('request.jwt.claim.sub', v_host_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;

    -- Never-published cancelled draft must NOT count toward 5
    INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline)
    VALUES (v_host_a_uid, v_evt_cat_id, 's10v Never Published Draft', 'Draft cancelled before ever publishing should not count.', v_evt_far_date, 'Dhaka', 'Dhaka', 80, 30000, 60000, v_far_deadline)
    RETURNING id INTO v_draft_cancel_id;
    PERFORM public.cancel_event(v_draft_cancel_id, 's10v cancelling draft before publish');

    -- Publish 5 events
    v_c3_five_ok := true;
    FOR i IN 1..5 LOOP
      INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline)
      VALUES (v_host_a_uid, v_evt_cat_id, 's10v Host Event ' || i, 'Testing five lifetime free published events for host_free.', v_evt_far_date, 'Dhaka', 'Dhaka', 100, 50000, 150000, v_far_deadline)
      RETURNING id INTO v_evt_id;
      v_host_evt_ids := array_append(v_host_evt_ids, v_evt_id);
      PERFORM public.publish_event(v_evt_id);
    END LOOP;

    -- Cancel event #5 after publishing -> MUST still count
    v_pub_cancel_id := v_host_evt_ids[5];
    PERFORM public.cancel_event(v_pub_cancel_id, 's10v cancelling already-published event');

    -- Invite-only works for host_free on event #1
    v_c3_inv_only_ok := public.set_event_invite_only(v_host_evt_ids[1], true);

    -- 6th publish must fail with SUBSCRIPTION_REQUIRED (even with cancelled draft + cancelled published #5)
    INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline)
    VALUES (v_host_a_uid, v_evt_cat_id, 's10v Host Event 6th', 'Sixth publish on host_free should raise SUBSCRIPTION_REQUIRED.', v_evt_far_date, 'Dhaka', 'Dhaka', 100, 50000, 150000, v_far_deadline)
    RETURNING id INTO v_evt_id;
    v_host_evt_ids := array_append(v_host_evt_ids, v_evt_id);

    BEGIN
      PERFORM public.publish_event(v_evt_id);
      v_c3_sixth_blk := false;
    EXCEPTION WHEN OTHERS THEN
      v_c3_sixth_blk := (SQLERRM LIKE '%SUBSCRIPTION_REQUIRED%');
    END;
    RESET ROLE;

    SELECT (published_at IS NULL) INTO v_c3_draft_nocnt FROM public.events WHERE id = v_draft_cancel_id;
    SELECT (published_at IS NOT NULL AND status = 'cancelled') INTO v_c3_pub_counts FROM public.events WHERE id = v_pub_cancel_id;

    -- Activate host_monthly -> 6th publish succeeds
    PERFORM public.activate_subscription(v_host_a_uid, 'host_monthly', 'monthly', now());
    PERFORM set_config('request.jwt.claim.sub', v_host_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.publish_event(v_host_evt_ids[6]);
    v_c3_paid_ok := true;
    RESET ROLE;

    -- Lapse host_monthly beyond grace without cron -> 7th publish blocked again
    UPDATE public.subscriptions
    SET current_period_end = now() - interval '5 days', grace_period_end = NULL
    WHERE subscriber_id = v_host_a_uid AND status = 'active';

    PERFORM set_config('request.jwt.claim.sub', v_host_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline)
    VALUES (v_host_a_uid, v_evt_cat_id, 's10v Host Event 7th Lapsed', 'Seventh publish after host_monthly lapses should be blocked.', v_evt_far_date, 'Dhaka', 'Dhaka', 100, 50000, 150000, v_far_deadline)
    RETURNING id INTO v_evt_id;
    v_host_evt_ids := array_append(v_host_evt_ids, v_evt_id);
    BEGIN
      PERFORM public.publish_event(v_evt_id);
      v_c3_lapsed_blk := false;
    EXCEPTION WHEN OTHERS THEN
      v_c3_lapsed_blk := (SQLERRM LIKE '%SUBSCRIPTION_REQUIRED%');
    END;
    RESET ROLE;

    -- 11th invitation rejected for both host_free and host_monthly (max_invites_per_event = 10)
    FOR i IN 1..9 LOOP
      v_tmp_uid := gen_random_uuid();
      v_extra_comp_uids := array_append(v_extra_comp_uids, v_tmp_uid);
      INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
      VALUES (v_tmp_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's10v-ec-' || i || '@s10-verify.plankori.local', '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', json_build_object('role', 'company', 'full_name', 's10v EC ' || i, 'business_name', 's10v Extra Co ' || i), now(), now());
      SELECT id INTO v_tmp_cid FROM public.companies WHERE owner_id = v_tmp_uid;
      UPDATE public.companies SET verification_status = 'verified', verified_at = now() WHERE id = v_tmp_cid;
      v_extra_comp_ids := array_append(v_extra_comp_ids, v_tmp_cid);
    END LOOP;

    PERFORM set_config('request.jwt.claim.sub', v_host_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.invite_company_to_event(v_host_evt_ids[1], v_comp_a_id, 's10v invite 1');
    FOR i IN 1..9 LOOP
      PERFORM public.invite_company_to_event(v_host_evt_ids[1], v_extra_comp_ids[i], 's10v extra invite');
    END LOOP;
    -- 11th invite on host_free (lapsed) must raise INVITE_LIMIT_REACHED
    BEGIN
      PERFORM public.invite_company_to_event(v_host_evt_ids[1], v_comp_b_id, 's10v 11th invite');
      v_c3_inv_11_blk := false;
    EXCEPTION WHEN OTHERS THEN
      v_c3_inv_11_blk := (SQLERRM LIKE '%INVITE_LIMIT_REACHED%');
    END;
    RESET ROLE;

    -- Also verify 11th invite on active host_monthly
    PERFORM public.activate_subscription(v_host_a_uid, 'host_monthly', 'monthly', now());
    PERFORM set_config('request.jwt.claim.sub', v_host_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.invite_company_to_event(v_host_evt_ids[1], v_comp_b_id, 's10v 11th invite paid');
      v_c3_inv_11_blk := false;
    EXCEPTION WHEN OTHERS THEN
      v_c3_inv_11_blk := v_c3_inv_11_blk AND (SQLERRM LIKE '%INVITE_LIMIT_REACHED%');
    END;
    RESET ROLE;

    INSERT INTO pg_temp.s10_verify_results VALUES (
      3,
      CASE WHEN v_c3_five_ok AND v_c3_sixth_blk AND v_c3_draft_nocnt AND v_c3_pub_counts AND v_c3_paid_ok AND v_c3_lapsed_blk AND v_c3_inv_only_ok AND v_c3_inv_11_blk THEN 'PASS' ELSE 'FAIL' END,
      'D5 Host 5 lifetime free events, draft vs cancelled published, host_monthly, invite-only & 10-invite cap',
      format('five=%s sixthBlk=%s draftNo=%s pubCnt=%s paid=%s lapsedBlk=%s invOnly=%s inv11=%s', v_c3_five_ok, v_c3_sixth_blk, v_c3_draft_nocnt, v_c3_pub_counts, v_c3_paid_ok, v_c3_lapsed_blk, v_c3_inv_only_ok, v_c3_inv_11_blk)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 4: Company gating, 100/mo fair-use cap & lapsed awarded-contract freedom
    -- ------------------------------------------------------------------------
    -- comp_b is still company_free
    PERFORM set_config('request.jwt.claim.sub', v_comp_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) = 0 INTO v_c4_free_jobs_0 FROM public.company_open_events WHERE id = v_host_evt_ids[2];
    BEGIN
      PERFORM public.submit_bid(v_host_evt_ids[2], 120000, 's10v Free company bid should be rejected by subscription gate.', '[{"title":"Full Plan","description":"Package details","quantity":1,"unit_price":120000}]'::jsonb, '[]'::jsonb, v_bid_valid);
      v_c4_free_bid_blk := false;
    EXCEPTION WHEN OTHERS THEN
      v_c4_free_bid_blk := (SQLERRM LIKE '%SUBSCRIPTION_REQUIRED%');
    END;
    RESET ROLE;

    -- Grant comp_a company_pro, verify job board + bid work
    PERFORM public.activate_subscription(v_comp_a_uid, 'company_pro', 'monthly', now());
    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) >= 1 INTO v_c4_pro_jobs_ok FROM public.company_open_events WHERE id = v_host_evt_ids[2];
    v_bid_id := public.submit_bid(v_host_evt_ids[2], 120000, 's10v Company Pro verified bid on open event for verification.', '[{"title":"Full Plan","description":"Package details","quantity":1,"unit_price":120000}]'::jsonb, '[]'::jsonb, v_bid_valid);
    v_c4_pro_bid_ok := (v_bid_id IS NOT NULL);
    RESET ROLE;

    -- Preset comp_a monthly bids_submitted_count = 100 -> 101st bid returns QUOTA_EXCEEDED
    INSERT INTO public.subscription_usage (subscriber_id, period_month, bids_submitted_count)
    VALUES (v_comp_a_uid, v_month, 100)
    ON CONFLICT (subscriber_id, period_month) DO UPDATE SET bids_submitted_count = 100;

    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.submit_bid(v_host_evt_ids[3], 120000, 's10v 101st bid in month should trigger QUOTA_EXCEEDED fair-use cap.', '[{"title":"Full Plan","description":"Package details","quantity":1,"unit_price":120000}]'::jsonb, '[]'::jsonb, v_bid_valid);
      v_c4_101_quota := false;
    EXCEPTION WHEN OTHERS THEN
      v_c4_101_quota := (SQLERRM LIKE '%QUOTA_EXCEEDED%');
    END;
    RESET ROLE;

    -- Award event #2 (actually create a fresh near-date multi-day event so bookings/deliveries & multiple service dates work)
    PERFORM set_config('request.jwt.claim.sub', v_host_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    INSERT INTO public.events (host_id, category_id, title, description, event_date, event_end_date, division, district, guest_count, budget_min, budget_max, bidding_deadline)
    VALUES (v_host_b_uid, v_evt_cat_id, 's10v Awarded Event One', 'Near-date event for testing commission snapshot and lapsed contract freedom.', v_evt_date, v_evt_date + 4, 'Dhaka', 'Dhaka', 150, 100000, 300000, v_deadline_iso)
    RETURNING id INTO v_evt_award1_id;
    PERFORM public.publish_event(v_evt_award1_id);
    RESET ROLE;

    UPDATE public.subscription_usage SET bids_submitted_count = 1 WHERE subscriber_id = v_comp_a_uid AND period_month = v_month;

    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_bid_id := public.submit_bid(v_evt_award1_id, 200000, 's10v Bid for near-date awarded event to test contract continuity.', '[{"title":"Turnkey","description":"All inclusive","quantity":1,"unit_price":200000}]'::jsonb, '[]'::jsonb, v_bid_valid_near);
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_host_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res_json := public.award_event_to_bid(v_evt_award1_id, v_bid_id);
    v_old_snap := (v_res_json ->> 'commission_rate_pct')::numeric(5, 2);
    RESET ROLE;

    -- Now make comp_a lapse past grace (without cron) and vend_a active on vendor_pro
    UPDATE public.subscriptions SET current_period_end = now() - interval '5 days', grace_period_end = NULL WHERE subscriber_id = v_comp_a_uid AND status = 'active';
    PERFORM public.activate_subscription(v_vend_a_uid, 'vendor_pro', 'monthly', now());

    -- Lapsed comp_a can STILL send_rfq, counter_quotation, accept_quotation, create tasks, and send chat!
    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_rfq1_id := public.send_rfq(v_evt_award1_id, v_vend_a_id, NULL, v_vnd_cat_id, 's10v Lapsed Comp RFQ', 'Lapsed company sending RFQ on already-awarded event must succeed.', v_evt_date, 150, 50000, 'Banani, Dhaka 1213', v_rfq_deadline);
    v_c4_lapsed_rfq := (v_rfq1_id IS NOT NULL);
    RESET ROLE;

    -- vend_a submits quotation
    PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_q1_id := public.submit_quotation(v_rfq1_id, 50000, '[{"title":"Catering","description":"Buffet","quantity":1,"unit_price":50000}]'::jsonb);
    RESET ROLE;

    -- Lapsed comp_a counters quotation
    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_c4_lapsed_cnt := (public.counter_quotation(v_q1_id, 45000, 's10v lapsed counter') = 'countered_by_company');
    RESET ROLE;

    -- vend_a revises quotation, then lapsed comp_a accepts quotation -> booking created!
    PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.revise_quotation(v_q1_id, 48000, '[{"title":"Catering","description":"Buffet","quantity":1,"unit_price":48000}]'::jsonb, 's10v revised');
    RESET ROLE;

    -- Move vend_a past grace too before testing lapsed vendor actions + accept_quotation
    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res_json := public.accept_quotation(v_q1_id);
    v_bkg1_id := (v_res_json ->> 'booking_id')::uuid;
    v_c4_lapsed_acc := (v_bkg1_id IS NOT NULL);

    -- Lapsed comp_a checklist task & chat
    v_c4_lapsed_task := (public.upsert_event_task(v_evt_award1_id, NULL, 's10v Lapsed Task', NULL, NULL, NULL, NULL, true, 'todo') IS NOT NULL);
    SELECT id INTO v_tmp_uid FROM public.conversations WHERE event_id = v_evt_award1_id AND type = 'host_company' LIMIT 1;
    v_c4_lapsed_chat := EXISTS (SELECT 1 FROM public.send_chat_message(v_tmp_uid, 's10v lapsed company chat check'));
    RESET ROLE;

    INSERT INTO pg_temp.s10_verify_results VALUES (
      4,
      CASE WHEN v_c4_free_bid_blk AND v_c4_free_jobs_0 AND v_c4_pro_jobs_ok AND v_c4_pro_bid_ok AND v_c4_101_quota AND v_c4_lapsed_rfq AND v_c4_lapsed_cnt AND v_c4_lapsed_acc AND v_c4_lapsed_task AND v_c4_lapsed_chat THEN 'PASS' ELSE 'FAIL' END,
      'D5 Company gating, 100/mo fair-use cap & lapsed company full access to awarded contracts',
      format('freeBid=%s freeJobs0=%s proJobs=%s proBid=%s q101=%s rfq=%s cnt=%s acc=%s task=%s chat=%s', v_c4_free_bid_blk, v_c4_free_jobs_0, v_c4_pro_jobs_ok, v_c4_pro_bid_ok, v_c4_101_quota, v_c4_lapsed_rfq, v_c4_lapsed_cnt, v_c4_lapsed_acc, v_c4_lapsed_task, v_c4_lapsed_chat)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 5: Vendor gating, VENDOR_NOT_ACCEPTING_RFQS, lapsed vendor contracts, 201st cap, directory, 3-service cap
    -- ------------------------------------------------------------------------
    -- Reactivate comp_a on company_pro; vend_b stays vendor_free
    PERFORM public.activate_subscription(v_comp_a_uid, 'company_pro', 'monthly', now());
    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.send_rfq(v_evt_award1_id, v_vend_b_id, NULL, v_vnd_cat_id, 's10v RFQ To Free Vendor', 'Sending RFQ to vendor_free should return VENDOR_NOT_ACCEPTING_RFQS.', v_evt_date, 100, 40000, 'Banani, Dhaka', v_rfq_deadline);
      v_c5_send_rfq_blk := false;
    EXCEPTION WHEN OTHERS THEN
      v_c5_send_rfq_blk := (SQLERRM LIKE '%VENDOR_NOT_ACCEPTING_RFQS%');
    END;
    RESET ROLE;

    -- Create an RFQ to vend_a while vend_a is on vendor_pro, then lapse vend_a to test submit_quotation block + lapsed revise/withdraw/decline/delivery
    -- Wait: to test vendor_free submit_quotation block cleanly, insert an active RFQ for vend_b via service role (simulating RFQ sent before vend_b lapsed)
    INSERT INTO public.rfqs (event_id, company_id, vendor_id, category_id, title, requirements_description, service_date, guest_or_unit_count, delivery_location, response_deadline, status)
    VALUES (v_evt_award1_id, v_comp_a_id, v_vend_b_id, v_vnd_cat_id, 's10v Pre-Lapse RFQ', 'Pre-existing RFQ to test vendor_free submit_quotation rejection.', v_evt_date, 50, 'Dhaka', v_rfq_deadline, 'sent')
    RETURNING id INTO v_rfq_decl_id;

    PERFORM set_config('request.jwt.claim.sub', v_vend_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.submit_quotation(v_rfq_decl_id, 25000, '[{"title":"Decor","description":"Stage","quantity":1,"unit_price":25000}]'::jsonb);
      v_c5_free_q_blk := false;
    EXCEPTION WHEN OTHERS THEN
      v_c5_free_q_blk := (SQLERRM LIKE '%SUBSCRIPTION_REQUIRED%');
    END;
    -- vendor_free CAN decline existing RFQ!
    v_c5_lapsed_dec := (public.decline_rfq(v_rfq_decl_id, 's10v vendor_free decline allowed') = 'declined');
    RESET ROLE;

    -- Set up second RFQ for vend_a while active -> quote -> counter -> lapse vend_a -> revise & withdraw allowed!
    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_rfq_wd_id := public.send_rfq(v_evt_award1_id, v_vend_a_id, NULL, v_vnd_cat2_id, 's10v Lapsed Vendor Flow', 'Testing lapsed vendor revise and withdraw quotation actions.', v_evt_date + 1, 100, 30000, 'Banani, Dhaka', v_rfq_deadline);
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_q_wd_id := public.submit_quotation(v_rfq_wd_id, 30000, '[{"title":"Lighting","description":"LED","quantity":1,"unit_price":30000}]'::jsonb);
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.counter_quotation(v_q_wd_id, 27000, 's10v counter before vendor lapse');
    RESET ROLE;

    -- Confirm booking v_bkg1_id via service role, shift service_date to tomorrow Dhaka for start_delivery, then lapse vend_a beyond grace
    PERFORM public.confirm_booking(v_bkg1_id);
    UPDATE public.bookings SET service_date = v_today_dhaka + 1 WHERE id = v_bkg1_id;
    UPDATE public.subscriptions SET current_period_end = now() - interval '5 days', grace_period_end = NULL WHERE subscriber_id = v_vend_a_uid AND status = 'active';

    PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_c5_lapsed_rev := (public.revise_quotation(v_q_wd_id, 28000, '[{"title":"Lighting","description":"LED","quantity":1,"unit_price":28000}]'::jsonb, 's10v lapsed revise') = 2);
    v_c5_lapsed_wd := (public.withdraw_quotation(v_q_wd_id, 's10v lapsed withdraw') = 'withdrawn');
    v_c5_lapsed_deliv := (
      public.start_delivery(v_bkg1_id) = 'in_delivery'
      AND public.mark_delivered(v_bkg1_id, 's10v lapsed delivery completed') = 'delivered'
    );
    RESET ROLE;

    -- 201st quotation returns QUOTA_EXCEEDED for vendor_pro
    PERFORM public.activate_subscription(v_vend_a_uid, 'vendor_pro', 'monthly', now());
    INSERT INTO public.subscription_usage (subscriber_id, period_month, quotations_submitted_count)
    VALUES (v_vend_a_uid, v_month, 200)
    ON CONFLICT (subscriber_id, period_month) DO UPDATE SET quotations_submitted_count = 200;

    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_rfq2_id := public.send_rfq(v_evt_award1_id, v_vend_a_id, NULL, v_vnd_cat3_id, 's10v 201st Quote Cap', 'Testing vendor_pro 200/month fair-use quotation limit.', v_evt_date + 2, 100, 30000, 'Banani, Dhaka', v_rfq_deadline);
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.submit_quotation(v_rfq2_id, 30000, '[{"title":"Extra","description":"Item","quantity":1,"unit_price":30000}]'::jsonb);
      v_c5_201_quota := false;
    EXCEPTION WHEN OTHERS THEN
      v_c5_201_quota := (SQLERRM LIKE '%QUOTA_EXCEEDED%');
    END;
    RESET ROLE;

    -- search_public_vendors & public_vendors (as anon) return accepts_rfqs=true for vend_a and false for vend_b without exposing plan/status
    SET LOCAL ROLE anon;
    SELECT (
      (SELECT spv.accepts_rfqs FROM public.search_public_vendors(NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 's10v Caterer A', 'relevance', 5, 0) spv WHERE spv.id = v_vend_a_id) = true
      AND (SELECT spv.accepts_rfqs FROM public.search_public_vendors(NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 's10v Decor B', 'relevance', 5, 0) spv WHERE spv.id = v_vend_b_id) = false
      AND (SELECT pv.accepts_rfqs FROM public.public_vendors pv WHERE pv.id = v_vend_a_id) = true
      AND (SELECT pv.accepts_rfqs FROM public.public_vendors pv WHERE pv.id = v_vend_b_id) = false
    ) INTO v_c5_dir_flags;
    RESET ROLE;

    v_c5_dir_flags := v_c5_dir_flags
      AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'public_vendors'
          AND column_name IN ('plan_code', 'tier', 'subscription_status', 'current_period_end')
      );

    -- vendor_free active service cap = 3 (4th -> SERVICE_LIMIT_REACHED)
    PERFORM set_config('request.jwt.claim.sub', v_vend_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    FOR i IN 1..4 LOOP
      INSERT INTO public.vendor_services (vendor_id, category_id, title, description, pricing_unit, base_price)
      VALUES (v_vend_b_id, v_vnd_cat_id, 's10v Service ' || i, 'Testing vendor_free active service cap of 3 packages.', 'per_event', 15000)
      RETURNING id INTO v_evt_id;
      v_svc_ids := array_append(v_svc_ids, v_evt_id);
      IF i <= 3 THEN
        PERFORM public.set_vendor_service_active(v_evt_id, true);
      ELSE
        BEGIN
          PERFORM public.set_vendor_service_active(v_evt_id, true);
          v_c5_svc_cap_3 := false;
        EXCEPTION WHEN OTHERS THEN
          v_c5_svc_cap_3 := (SQLERRM LIKE '%SERVICE_LIMIT_REACHED%');
        END;
      END IF;
    END LOOP;
    RESET ROLE;

    INSERT INTO pg_temp.s10_verify_results VALUES (
      5,
      CASE WHEN v_c5_free_q_blk AND v_c5_send_rfq_blk AND v_c5_lapsed_rev AND v_c5_lapsed_wd AND v_c5_lapsed_dec AND v_c5_lapsed_deliv AND v_c5_201_quota AND v_c5_dir_flags AND v_c5_svc_cap_3 THEN 'PASS' ELSE 'FAIL' END,
      'D5 Vendor gating, VENDOR_NOT_ACCEPTING_RFQS, lapsed contracts, 200 cap, accepts_rfqs privacy & 3-service cap',
      format('qBlk=%s rfqBlk=%s rev=%s wd=%s dec=%s deliv=%s q201=%s dir=%s svc3=%s', v_c5_free_q_blk, v_c5_send_rfq_blk, v_c5_lapsed_rev, v_c5_lapsed_wd, v_c5_lapsed_dec, v_c5_lapsed_deliv, v_c5_201_quota, v_c5_dir_flags, v_c5_svc_cap_3)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 6: Platform commission setting, admin bounds/audit & contract snapshot preservation
    -- ------------------------------------------------------------------------
    -- Non-admin rejected
    PERFORM set_config('request.jwt.claim.sub', v_host_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_c6_admin_only := true;
    BEGIN
      PERFORM public.admin_set_commission_rate('company', 4.00);
      v_c6_admin_only := false;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    RESET ROLE;

    -- Admin bounds rejected (<3, >5, >2 decimals) & valid 4.50% accepted
    PERFORM set_config('request.jwt.claim.sub', v_admin_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_c6_bounds_blk := true;
    BEGIN
      PERFORM public.admin_set_commission_rate('company', 2.99);
      v_c6_bounds_blk := false;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    BEGIN
      PERFORM public.admin_set_commission_rate('company', 5.01);
      v_c6_bounds_blk := false;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    BEGIN
      PERFORM public.admin_set_commission_rate('company', 3.125);
      v_c6_bounds_blk := false;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;

    v_rate := public.admin_set_commission_rate('company', 4.50);
    PERFORM public.admin_set_commission_rate('vendor', 4.25);
    RESET ROLE;

    SELECT EXISTS (
      SELECT 1 FROM public.audit_logs
      WHERE actor_id = v_admin_uid
        AND action = 'commission_rate_updated'
        AND entity_type = 'platform_settings'
        AND (new_values ->> 'pct')::numeric = 4.50
    ) INTO v_c6_audit_ok;

    -- Award a second event at 4.50% and verify existing event #1 milestones stayed at v_old_snap
    PERFORM set_config('request.jwt.claim.sub', v_host_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline)
    VALUES (v_host_b_uid, v_evt_cat_id, 's10v Awarded Event Two', 'Second event awarded after commission change to 4.50%.', v_evt_far_date, 'Dhaka', 'Dhaka', 150, 100000, 300000, v_far_deadline)
    RETURNING id INTO v_evt_award2_id;
    PERFORM public.publish_event(v_evt_award2_id);
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_bid2_id := public.submit_bid(v_evt_award2_id, 200000, 's10v Bid for second awarded event to verify live 4.50% snapshot.', '[{"title":"Turnkey","description":"All inclusive","quantity":1,"unit_price":200000}]'::jsonb, '[]'::jsonb, v_bid_valid);
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_host_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res_json := public.award_event_to_bid(v_evt_award2_id, v_bid2_id);
    v_new_snap := (v_res_json ->> 'commission_rate_pct')::numeric(5, 2);
    RESET ROLE;

    v_c6_award_snap := (v_old_snap = v_orig_comp_pct AND v_new_snap = 4.50);
    SELECT bool_and(commission_rate_pct = v_old_snap) INTO v_c6_old_intact
    FROM public.escrow_milestones WHERE event_id = v_evt_award1_id AND track = 'host_to_company';

    -- Check vendor commission rate preview & accept_quotation uses live 4.25% while old booking v_bkg1_id kept original snapshot
    v_c6_accept_snap := (
      NOT has_function_privilege('authenticated', 'public.get_commission_rate(text)', 'EXECUTE')
      AND public.get_commission_rate('vendor') = 4.25
    );

    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_c6_accept_snap := v_c6_accept_snap AND (public.get_quotation_commission_rate(v_q1_id) = 4.25);
    RESET ROLE;

    -- Quote & accept v_rfq2_id (reset vend_a monthly usage first) to verify new booking & milestones snapshot 4.25%
    UPDATE public.subscription_usage SET quotations_submitted_count = 0 WHERE subscriber_id = v_vend_a_uid AND period_month = v_month;
    PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_q2_id := public.submit_quotation(v_rfq2_id, 40000, '[{"title":"Stage","description":"Setup","quantity":1,"unit_price":40000}]'::jsonb);
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res_json := public.accept_quotation(v_q2_id);
    RESET ROLE;

    v_c6_accept_snap := v_c6_accept_snap
      AND ((v_res_json ->> 'commission_rate_pct')::numeric(5, 2) = 4.25)
      AND ((SELECT commission_rate_pct FROM public.bookings WHERE id = v_bkg1_id) = v_orig_vend_pct);

    INSERT INTO pg_temp.s10_verify_results VALUES (
      6,
      CASE WHEN v_c6_award_snap AND v_c6_accept_snap AND v_c6_old_intact AND v_c6_admin_only AND v_c6_bounds_blk AND v_c6_audit_ok THEN 'PASS' ELSE 'FAIL' END,
      'D4 Platform commission 3-5% admin bounds, audit log, live snapshotting & old milestone preservation',
      format('award=%s accept=%s oldIntact=%s adminOnly=%s bounds=%s audit=%s', v_c6_award_snap, v_c6_accept_snap, v_c6_old_intact, v_c6_admin_only, v_c6_bounds_blk, v_c6_audit_ok)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 7: get_public_pricing (anon), admin grant/revoke & service-role-only locks
    -- ------------------------------------------------------------------------
    SET LOCAL ROLE anon;
    v_res_json := public.get_public_pricing();
    v_c7_anon_pricing := (
      jsonb_array_length(v_res_json -> 'plans') = 6
      AND (v_res_json -> 'commission' ->> 'companyPct')::numeric = 4.50
      AND (v_res_json -> 'commission' ->> 'vendorPct')::numeric = 4.25
    );
    RESET ROLE;

    SELECT (
      NOT has_function_privilege('anon', 'public.activate_subscription(uuid, text, public.billing_cycle, timestamptz)', 'EXECUTE')
      AND NOT has_function_privilege('authenticated', 'public.activate_subscription(uuid, text, public.billing_cycle, timestamptz)', 'EXECUTE')
      AND NOT has_function_privilege('anon', 'public.process_subscription_expiries()', 'EXECUTE')
      AND NOT has_function_privilege('authenticated', 'public.process_subscription_expiries()', 'EXECUTE')
    ) INTO v_c7_svc_only_blk;

    PERFORM set_config('request.jwt.claim.sub', v_admin_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;

    v_sub_id := public.admin_grant_subscription(v_comp_b_uid, 'company_pro', 15, 'trialing', 's10v promo trial');
    v_c7_admin_grant := (v_sub_id IS NOT NULL);

    -- Role mismatch & days out of range & short reason rejected
    v_c7_role_chk := true;
    BEGIN
      PERFORM public.admin_grant_subscription(v_comp_b_uid, 'vendor_pro', 15, 'active', 's10v wrong role');
      v_c7_role_chk := false;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    BEGIN
      PERFORM public.admin_grant_subscription(v_comp_b_uid, 'company_pro', 400, 'active', 's10v too many days');
      v_c7_role_chk := false;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    BEGIN
      PERFORM public.admin_grant_subscription(v_comp_b_uid, 'company_pro', 10, 'active', 'no');
      v_c7_role_chk := false;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;

    PERFORM public.admin_revoke_subscription(v_comp_b_uid, 's10v test revoke');
    RESET ROLE;

    SELECT (
      (SELECT plan_code FROM public.effective_plan(v_comp_b_uid) LIMIT 1) = 'company_free'
      AND EXISTS (SELECT 1 FROM public.audit_logs WHERE actor_id = v_admin_uid AND action = 'subscription_granted')
      AND EXISTS (SELECT 1 FROM public.audit_logs WHERE actor_id = v_admin_uid AND action = 'subscription_revoked')
    ) INTO v_c7_admin_revoke;

    INSERT INTO pg_temp.s10_verify_results VALUES (
      7,
      CASE WHEN v_c7_anon_pricing AND v_c7_admin_grant AND v_c7_admin_revoke AND v_c7_role_chk AND v_c7_svc_only_blk THEN 'PASS' ELSE 'FAIL' END,
      'D4/D6 get_public_pricing (anon), admin grant/revoke validation/audit & service-role-only locks',
      format('anon=%s grant=%s revoke=%s roleChk=%s svcLock=%s', v_c7_anon_pricing, v_c7_admin_grant, v_c7_admin_revoke, v_c7_role_chk, v_c7_svc_only_blk)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 8: Renewal math & schedule_cancel / resume ownership
    -- ------------------------------------------------------------------------
    PERFORM public.activate_subscription(v_host_b_uid, 'host_monthly', 'monthly', now());
    SELECT current_period_end, round(EXTRACT(EPOCH FROM (current_period_end - current_period_start)) / 86400.0)
    INTO v_base_end, v_cnt
    FROM public.effective_plan(v_host_b_uid) LIMIT 1;
    v_c8_fresh_math := (v_cnt = 30);

    -- Renewal while active extends from existing current_period_end by 365 days
    PERFORM public.activate_subscription(v_host_b_uid, 'host_monthly', 'annual', now());
    SELECT current_period_end INTO v_renew_end FROM public.effective_plan(v_host_b_uid) LIMIT 1;
    v_c8_renew_math := (abs(EXTRACT(EPOCH FROM (v_renew_end - (v_base_end + interval '365 days')))) < 2);

    -- Owner can schedule cancel & resume; non-owner / free user rejected
    PERFORM set_config('request.jwt.claim.sub', v_host_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res_json := public.schedule_cancel_at_period_end();
    v_c8_cancel_own := ((v_res_json ->> 'cancelAtPeriodEnd')::boolean = true);
    v_res_json := public.resume_subscription();
    v_c8_resume_ok := ((v_res_json ->> 'cancelAtPeriodEnd')::boolean = false);
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_c8_cancel_other := true;
    BEGIN
      PERFORM public.schedule_cancel_at_period_end();
      v_c8_cancel_other := false;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    RESET ROLE;

    INSERT INTO pg_temp.s10_verify_results VALUES (
      8,
      CASE WHEN v_c8_fresh_math AND v_c8_renew_math AND v_c8_cancel_own AND v_c8_cancel_other AND v_c8_resume_ok THEN 'PASS' ELSE 'FAIL' END,
      'D6 Renewal period extension math (30d/365d) & owner-only schedule_cancel / resume',
      format('fresh=%s renew=%s cancelOwn=%s cancelOther=%s resume=%s', v_c8_fresh_math, v_c8_renew_math, v_c8_cancel_own, v_c8_cancel_other, v_c8_resume_ok)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 9: process_subscription_expiries idempotency, reminders, grace, fallback & oldest-kept vendor pause
    -- ------------------------------------------------------------------------
    -- 1) host_b ends in 5 days -> 7d reminder once
    UPDATE public.subscriptions
    SET status = 'active', current_period_end = now() + interval '5 days', grace_period_end = NULL
    WHERE subscriber_id = v_host_b_uid AND status = 'active';

    -- 2) comp_a ends in 12 hours -> 1d reminder once
    UPDATE public.subscriptions
    SET status = 'active', current_period_end = now() + interval '12 hours', grace_period_end = NULL
    WHERE subscriber_id = v_comp_a_uid AND status = 'active';

    -- 3) vend_a ended 1 day ago -> moved to past_due + grace_start reminder once
    UPDATE public.subscriptions
    SET status = 'active', current_period_end = now() - interval '1 day', grace_period_end = NULL
    WHERE subscriber_id = v_vend_a_uid AND status = 'active';

    -- 4) vend_b on vendor_pro with 5 services, ended 5 days ago -> downgraded to vendor_free, oldest 3 kept active, newest 2 paused
    PERFORM public.activate_subscription(v_vend_b_uid, 'vendor_pro', 'monthly', now());
    PERFORM set_config('request.jwt.claim.sub', v_vend_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.set_vendor_service_active(v_svc_ids[4], true);
    INSERT INTO public.vendor_services (vendor_id, category_id, title, description, pricing_unit, base_price)
    VALUES (v_vend_b_id, v_vnd_cat_id, 's10v Service 5', 'Fifth service to verify oldest 3 active kept on downgrade.', 'per_event', 20000)
    RETURNING id INTO v_evt_id;
    v_svc_ids := array_append(v_svc_ids, v_evt_id);
    PERFORM public.set_vendor_service_active(v_evt_id, true);
    RESET ROLE;

    -- Stagger created_at cleanly so oldest 3 vs newest 2 are unambiguous
    FOR i IN 1..5 LOOP
      UPDATE public.vendor_services
      SET created_at = now() - make_interval(days => 10 - i)
      WHERE id = v_svc_ids[i];
    END LOOP;

    UPDATE public.subscriptions
    SET status = 'active', current_period_end = now() - interval '5 days', grace_period_end = NULL
    WHERE subscriber_id = v_vend_b_uid AND status = 'active';

    -- First run
    PERFORM public.process_subscription_expiries();

    SELECT (
      (SELECT count(*) FROM public.notifications WHERE recipient_id = v_host_b_uid AND type = 'subscription_expiring' AND params ->> 'window' = '7d') = 1
      AND (SELECT count(*) FROM public.notifications WHERE recipient_id = v_comp_a_uid AND type = 'subscription_expiring' AND params ->> 'window' = '1d') = 1
    ) INTO v_c9_rem_once;

    SELECT (
      (SELECT status FROM public.subscriptions WHERE subscriber_id = v_vend_a_uid AND status IN ('trialing','active','past_due') ORDER BY created_at DESC LIMIT 1) = 'past_due'
      AND (SELECT count(*) FROM public.notifications WHERE recipient_id = v_vend_a_uid AND type = 'subscription_expiring' AND params ->> 'window' = 'grace_start') = 1
    ) INTO v_c9_grace_once;

    SELECT (
      (SELECT plan_code FROM public.effective_plan(v_vend_b_uid) LIMIT 1) = 'vendor_free'
    ) INTO v_c9_exp_free;

    SELECT (
      (SELECT count(*) FROM public.vendor_services WHERE vendor_id = v_vend_b_id AND is_active = true AND deleted_at IS NULL) = 3
      AND (SELECT bool_and(is_active) FROM public.vendor_services WHERE id = ANY(v_svc_ids[1:3])) = true
      AND (SELECT bool_and(NOT is_active) FROM public.vendor_services WHERE id = ANY(v_svc_ids[4:5])) = true
    ) INTO v_c9_svc_oldest;

    -- Second run must be completely idempotent for our test users (no duplicate reminders or services paused)
    PERFORM public.process_subscription_expiries();
    SELECT (
      (SELECT count(*) FROM public.notifications WHERE recipient_id = v_host_b_uid AND type = 'subscription_expiring' AND params ->> 'window' = '7d') = 1
      AND (SELECT count(*) FROM public.notifications WHERE recipient_id = v_comp_a_uid AND type = 'subscription_expiring' AND params ->> 'window' = '1d') = 1
      AND (SELECT count(*) FROM public.notifications WHERE recipient_id = v_vend_a_uid AND type = 'subscription_expiring' AND params ->> 'window' = 'grace_start') = 1
    ) INTO v_c9_idempotent;

    -- Existing booking & milestones untouched
    SELECT EXISTS (
      SELECT 1 FROM public.bookings WHERE id = v_bkg1_id AND status = 'delivered'
    ) INTO v_c9_contracts_ok;

    INSERT INTO pg_temp.s10_verify_results VALUES (
      9,
      CASE WHEN v_c9_rem_once AND v_c9_grace_once AND v_c9_exp_free AND v_c9_svc_oldest AND v_c9_idempotent AND v_c9_contracts_ok THEN 'PASS' ELSE 'FAIL' END,
      'D6 process_subscription_expiries idempotency, 7d/1d/grace reminders, free fallback, oldest-kept service pause & contracts intact',
      format('rem=%s grace=%s free=%s oldest=%s idemp=%s contracts=%s', v_c9_rem_once, v_c9_grace_once, v_c9_exp_free, v_c9_svc_oldest, v_c9_idempotent, v_c9_contracts_ok)
    );

  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    INSERT INTO pg_temp.s10_verify_results VALUES (99, 'FAIL', 'Unexpected exception during verification', SQLERRM)
    ON CONFLICT (check_no) DO UPDATE SET status = 'FAIL', details = EXCLUDED.details;
  END;

  -- --------------------------------------------------------------------------
  -- POST-CLEANUP (Always runs even on assertion failure)
  -- --------------------------------------------------------------------------
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);

  UPDATE public.platform_settings SET value_numeric = v_orig_comp_pct WHERE key = 'commission_company_pct';
  UPDATE public.platform_settings SET value_numeric = v_orig_vend_pct WHERE key = 'commission_vendor_pct';

  DELETE FROM public.notifications
  WHERE recipient_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s10-verify.plankori.local');

  DELETE FROM public.conversations
  WHERE title LIKE 's10v-%'
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's10v-%' OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s10-verify.plankori.local'))
     OR rfq_id IN (
       SELECT id FROM public.rfqs
       WHERE title LIKE 's10v-%'
          OR company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local')
          OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local')
     )
     OR booking_id IN (
       SELECT id FROM public.bookings
       WHERE company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local')
          OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local')
     );

  DELETE FROM public.event_tasks
  WHERE event_id IN (SELECT id FROM public.events WHERE title LIKE 's10v-%' OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s10-verify.plankori.local'));

  DELETE FROM public.escrow_milestones
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s10-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s10-verify.plankori.local')
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's10v-%')
     OR booking_id IN (
       SELECT id FROM public.bookings
       WHERE company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local')
          OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local')
     );

  DELETE FROM public.vendor_availability
  WHERE vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local');

  DELETE FROM public.bookings
  WHERE company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local');

  DELETE FROM public.rfqs
  WHERE title LIKE 's10v-%'
     OR company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local');

  DELETE FROM public.audit_logs
  WHERE actor_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s10-verify.plankori.local');

  DELETE FROM public.vendor_services
  WHERE title LIKE 's10v-%'
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s10-verify.plankori.local');

  DELETE FROM public.events
  WHERE title LIKE 's10v-%'
     OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s10-verify.plankori.local');

  DELETE FROM auth.users WHERE email LIKE '%@s10-verify.plankori.local';
END;
$$;

SELECT check_no, status, check_name, details
FROM pg_temp.s10_verify_results
ORDER BY check_no;
