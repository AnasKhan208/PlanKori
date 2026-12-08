-- ============================================================================
-- PlanKori — Slice S11a SQL Verification Script (Pasteable in Supabase SQL Editor)
-- File: docs/sql/tests/s11a-verify.sql
-- Purpose: Verifies D2, D3 & D7: payments RLS, hidden columns, zero client DML,
--          whitelist_gateway_payload, service-role locks, create_payment_session
--          (payer, pending, sequence order, contract states, DATE_UNAVAILABLE,
--          30m stale cancel, PAYMENT_ALREADY_IN_PROGRESS, ref format/uniqueness),
--          create_subscription_payment_session (role/free/10x/live session),
--          record_payment_session (ownership, single use), complete_payment
--          (Track 1 + contact unlock, Track 2 + confirm_booking + date lock,
--          milestone 2 no status change, idempotency, replay refusal, mismatches,
--          late-conflict refund obligation + double-booking race, subscription
--          activation + renewal + no double extend), fail_payment, and
--          exception-isolated notification/system-message triggers.
-- Cleanup: Uses marker 's11v-' / '@s11a-verify.plankori.local' and cleans up
--          both BEFORE start AND AFTER execution (even on failure).
-- ============================================================================

CREATE TEMP TABLE IF NOT EXISTS pg_temp.s11a_verify_results (
  check_no   int PRIMARY KEY,
  status     text NOT NULL,
  check_name text NOT NULL,
  details    text
);
TRUNCATE TABLE pg_temp.s11a_verify_results;

DO $$
DECLARE
  v_host_uid        uuid := gen_random_uuid();
  v_stranger_uid    uuid := gen_random_uuid();
  v_comp_a_uid      uuid := gen_random_uuid();
  v_comp_b_uid      uuid := gen_random_uuid();
  v_vend_uid        uuid := gen_random_uuid();
  v_admin_uid       uuid := gen_random_uuid();

  v_comp_a_id       uuid;
  v_comp_b_id       uuid;
  v_vend_id         uuid;
  v_evt_cat_id      uuid;
  v_vnd_cat_id      uuid;

  v_today_dhaka     date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_evt_date        date := ((now() AT TIME ZONE 'Asia/Dhaka')::date + 20);
  v_evt_date_2      date := ((now() AT TIME ZONE 'Asia/Dhaka')::date + 25);
  v_deadline_iso    timestamptz := now() + interval '5 days';
  v_bid_valid       timestamptz := now() + interval '10 days';
  v_rfq_deadline    timestamptz := now() + interval '2 days';

  v_evt1_id         uuid;
  v_evt2_id         uuid;
  v_evt_can_id      uuid;
  v_bid1_id         uuid;
  v_bid2_id         uuid;
  v_bid_can_id      uuid;

  v_rfq1_id         uuid;
  v_rfq2_id         uuid;
  v_rfq_can_id      uuid;
  v_rfq_blk_id      uuid;
  v_q1_id           uuid;
  v_q2_id           uuid;
  v_q_can_id        uuid;
  v_q_blk_id        uuid;
  v_bkg1_id         uuid;
  v_bkg2_id         uuid;
  v_bkg_can_id      uuid;
  v_bkg_blk_id      uuid;

  v_t1_ms1_id       uuid;
  v_t1_ms2_id       uuid;
  v_t1_ms_can_id    uuid;
  v_t1_ms_fail_id   uuid;
  v_t2_ms1_id       uuid;
  v_t2_ms2_id       uuid;
  v_t2_bkg2_ms1_id  uuid;
  v_t2_can_ms1_id   uuid;
  v_t2_blk_ms1_id   uuid;

  v_res             jsonb;
  v_pay1_id         uuid;
  v_pay1_ref        text;
  v_pay2_id         uuid;
  v_pay2_ref        text;
  v_pay_tmp_id      uuid;
  v_pay_tmp_ref     text;
  v_pay_sub_id      uuid;
  v_pay_sub_ref     text;
  v_pay_sub2_id     uuid;
  v_pay_sub2_ref    text;
  v_convo_t1_id     uuid;
  v_convo_t2_id     uuid;

  v_sub_end_1       timestamptz;
  v_sub_end_2       timestamptz;
  v_sub_end_3       timestamptz;
  v_cnt             int;
  v_wl              jsonb;
  v_tmp_bool        boolean;
  v_step            text := 'setup';

  -- Check 1 flags
  v_c1_rls          boolean := false;
  v_c1_no_dml       boolean := false;
  v_c1_hidden_cols  boolean := false;
  v_c1_row_vis      boolean := false;
  v_c1_whitelist    boolean := false;

  -- Check 2 flags
  v_c2_svc_lock     boolean := false;
  v_c2_non_payer    boolean := false;
  v_c2_seq_blk      boolean := false;
  v_c2_state_blk    boolean := false;
  v_c2_date_blk     boolean := false;
  v_c2_amt_ref      boolean := false;
  v_c2_live_dup     boolean := false;
  v_c2_stale_ok     boolean := false;

  -- Check 3 flags
  v_c3_role_blk     boolean := false;
  v_c3_free_blk     boolean := false;
  v_c3_annual_10x   boolean := false;
  v_c3_live_sub     boolean := false;
  v_c3_rec_own      boolean := false;
  v_c3_rec_once     boolean := false;

  -- Check 4 flags
  v_c4_t1_adv       boolean := false;
  v_c4_contacts     boolean := false;
  v_c4_t2_adv       boolean := false;
  v_c4_ms2_keep     boolean := false;

  -- Check 5 flags
  v_c5_idemp        boolean := false;
  v_c5_replay_blk   boolean := false;
  v_c5_amt_mis      boolean := false;
  v_c5_cur_mis      boolean := false;
  v_c5_gw_mis       boolean := false;
  v_c5_fail_ok      boolean := false;
  v_c5_fail_prot    boolean := false;

  -- Check 6 flags
  v_c6_cancelled    boolean := false;
  v_c6_already_ref  boolean := false;
  v_c6_race_one     boolean := false;

  -- Check 7 flags
  v_c7_sub_act      boolean := false;
  v_c7_sub_renew    boolean := false;
  v_c7_sub_idemp    boolean := false;

  -- Check 8 flags
  v_c8_notif_t1     boolean := false;
  v_c8_notif_t2     boolean := false;
  v_c8_notif_ref    boolean := false;
  v_c8_fail_iso     boolean := false;
BEGIN
  -- --------------------------------------------------------------------------
  -- PRE-CLEANUP (Leftovers from any previous failed run)
  -- --------------------------------------------------------------------------
  ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS chk_s11v_force_notif_fail;

  DELETE FROM public.notifications
  WHERE recipient_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local');

  DELETE FROM public.conversations
  WHERE title LIKE 's11v-%'
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's11v-%' OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local'))
     OR rfq_id IN (
       SELECT id FROM public.rfqs
       WHERE title LIKE 's11v-%'
          OR company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s11a-verify.plankori.local')
          OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s11a-verify.plankori.local')
     )
     OR booking_id IN (
       SELECT id FROM public.bookings
       WHERE company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s11a-verify.plankori.local')
          OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s11a-verify.plankori.local')
     );

  DELETE FROM public.event_tasks
  WHERE event_id IN (SELECT id FROM public.events WHERE title LIKE 's11v-%' OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local'));

  UPDATE public.escrow_milestones
  SET funded_payment_id = NULL
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local')
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's11v-%');

  DELETE FROM public.payments
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local');

  DELETE FROM public.escrow_milestones
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local')
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's11v-%');

  DELETE FROM public.vendor_availability
  WHERE vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s11a-verify.plankori.local');

  DELETE FROM public.bookings
  WHERE company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s11a-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s11a-verify.plankori.local');

  DELETE FROM public.rfqs
  WHERE title LIKE 's11v-%'
     OR company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s11a-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s11a-verify.plankori.local');

  DELETE FROM public.audit_logs
  WHERE actor_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local');

  DELETE FROM public.events
  WHERE title LIKE 's11v-%'
     OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local');

  DELETE FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local';

  -- --------------------------------------------------------------------------
  -- MAIN VERIFICATION BLOCK
  -- --------------------------------------------------------------------------
  BEGIN
    SELECT id INTO v_evt_cat_id FROM public.event_categories WHERE is_active = true ORDER BY display_order LIMIT 1;
    SELECT id INTO v_vnd_cat_id FROM public.vendor_categories WHERE is_active = true ORDER BY display_order LIMIT 1;

    -- Provision test users
    INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    VALUES
      (v_host_uid,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's11v-host@s11a-verify.plankori.local',     '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"host","full_name":"s11v Host"}', now(), now()),
      (v_stranger_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's11v-stranger@s11a-verify.plankori.local', '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"host","full_name":"s11v Stranger"}', now(), now()),
      (v_comp_a_uid,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's11v-comp-a@s11a-verify.plankori.local',   '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"company","full_name":"s11v Comp A","business_name":"s11v Alpha Events"}', now(), now()),
      (v_comp_b_uid,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's11v-comp-b@s11a-verify.plankori.local',   '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"company","full_name":"s11v Comp B","business_name":"s11v Beta Events"}', now(), now()),
      (v_vend_uid,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's11v-vend@s11a-verify.plankori.local',     '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"s11v Vend","business_name":"s11v Royal Catering"}', now(), now()),
      (v_admin_uid,    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's11v-admin@s11a-verify.plankori.local',    '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"host","full_name":"s11v Admin"}', now(), now());

    UPDATE public.profiles SET phone = '+8801700001101' WHERE id IN (v_host_uid, v_stranger_uid);
    UPDATE public.profiles SET role = 'admin' WHERE id = v_admin_uid;

    SELECT id INTO v_comp_a_id FROM public.companies WHERE owner_id = v_comp_a_uid;
    SELECT id INTO v_comp_b_id FROM public.companies WHERE owner_id = v_comp_b_uid;
    SELECT id INTO v_vend_id FROM public.vendors WHERE owner_id = v_vend_uid;

    UPDATE public.companies SET verification_status = 'verified', verified_at = now(), division = 'Dhaka', district = 'Dhaka' WHERE id IN (v_comp_a_id, v_comp_b_id);
    UPDATE public.vendors SET verification_status = 'verified', verified_at = now(), division = 'Dhaka', district = 'Dhaka', primary_category_id = v_vnd_cat_id WHERE id = v_vend_id;

    -- Activate paid plans for comp_a, comp_b, vend (required for S10 bidding/RFQ/quotation)
    PERFORM public.activate_subscription(v_comp_a_uid, 'company_pro', 'monthly', now());
    PERFORM public.activate_subscription(v_comp_b_uid, 'company_pro', 'monthly', now());
    PERFORM public.activate_subscription(v_vend_uid,   'vendor_pro',  'monthly', now());

    -- Create and award Event 1 (host -> comp_a)
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline)
    VALUES (v_host_uid, v_evt_cat_id, 's11v-Event-1', 'S11a verification awarded event one with enough description length.', v_evt_date, 'Dhaka', 'Dhaka', 200, 100000, 200000, v_deadline_iso)
    RETURNING id INTO v_evt1_id;
    PERFORM public.publish_event(v_evt1_id);

    INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline)
    VALUES (v_host_uid, v_evt_cat_id, 's11v-Event-2', 'S11a verification awarded event two for comp B race testing.', v_evt_date, 'Dhaka', 'Dhaka', 150, 100000, 200000, v_deadline_iso)
    RETURNING id INTO v_evt2_id;
    PERFORM public.publish_event(v_evt2_id);

    INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline)
    VALUES (v_host_uid, v_evt_cat_id, 's11v-Event-Cancel', 'S11a verification event for cancellation and failure isolation.', v_evt_date_2, 'Dhaka', 'Dhaka', 100, 50000, 100000, v_deadline_iso)
    RETURNING id INTO v_evt_can_id;
    PERFORM public.publish_event(v_evt_can_id);
    RESET ROLE;

    -- Comp A bids on Event 1 and Event Cancel; Comp B bids on Event 2
    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_bid1_id := public.submit_bid(
      v_evt1_id, 100000,
      's11v Bid 1 cover letter exceeding fifty characters for verification.',
      '[{"title":"Full Package","description":"Production","quantity":1,"unit_price":100000}]'::jsonb,
      '[]'::jsonb, v_bid_valid
    );
    v_bid_can_id := public.submit_bid(
      v_evt_can_id, 80000,
      's11v Bid Cancel cover letter exceeding fifty characters for verification.',
      '[{"title":"Pkg","description":"Production","quantity":1,"unit_price":80000}]'::jsonb,
      '[]'::jsonb, v_bid_valid
    );
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_bid2_id := public.submit_bid(
      v_evt2_id, 120000,
      's11v Bid 2 cover letter exceeding fifty characters for verification.',
      '[{"title":"Full Package","description":"Production","quantity":1,"unit_price":120000}]'::jsonb,
      '[]'::jsonb, v_bid_valid
    );
    RESET ROLE;

    -- Host awards all 3 events
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.award_event_to_bid(v_evt1_id, v_bid1_id);
    PERFORM public.award_event_to_bid(v_evt2_id, v_bid2_id);
    PERFORM public.award_event_to_bid(v_evt_can_id, v_bid_can_id);
    RESET ROLE;

    SELECT id INTO v_t1_ms1_id FROM public.escrow_milestones WHERE bid_id = v_bid1_id AND sequence_order = 1;
    SELECT id INTO v_t1_ms2_id FROM public.escrow_milestones WHERE bid_id = v_bid1_id AND sequence_order = 2;
    SELECT id INTO v_t1_ms_can_id FROM public.escrow_milestones WHERE bid_id = v_bid_can_id AND sequence_order = 1;
    SELECT id INTO v_t1_ms_fail_id FROM public.escrow_milestones WHERE bid_id = v_bid2_id AND sequence_order = 1;
    SELECT id INTO v_convo_t1_id FROM public.conversations WHERE type = 'host_company' AND event_id = v_evt1_id AND company_id = v_comp_a_id;

    -- Track 2 setup: 4 RFQs/Quotations/Bookings on v_vend_id
    -- rfq1 (comp_a, evt1, v_evt_date) -> bkg1 (golden path)
    -- rfq2 (comp_b, evt2, v_evt_date) -> bkg2 (double-booking race loser)
    -- rfq_can (comp_a, evt1? diff cat? No, on evt_can with v_evt_date_2) -> bkg_can (cancelled before complete_payment)
    -- rfq_blk (comp_b, evt2? Wait: same vendor+cat on evt2 would hit idx_rfqs_unique_active, so use evt_can for comp_a? Wait: comp_a only won evt1 & evt_can. Use evt1 for rfq1, evt2 for rfq2, evt_can for rfq_can, and we'll test blocked pre-check on bkg_blk via a 2nd category or after cancelling!)
    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_rfq1_id := public.send_rfq(v_evt1_id, v_vend_id, NULL, v_vnd_cat_id, 's11v-RFQ-1', 'Catering setup for s11v Event 1.', v_evt_date, 200, 60000, 'Dhaka Venue 1', v_rfq_deadline);
    v_rfq_can_id := public.send_rfq(v_evt_can_id, v_vend_id, NULL, v_vnd_cat_id, 's11v-RFQ-Cancel', 'Catering setup for s11v Event Cancel.', v_evt_date_2, 100, 40000, 'Dhaka Venue C', v_rfq_deadline);
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_rfq2_id := public.send_rfq(v_evt2_id, v_vend_id, NULL, v_vnd_cat_id, 's11v-RFQ-2', 'Catering setup for s11v Event 2.', v_evt_date, 150, 50000, 'Dhaka Venue 2', v_rfq_deadline);
    RESET ROLE;

    -- Vendor quotes all 3 RFQs
    PERFORM set_config('request.jwt.claim.sub', v_vend_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_q1_id := public.submit_quotation(v_rfq1_id, 50000, '[{"title":"Catering 1","quantity":1,"unit_price":50000}]'::jsonb, 'Food', NULL, NULL, now() + interval '7 days');
    v_q2_id := public.submit_quotation(v_rfq2_id, 45000, '[{"title":"Catering 2","quantity":1,"unit_price":45000}]'::jsonb, 'Food', NULL, NULL, now() + interval '7 days');
    v_q_can_id := public.submit_quotation(v_rfq_can_id, 40000, '[{"title":"Catering C","quantity":1,"unit_price":40000}]'::jsonb, 'Food', NULL, NULL, now() + interval '7 days');
    RESET ROLE;

    -- Companies accept quotations -> 3 pending_advance bookings
    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res := public.accept_quotation(v_q1_id);
    v_bkg1_id := (v_res ->> 'booking_id')::uuid;
    v_res := public.accept_quotation(v_q_can_id);
    v_bkg_can_id := (v_res ->> 'booking_id')::uuid;
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res := public.accept_quotation(v_q2_id);
    v_bkg2_id := (v_res ->> 'booking_id')::uuid;
    RESET ROLE;

    SELECT id INTO v_t2_ms1_id FROM public.escrow_milestones WHERE booking_id = v_bkg1_id AND sequence_order = 1;
    SELECT id INTO v_t2_ms2_id FROM public.escrow_milestones WHERE booking_id = v_bkg1_id AND sequence_order = 2;
    SELECT id INTO v_t2_bkg2_ms1_id FROM public.escrow_milestones WHERE booking_id = v_bkg2_id AND sequence_order = 1;
    SELECT id INTO v_t2_can_ms1_id FROM public.escrow_milestones WHERE booking_id = v_bkg_can_id AND sequence_order = 1;
    SELECT id INTO v_convo_t2_id FROM public.conversations WHERE type = 'company_vendor' AND rfq_id = v_rfq1_id;

    -- ------------------------------------------------------------------------
    -- CHECK 1: D2 RLS, hidden columns, zero client DML, visibility, whitelist
    -- ------------------------------------------------------------------------
    v_step := 'check 1';
    SELECT relrowsecurity INTO v_c1_rls
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'payments';

    SELECT (
      NOT has_table_privilege('authenticated', 'public.payments', 'INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('anon', 'public.payments', 'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated', 'public.escrow_milestones', 'INSERT,UPDATE,DELETE')
    ) INTO v_c1_no_dml;

    SELECT (
      NOT has_column_privilege('authenticated', 'public.payments', 'gateway_raw_payload', 'SELECT')
      AND NOT has_column_privilege('authenticated', 'public.payments', 'gateway_session_key', 'SELECT')
      AND NOT has_column_privilege('authenticated', 'public.payments', 'gateway_val_id', 'SELECT')
      AND NOT has_column_privilege('authenticated', 'public.payments', 'failure_reason', 'SELECT')
      AND has_column_privilege('authenticated', 'public.payments', 'payment_reference', 'SELECT')
      AND has_column_privilege('authenticated', 'public.payments', 'metadata', 'SELECT')
    ) INTO v_c1_hidden_cols;

    -- Create one payment session for Check 1 & Check 2
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res := public.create_payment_session(v_t1_ms1_id, 'sslcommerz');
    v_pay1_id := (v_res ->> 'payment_id')::uuid;
    v_pay1_ref := v_res ->> 'payment_reference';

    -- Client DML attempt on payments must fail
    BEGIN
      INSERT INTO public.payments (payment_reference, payer_id, purpose, gateway, amount)
      VALUES ('PKP-20261208-FAKE0001', v_host_uid, 'subscription', 'sslcommerz', 100);
      v_c1_no_dml := false;
    EXCEPTION WHEN insufficient_privilege OR OTHERS THEN NULL;
    END;
    BEGIN
      UPDATE public.payments SET status = 'succeeded' WHERE id = v_pay1_id;
      v_c1_no_dml := false;
    EXCEPTION WHEN insufficient_privilege OR OTHERS THEN NULL;
    END;
    BEGIN
      DELETE FROM public.payments WHERE id = v_pay1_id;
      v_c1_no_dml := false;
    EXCEPTION WHEN insufficient_privilege OR OTHERS THEN NULL;
    END;

    -- Payer sees row
    SELECT count(*) INTO v_cnt FROM public.payments WHERE id = v_pay1_id;
    v_c1_row_vis := (v_cnt = 1);
    RESET ROLE;

    -- Payee (comp_a) sees row
    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO v_cnt FROM public.payments WHERE id = v_pay1_id;
    v_c1_row_vis := v_c1_row_vis AND (v_cnt = 1);
    RESET ROLE;

    -- Stranger sees 0 rows
    PERFORM set_config('request.jwt.claim.sub', v_stranger_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_stranger_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO v_cnt FROM public.payments WHERE id = v_pay1_id;
    v_c1_row_vis := v_c1_row_vis AND (v_cnt = 0);
    RESET ROLE;

    -- Whitelist strips card and contact fields
    v_wl := public.whitelist_gateway_payload('sslcommerz', jsonb_build_object(
      'tran_id', 'PKP-1',
      'val_id', 'VAL-1',
      'status', 'VALID',
      'amount', '30000.00',
      'currency', 'BDT',
      'bank_tran_id', 'BANK-1',
      'card_no', '411111XXXXXX1111',
      'card_issuer', 'BRAC Bank',
      'cus_phone', '01711111111',
      'cus_email', 'secret@example.com'
    ));
    v_c1_whitelist := (
      (v_wl ? 'tran_id') AND (v_wl ? 'val_id') AND (v_wl ? 'bank_tran_id')
      AND NOT (v_wl ? 'card_no') AND NOT (v_wl ? 'card_issuer')
      AND NOT (v_wl ? 'cus_phone') AND NOT (v_wl ? 'cus_email')
    );

    v_wl := public.whitelist_gateway_payload('bkash', jsonb_build_object(
      'paymentID', 'PAY1',
      'trxID', 'TRX1',
      'transactionStatus', 'Completed',
      'amount', '30000.00',
      'currency', 'BDT',
      'merchantInvoiceNumber', 'PKP-1',
      'paymentExecuteTime', '2026-12-08',
      'customerMsisdn', '01770618575'
    ));
    v_c1_whitelist := v_c1_whitelist AND (v_wl ? 'trxID') AND NOT (v_wl ? 'customerMsisdn');

    INSERT INTO pg_temp.s11a_verify_results VALUES (
      1,
      CASE WHEN v_c1_rls AND v_c1_no_dml AND v_c1_hidden_cols AND v_c1_row_vis AND v_c1_whitelist THEN 'PASS' ELSE 'FAIL' END,
      'D2 RLS, column-scoped SELECT, zero client DML, payer/payee/stranger isolation & payload whitelist',
      format('rls=%s noDml=%s hidden=%s vis=%s wl=%s', v_c1_rls, v_c1_no_dml, v_c1_hidden_cols, v_c1_row_vis, v_c1_whitelist)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 2: Service-role locks & create_payment_session rules
    -- ------------------------------------------------------------------------
    v_step := 'check 2';
    SELECT (
      NOT has_function_privilege('authenticated', 'public.complete_payment(text, public.payment_gateway, jsonb)', 'EXECUTE')
      AND NOT has_function_privilege('anon', 'public.complete_payment(text, public.payment_gateway, jsonb)', 'EXECUTE')
      AND NOT has_function_privilege('authenticated', 'public.fail_payment(text, public.payment_gateway, public.payment_status, text)', 'EXECUTE')
      AND NOT has_function_privilege('authenticated', 'public.get_payment_for_gateway(text, text)', 'EXECUTE')
      AND NOT has_function_privilege('authenticated', 'public.whitelist_gateway_payload(public.payment_gateway, jsonb)', 'EXECUTE')
    ) INTO v_c2_svc_lock;

    -- Reference format & exact gross amount
    v_c2_amt_ref := (
      v_pay1_ref ~ '^PKP-[0-9]{8}-[A-Z0-9]{8}$'
      AND char_length(v_pay1_ref) <= 30
      AND (v_res ->> 'amount')::numeric = 30000.00
    );

    -- Duplicate live session on same milestone -> PAYMENT_ALREADY_IN_PROGRESS
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.create_payment_session(v_t1_ms1_id, 'bkash');
    EXCEPTION WHEN OTHERS THEN
      v_c2_live_dup := (SQLERRM LIKE 'PAYMENT_ALREADY_IN_PROGRESS%');
    END;

    -- Milestone 2 before Milestone 1 rejected
    BEGIN
      PERFORM public.create_payment_session(v_t1_ms2_id, 'sslcommerz');
    EXCEPTION WHEN OTHERS THEN
      v_c2_seq_blk := (SQLERRM LIKE 'INVALID_STATE_TRANSITION%');
    END;
    RESET ROLE;

    -- Non-payer rejected
    PERFORM set_config('request.jwt.claim.sub', v_stranger_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_stranger_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.create_payment_session(v_t1_ms1_id, 'sslcommerz');
    EXCEPTION WHEN OTHERS THEN
      v_c2_non_payer := (SQLERRM LIKE 'FORBIDDEN%');
    END;
    RESET ROLE;

    -- Stale > 30m session cancelled automatically when new session created
    UPDATE public.payments SET created_at = now() - interval '35 minutes' WHERE id = v_pay1_id;
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res := public.create_payment_session(v_t1_ms1_id, 'sslcommerz');
    RESET ROLE;
    v_c2_stale_ok := (
      (SELECT status FROM public.payments WHERE id = v_pay1_id) = 'cancelled'
      AND (v_res ->> 'payment_reference') <> v_pay1_ref
    );
    v_pay1_id := (v_res ->> 'payment_id')::uuid;
    v_pay1_ref := v_res ->> 'payment_reference';

    -- DATE_UNAVAILABLE pre-check on booking advance (when vendor blocked v_evt_date temporarily)
    PERFORM set_config('request.jwt.claim.sub', v_vend_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.set_vendor_availability(ARRAY[v_evt_date], 'blocked', 's11v temp block');
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.create_payment_session(v_t2_ms1_id, 'bkash');
    EXCEPTION WHEN OTHERS THEN
      v_c2_date_blk := (SQLERRM LIKE 'DATE_UNAVAILABLE%');
    END;
    RESET ROLE;

    -- Restore vendor availability to available
    PERFORM set_config('request.jwt.claim.sub', v_vend_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.set_vendor_availability(ARRAY[v_evt_date], 'available', NULL);
    RESET ROLE;

    -- Unfundable cancelled booking rejected
    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.cancel_booking(v_bkg_can_id, 's11v cancelling booking prior to payment test.');
    BEGIN
      PERFORM public.create_payment_session(v_t2_can_ms1_id, 'sslcommerz');
    EXCEPTION WHEN OTHERS THEN
      v_c2_state_blk := (SQLERRM LIKE 'INVALID_STATE_TRANSITION%');
    END;
    RESET ROLE;

    INSERT INTO pg_temp.s11a_verify_results VALUES (
      2,
      CASE WHEN v_c2_svc_lock AND v_c2_non_payer AND v_c2_seq_blk AND v_c2_state_blk AND v_c2_date_blk AND v_c2_amt_ref AND v_c2_live_dup AND v_c2_stale_ok THEN 'PASS' ELSE 'FAIL' END,
      'D3 service-role locks & create_payment_session guards, sequence, date pre-check & 30m stale cleanup',
      format('svc=%s nonPay=%s seq=%s st=%s dt=%s amt=%s dup=%s stale=%s', v_c2_svc_lock, v_c2_non_payer, v_c2_seq_blk, v_c2_state_blk, v_c2_date_blk, v_c2_amt_ref, v_c2_live_dup, v_c2_stale_ok)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 3: create_subscription_payment_session & record_payment_session
    -- ------------------------------------------------------------------------
    v_step := 'check 3';
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.create_subscription_payment_session('company_pro', 'monthly', 'sslcommerz');
    EXCEPTION WHEN OTHERS THEN
      v_c3_role_blk := (SQLERRM LIKE 'FORBIDDEN%');
    END;

    BEGIN
      PERFORM public.create_subscription_payment_session('host_free', 'monthly', 'sslcommerz');
    EXCEPTION WHEN OTHERS THEN
      v_c3_free_blk := (SQLERRM LIKE 'VALIDATION_ERROR%');
    END;

    -- Annual = 10x monthly (1000 vs 100)
    v_res := public.create_subscription_payment_session('host_monthly', 'annual', 'sslcommerz');
    v_pay_sub_id := (v_res ->> 'payment_id')::uuid;
    v_pay_sub_ref := v_res ->> 'payment_reference';
    v_c3_annual_10x := ((v_res ->> 'amount')::numeric = 1000.00);

    -- Second live subscription session for same user rejected
    BEGIN
      PERFORM public.create_subscription_payment_session('host_monthly', 'monthly', 'bkash');
    EXCEPTION WHEN OTHERS THEN
      v_c3_live_sub := (SQLERRM LIKE 'PAYMENT_ALREADY_IN_PROGRESS%');
    END;
    RESET ROLE;

    -- record_payment_session ownership & single-use
    PERFORM set_config('request.jwt.claim.sub', v_stranger_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_stranger_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.record_payment_session(v_pay1_id, 'SSLC-SESSION-BAD');
    EXCEPTION WHEN OTHERS THEN
      v_c3_rec_own := (SQLERRM LIKE 'FORBIDDEN%');
    END;
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_tmp_bool := public.record_payment_session(v_pay1_id, 'SSLC-SESSION-1');
    BEGIN
      PERFORM public.record_payment_session(v_pay1_id, 'SSLC-SESSION-2');
    EXCEPTION WHEN OTHERS THEN
      v_c3_rec_once := v_tmp_bool AND (SQLERRM LIKE 'INVALID_STATE_TRANSITION%');
    END;
    RESET ROLE;

    INSERT INTO pg_temp.s11a_verify_results VALUES (
      3,
      CASE WHEN v_c3_role_blk AND v_c3_free_blk AND v_c3_annual_10x AND v_c3_live_sub AND v_c3_rec_own AND v_c3_rec_once THEN 'PASS' ELSE 'FAIL' END,
      'D3 create_subscription_payment_session & record_payment_session ownership/single-use',
      format('role=%s free=%s 10x=%s live=%s own=%s once=%s', v_c3_role_blk, v_c3_free_blk, v_c3_annual_10x, v_c3_live_sub, v_c3_rec_own, v_c3_rec_once)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 4: complete_payment Track 1 + contact unlock, Track 2 + date lock, Milestone 2
    -- ------------------------------------------------------------------------
    v_step := 'check 4';
    -- Before Track 1 advance: contacts locked
    v_c4_contacts := NOT public.conversation_contacts_unlocked(v_convo_t1_id);

    v_res := public.complete_payment(v_pay1_ref, 'sslcommerz', jsonb_build_object(
      'gateway_trx_id', 's11v-trx-t1-ms1',
      'gateway_val_id', 's11v-val-t1-ms1',
      'amount', '30000.00',
      'currency', 'BDT',
      'raw_payload', jsonb_build_object('tran_id', v_pay1_ref, 'val_id', 's11v-val-t1-ms1', 'status', 'VALID', 'amount', '30000.00', 'currency', 'BDT', 'card_no', '4111XXXX')
    ));
    v_c4_t1_adv := (
      (v_res ->> 'outcome') = 'SUCCEEDED'
      AND (SELECT status FROM public.escrow_milestones WHERE id = v_t1_ms1_id) = 'funded'
      AND (SELECT funded_payment_id FROM public.escrow_milestones WHERE id = v_t1_ms1_id) = v_pay1_id
      AND (SELECT status FROM public.events WHERE id = v_evt1_id) = 'in_progress'
    );
    v_c4_contacts := v_c4_contacts AND public.conversation_contacts_unlocked(v_convo_t1_id);

    -- Track 2 advance via bKash on bkg1
    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res := public.create_payment_session(v_t2_ms1_id, 'bkash');
    v_pay2_id := (v_res ->> 'payment_id')::uuid;
    v_pay2_ref := v_res ->> 'payment_reference';
    PERFORM public.record_payment_session(v_pay2_id, 's11v-bkash-pid-1');
    RESET ROLE;

    v_res := public.complete_payment(v_pay2_ref, 'bkash', jsonb_build_object(
      'gateway_trx_id', 's11v-bkash-trx-1',
      'amount', '15000.00',
      'currency', 'BDT',
      'raw_payload', jsonb_build_object('paymentID', 's11v-bkash-pid-1', 'trxID', 's11v-bkash-trx-1', 'transactionStatus', 'Completed', 'amount', '15000.00', 'currency', 'BDT', 'merchantInvoiceNumber', v_pay2_ref)
    ));
    v_c4_t2_adv := (
      (v_res ->> 'outcome') = 'SUCCEEDED'
      AND (SELECT status FROM public.escrow_milestones WHERE id = v_t2_ms1_id) = 'funded'
      AND (SELECT status FROM public.bookings WHERE id = v_bkg1_id) = 'confirmed'
      AND (SELECT status FROM public.vendor_availability WHERE vendor_id = v_vend_id AND available_date = v_evt_date) = 'booked'
      AND public.conversation_contacts_unlocked(v_convo_t2_id)
    );

    -- Milestone 2 funding keeps event 'in_progress' and booking 'confirmed'
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res := public.create_payment_session(v_t1_ms2_id, 'sslcommerz');
    v_pay_tmp_ref := v_res ->> 'payment_reference';
    RESET ROLE;

    v_res := public.complete_payment(v_pay_tmp_ref, 'sslcommerz', jsonb_build_object(
      'gateway_trx_id', 's11v-trx-t1-ms2',
      'gateway_val_id', 's11v-val-t1-ms2',
      'amount', '40000.00',
      'currency', 'BDT'
    ));
    v_c4_ms2_keep := (
      (v_res ->> 'outcome') = 'SUCCEEDED'
      AND (SELECT status FROM public.escrow_milestones WHERE id = v_t1_ms2_id) = 'funded'
      AND (SELECT status FROM public.events WHERE id = v_evt1_id) = 'in_progress'
    );

    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res := public.create_payment_session(v_t2_ms2_id, 'bkash');
    v_pay_tmp_ref := v_res ->> 'payment_reference';
    RESET ROLE;

    v_res := public.complete_payment(v_pay_tmp_ref, 'bkash', jsonb_build_object(
      'gateway_trx_id', 's11v-bkash-trx-ms2',
      'amount', '20000.00',
      'currency', 'BDT'
    ));
    v_c4_ms2_keep := v_c4_ms2_keep AND (
      (v_res ->> 'outcome') = 'SUCCEEDED'
      AND (SELECT status FROM public.escrow_milestones WHERE id = v_t2_ms2_id) = 'funded'
      AND (SELECT status FROM public.bookings WHERE id = v_bkg1_id) = 'confirmed'
    );

    INSERT INTO pg_temp.s11a_verify_results VALUES (
      4,
      CASE WHEN v_c4_t1_adv AND v_c4_contacts AND v_c4_t2_adv AND v_c4_ms2_keep THEN 'PASS' ELSE 'FAIL' END,
      'D3 complete_payment Track 1 (in_progress + contacts_unlocked), Track 2 (confirmed + date lock) & Milestone 2',
      format('t1=%s contacts=%s t2=%s ms2=%s', v_c4_t1_adv, v_c4_contacts, v_c4_t2_adv, v_c4_ms2_keep)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 5: Idempotency, replay refusal, mismatches & fail_payment
    -- ------------------------------------------------------------------------
    v_step := 'check 5';
    -- Identical repeat completion -> ALREADY_PROCESSED
    v_res := public.complete_payment(v_pay1_ref, 'sslcommerz', jsonb_build_object(
      'gateway_trx_id', 's11v-trx-t1-ms1',
      'gateway_val_id', 's11v-val-t1-ms1',
      'amount', '30000.00',
      'currency', 'BDT'
    ));
    v_c5_idemp := ((v_res ->> 'outcome') = 'ALREADY_PROCESSED' AND (v_res ->> 'applied')::boolean = false);

    -- Create session on evt_can ms1 for replay & mismatch tests
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res := public.create_payment_session(v_t1_ms_can_id, 'sslcommerz');
    v_pay_tmp_id := (v_res ->> 'payment_id')::uuid;
    v_pay_tmp_ref := v_res ->> 'payment_reference';
    RESET ROLE;

    -- Replay existing trx_id -> refused
    v_res := public.complete_payment(v_pay_tmp_ref, 'sslcommerz', jsonb_build_object(
      'gateway_trx_id', 's11v-trx-t1-ms1',
      'gateway_val_id', 's11v-val-replay',
      'amount', '24000.00',
      'currency', 'BDT'
    ));
    v_c5_replay_blk := ((v_res ->> 'outcome') = 'DUPLICATE_TRX_REFUSED' AND (SELECT status FROM public.escrow_milestones WHERE id = v_t1_ms_can_id) = 'pending');

    -- Amount mismatch -> failed, milestone stays pending
    v_res := public.complete_payment(v_pay_tmp_ref, 'sslcommerz', jsonb_build_object(
      'gateway_trx_id', 's11v-trx-bad-amt',
      'gateway_val_id', 's11v-val-bad-amt',
      'amount', '23999.00',
      'currency', 'BDT'
    ));
    v_c5_amt_mis := (
      (v_res ->> 'outcome') = 'MISMATCH'
      AND (SELECT status FROM public.payments WHERE id = v_pay_tmp_id) = 'failed'
      AND (SELECT status FROM public.escrow_milestones WHERE id = v_t1_ms_can_id) = 'pending'
    );

    -- Currency mismatch -> failed
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res := public.create_payment_session(v_t1_ms_can_id, 'sslcommerz');
    v_pay_tmp_id := (v_res ->> 'payment_id')::uuid;
    v_pay_tmp_ref := v_res ->> 'payment_reference';
    RESET ROLE;

    v_res := public.complete_payment(v_pay_tmp_ref, 'sslcommerz', jsonb_build_object(
      'gateway_trx_id', 's11v-trx-bad-cur',
      'amount', '24000.00',
      'currency', 'USD'
    ));
    v_c5_cur_mis := ((v_res ->> 'outcome') = 'MISMATCH' AND (SELECT status FROM public.payments WHERE id = v_pay_tmp_id) = 'failed');

    -- Wrong gateway -> failed
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res := public.create_payment_session(v_t1_ms_can_id, 'sslcommerz');
    v_pay_tmp_id := (v_res ->> 'payment_id')::uuid;
    v_pay_tmp_ref := v_res ->> 'payment_reference';
    RESET ROLE;

    v_res := public.complete_payment(v_pay_tmp_ref, 'bkash', jsonb_build_object(
      'gateway_trx_id', 's11v-trx-bad-gw',
      'amount', '24000.00',
      'currency', 'BDT'
    ));
    v_c5_gw_mis := ((v_res ->> 'outcome') = 'MISMATCH' AND (SELECT status FROM public.payments WHERE id = v_pay_tmp_id) = 'failed');

    -- fail_payment marks initiated/processing -> failed/cancelled, never touches succeeded
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res := public.create_payment_session(v_t1_ms_can_id, 'sslcommerz');
    v_pay_tmp_id := (v_res ->> 'payment_id')::uuid;
    v_pay_tmp_ref := v_res ->> 'payment_reference';
    RESET ROLE;

    v_res := public.fail_payment(v_pay_tmp_ref, 'sslcommerz', 'cancelled', 'user_cancelled');
    v_c5_fail_ok := ((v_res ->> 'outcome') = 'UPDATED' AND (SELECT status FROM public.payments WHERE id = v_pay_tmp_id) = 'cancelled');

    v_res := public.fail_payment(v_pay1_ref, 'sslcommerz', 'failed', 'should_not_overwrite');
    v_c5_fail_prot := ((v_res ->> 'outcome') = 'ALREADY_SUCCEEDED' AND (SELECT status FROM public.payments WHERE id = v_pay1_id) = 'succeeded');

    INSERT INTO pg_temp.s11a_verify_results VALUES (
      5,
      CASE WHEN v_c5_idemp AND v_c5_replay_blk AND v_c5_amt_mis AND v_c5_cur_mis AND v_c5_gw_mis AND v_c5_fail_ok AND v_c5_fail_prot THEN 'PASS' ELSE 'FAIL' END,
      'D3 Idempotency, replay refusal, amount/currency/gateway mismatch & fail_payment protection',
      format('idemp=%s rep=%s amt=%s cur=%s gw=%s fail=%s prot=%s', v_c5_idemp, v_c5_replay_blk, v_c5_amt_mis, v_c5_cur_mis, v_c5_gw_mis, v_c5_fail_ok, v_c5_fail_prot)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 6: Late-conflict rule & double-booking race
    -- ------------------------------------------------------------------------
    -- Case A: Cancelled event before complete_payment -> payment succeeded, milestone refunded, 1 refund obligation
    v_step := 'check 6 case A';
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res := public.create_payment_session(v_t1_ms_can_id, 'sslcommerz');
    v_pay_tmp_id := (v_res ->> 'payment_id')::uuid;
    v_pay_tmp_ref := v_res ->> 'payment_reference';
    RESET ROLE;

    UPDATE public.events SET status = 'cancelled', cancellation_reason = 's11v host cancelled' WHERE id = v_evt_can_id;
    v_res := public.complete_payment(v_pay_tmp_ref, 'sslcommerz', jsonb_build_object(
      'gateway_trx_id', 's11v-trx-late-evt',
      'gateway_val_id', 's11v-val-late-evt',
      'amount', '24000.00',
      'currency', 'BDT'
    ));
    v_c6_cancelled := (
      (v_res ->> 'outcome') = 'LATE_CONFLICT_REFUND_RECORDED'
      AND (SELECT status FROM public.payments WHERE id = v_pay_tmp_id) = 'succeeded'
      AND (SELECT status FROM public.escrow_milestones WHERE id = v_t1_ms_can_id) = 'refunded'
      AND (SELECT count(*) FROM public.payments WHERE purpose = 'refund' AND milestone_id = v_t1_ms_can_id AND amount = 24000.00 AND metadata ->> 'original_payment_reference' = v_pay_tmp_ref) = 1
    );

    -- Case B: Already refunded milestone -> second payment creates refund obligation too
    v_step := 'check 6 case B';
    INSERT INTO public.payments (payment_reference, payer_id, payee_id, purpose, gateway, milestone_id, amount, status)
    VALUES ('PKP-20261208-S11VREF2', v_host_uid, v_comp_a_uid, 'host_escrow', 'bkash', v_t1_ms_can_id, 24000.00, 'initiated');
    v_res := public.complete_payment('PKP-20261208-S11VREF2', 'bkash', jsonb_build_object(
      'gateway_trx_id', 's11v-trx-late-ref2',
      'amount', '24000.00',
      'currency', 'BDT'
    ));
    v_c6_already_ref := (
      (v_res ->> 'outcome') = 'LATE_CONFLICT_REFUND_RECORDED'
      AND (SELECT count(*) FROM public.payments WHERE purpose = 'refund' AND milestone_id = v_t1_ms_can_id) = 2
    );

    -- Case C: Double-booking race (bkg2 created on same vendor + v_evt_date BEFORE bkg1 was confirmed!)
    -- Simulate bkg2 having initiated a payment before bkg1 won the date:
    v_step := 'check 6 case C';
    INSERT INTO public.payments (payment_reference, payer_id, payee_id, purpose, gateway, milestone_id, amount, status)
    VALUES ('PKP-20261208-S11VRACE', v_comp_b_uid, v_vend_uid, 'vendor_escrow', 'sslcommerz', v_t2_bkg2_ms1_id, 13500.00, 'processing');

    v_res := public.complete_payment('PKP-20261208-S11VRACE', 'sslcommerz', jsonb_build_object(
      'gateway_trx_id', 's11v-trx-race-loser',
      'gateway_val_id', 's11v-val-race-loser',
      'amount', '13500.00',
      'currency', 'BDT'
    ));
    v_c6_race_one := (
      (v_res ->> 'outcome') = 'LATE_CONFLICT_REFUND_RECORDED'
      AND (SELECT status FROM public.bookings WHERE id = v_bkg1_id) = 'confirmed'
      AND (SELECT status FROM public.bookings WHERE id = v_bkg2_id) = 'cancelled'
      AND (SELECT cancellation_reason FROM public.bookings WHERE id = v_bkg2_id) = 'Automatic: date no longer available'
      AND (SELECT status FROM public.escrow_milestones WHERE id = v_t2_bkg2_ms1_id) = 'refunded'
      AND (SELECT count(*) FROM public.payments WHERE purpose = 'refund' AND milestone_id = v_t2_bkg2_ms1_id AND amount = 13500.00) = 1
    );

    INSERT INTO pg_temp.s11a_verify_results VALUES (
      6,
      CASE WHEN v_c6_cancelled AND v_c6_already_ref AND v_c6_race_one THEN 'PASS' ELSE 'FAIL' END,
      'D3 Late-conflict refund obligation (cancelled contract, already refunded, double-booking race)',
      format('can=%s alrRef=%s race=%s', v_c6_cancelled, v_c6_already_ref, v_c6_race_one)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 7: Subscription activation, renewal extension & idempotency
    -- ------------------------------------------------------------------------
    v_step := 'check 7';
    v_res := public.complete_payment(v_pay_sub_ref, 'sslcommerz', jsonb_build_object(
      'gateway_trx_id', 's11v-trx-sub-1',
      'gateway_val_id', 's11v-val-sub-1',
      'amount', '1000.00',
      'currency', 'BDT'
    ));
    SELECT current_period_end INTO v_sub_end_1
    FROM public.subscriptions
    WHERE subscriber_id = v_host_uid AND status = 'active';

    v_c7_sub_act := (
      (v_res ->> 'outcome') = 'SUCCEEDED'
      AND (SELECT plan_code FROM public.effective_plan(v_host_uid) LIMIT 1) = 'host_monthly'
      AND v_sub_end_1 > now() + interval '360 days'
    );

    -- Repeat identical completion -> no double extend
    v_res := public.complete_payment(v_pay_sub_ref, 'sslcommerz', jsonb_build_object(
      'gateway_trx_id', 's11v-trx-sub-1',
      'gateway_val_id', 's11v-val-sub-1',
      'amount', '1000.00',
      'currency', 'BDT'
    ));
    SELECT current_period_end INTO v_sub_end_2
    FROM public.subscriptions
    WHERE subscriber_id = v_host_uid AND status = 'active';
    v_c7_sub_idemp := ((v_res ->> 'outcome') = 'ALREADY_PROCESSED' AND v_sub_end_2 = v_sub_end_1);

    -- Second subscription purchase (monthly renewal) extends from v_sub_end_1 by 30 days
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res := public.create_subscription_payment_session('host_monthly', 'monthly', 'bkash');
    v_pay_sub2_id := (v_res ->> 'payment_id')::uuid;
    v_pay_sub2_ref := v_res ->> 'payment_reference';
    RESET ROLE;

    v_res := public.complete_payment(v_pay_sub2_ref, 'bkash', jsonb_build_object(
      'gateway_trx_id', 's11v-trx-sub-2',
      'amount', '100.00',
      'currency', 'BDT'
    ));
    SELECT current_period_end INTO v_sub_end_3
    FROM public.subscriptions
    WHERE subscriber_id = v_host_uid AND status = 'active';
    v_c7_sub_renew := ((v_res ->> 'outcome') = 'SUCCEEDED' AND v_sub_end_3 = v_sub_end_1 + interval '30 days');

    INSERT INTO pg_temp.s11a_verify_results VALUES (
      7,
      CASE WHEN v_c7_sub_act AND v_c7_sub_renew AND v_c7_sub_idemp THEN 'PASS' ELSE 'FAIL' END,
      'D3 Subscription complete_payment activation, renewal extension & idempotency',
      format('act=%s renew=%s idemp=%s', v_c7_sub_act, v_c7_sub_renew, v_c7_sub_idemp)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 8: D7 Triggers & notification failure isolation
    -- ------------------------------------------------------------------------
    v_step := 'check 8';
    v_c8_notif_t1 := (
      (SELECT count(*) FROM public.notifications WHERE recipient_id = v_comp_a_uid AND type = 'milestone_funded' AND entity_id = v_t1_ms1_id) = 1
      AND (SELECT count(*) FROM public.messages WHERE conversation_id = v_convo_t1_id AND is_system_message = true AND system_key = 'milestone_funded') = 2
      AND (SELECT count(*) FROM public.messages WHERE conversation_id = v_convo_t1_id AND is_system_message = true AND system_key = 'contacts_unlocked') = 1
    );

    v_c8_notif_t2 := (
      (SELECT count(*) FROM public.notifications WHERE recipient_id = v_vend_uid AND type = 'milestone_funded' AND entity_id = v_t2_ms1_id) = 1
      AND (SELECT count(*) FROM public.notifications WHERE recipient_id = v_vend_uid AND type = 'booking_confirmed' AND entity_id = v_bkg1_id AND email_required = true) = 1
      AND (SELECT count(*) FROM public.messages WHERE conversation_id = v_convo_t2_id AND is_system_message = true AND system_key = 'contacts_unlocked') = 1
    );

    v_c8_notif_ref := (
      (SELECT count(*) FROM public.notifications WHERE recipient_id = v_comp_b_uid AND type::text = 'payment_refund_pending' AND entity_id = v_t2_bkg2_ms1_id AND email_required = true) = 1
    );

    -- Failing notification trigger must NEVER roll back payment completion
    UPDATE public.escrow_milestones SET title = 's11v-force-notif-fail Advance' WHERE id = v_t1_ms_fail_id;
    ALTER TABLE public.notifications ADD CONSTRAINT chk_s11v_force_notif_fail CHECK (body NOT LIKE '%s11v-force-notif-fail%');

    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res := public.create_payment_session(v_t1_ms_fail_id, 'sslcommerz');
    v_pay_tmp_ref := v_res ->> 'payment_reference';
    RESET ROLE;

    v_res := public.complete_payment(v_pay_tmp_ref, 'sslcommerz', jsonb_build_object(
      'gateway_trx_id', 's11v-trx-fail-iso',
      'gateway_val_id', 's11v-val-fail-iso',
      'amount', '36000.00',
      'currency', 'BDT'
    ));

    ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS chk_s11v_force_notif_fail;

    v_c8_fail_iso := (
      (v_res ->> 'outcome') = 'SUCCEEDED'
      AND (SELECT status FROM public.escrow_milestones WHERE id = v_t1_ms_fail_id) = 'funded'
      AND NOT EXISTS (SELECT 1 FROM public.notifications WHERE entity_id = v_t1_ms_fail_id)
    );

    INSERT INTO pg_temp.s11a_verify_results VALUES (
      8,
      CASE WHEN v_c8_notif_t1 AND v_c8_notif_t2 AND v_c8_notif_ref AND v_c8_fail_iso THEN 'PASS' ELSE 'FAIL' END,
      'D7 Triggers (milestone_funded, contacts_unlocked, booking_confirmed, payment_refund_pending) & failure isolation',
      format('t1=%s t2=%s ref=%s iso=%s', v_c8_notif_t1, v_c8_notif_t2, v_c8_notif_ref, v_c8_fail_iso)
    );

  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS chk_s11v_force_notif_fail;
    INSERT INTO pg_temp.s11a_verify_results VALUES (
      99,
      'FAIL',
      'Unexpected exception during verification (' || v_step || ')',
      format('[%s] %s: %s', v_step, SQLSTATE, SQLERRM)
    )
    ON CONFLICT (check_no) DO UPDATE SET status = 'FAIL', check_name = EXCLUDED.check_name, details = EXCLUDED.details;
  END;

  -- --------------------------------------------------------------------------
  -- POST-CLEANUP (Always runs even on failure)
  -- --------------------------------------------------------------------------
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS chk_s11v_force_notif_fail;

  DELETE FROM public.notifications
  WHERE recipient_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local');

  DELETE FROM public.conversations
  WHERE title LIKE 's11v-%'
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's11v-%' OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local'))
     OR rfq_id IN (
       SELECT id FROM public.rfqs
       WHERE title LIKE 's11v-%'
          OR company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s11a-verify.plankori.local')
          OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s11a-verify.plankori.local')
     )
     OR booking_id IN (
       SELECT id FROM public.bookings
       WHERE company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s11a-verify.plankori.local')
          OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s11a-verify.plankori.local')
     );

  DELETE FROM public.event_tasks
  WHERE event_id IN (SELECT id FROM public.events WHERE title LIKE 's11v-%' OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local'));

  UPDATE public.escrow_milestones
  SET funded_payment_id = NULL
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local')
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's11v-%');

  DELETE FROM public.payments
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local');

  DELETE FROM public.escrow_milestones
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local')
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's11v-%');

  DELETE FROM public.vendor_availability
  WHERE vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s11a-verify.plankori.local');

  DELETE FROM public.bookings
  WHERE company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s11a-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s11a-verify.plankori.local');

  DELETE FROM public.rfqs
  WHERE title LIKE 's11v-%'
     OR company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s11a-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s11a-verify.plankori.local');

  DELETE FROM public.audit_logs
  WHERE actor_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local');

  DELETE FROM public.events
  WHERE title LIKE 's11v-%'
     OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local');

  DELETE FROM auth.users WHERE email LIKE '%@s11a-verify.plankori.local';
END;
$$;

SELECT check_no, status, check_name, details
FROM pg_temp.s11a_verify_results
ORDER BY check_no;
