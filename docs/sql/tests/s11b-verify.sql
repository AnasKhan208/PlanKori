-- ============================================================================
-- PlanKori — Slice S11b SQL Verification Script (Pasteable in Supabase SQL Editor)
-- File: docs/sql/tests/s11b-verify.sql
-- Purpose: Verifies D2..D7: zero client writes on escrow_milestones/payments
--          (incl. new columns), request_milestone_release (payee/funded/redaction/
--          final guards/date-gated 72h auto_approve_after/repeat),
--          approve_milestone_release (payer/sandbox_auto/payout row/unique index/
--          admin_manual/admin_log_payout/audit_logs), get_payout_mode,
--          process_auto_approvals (service_role lock/not scheduled/due vs undue/
--          idempotent), final-milestone completion (Track 2 & Track 1 counters,
--          open-booking rollback, auto & admin paths, revoked S8 RPCs),
--          get_receipt & ledger views privacy/masking, and exception-isolated
--          notifications/system messages.
-- Cleanup: Uses marker 's11bv-' / '@s11b-verify.plankori.local' and cleans up
--          both BEFORE start AND AFTER execution (even on failure).
-- ============================================================================

CREATE TEMP TABLE IF NOT EXISTS pg_temp.s11b_verify_results (
  check_no   int PRIMARY KEY,
  status     text NOT NULL,
  check_name text NOT NULL,
  details    text
);
TRUNCATE TABLE pg_temp.s11b_verify_results;

DO $$
DECLARE
  v_host_uid        uuid := gen_random_uuid();
  v_stranger_uid    uuid := gen_random_uuid();
  v_comp_uid        uuid := gen_random_uuid();
  v_vend_uid        uuid := gen_random_uuid();
  v_admin_uid       uuid := gen_random_uuid();

  v_comp_id         uuid;
  v_vend_id         uuid;
  v_evt_cat_id      uuid;
  v_vnd_cat_id      uuid;
  v_vnd_cat_2_id    uuid;

  v_today_dhaka     date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_past_date       date := ((now() AT TIME ZONE 'Asia/Dhaka')::date - 2);
  v_future_date     date := ((now() AT TIME ZONE 'Asia/Dhaka')::date + 20);
  v_deadline_iso    timestamptz := now() + interval '5 days';
  v_bid_valid       timestamptz := now() + interval '10 days';
  v_rfq_deadline    timestamptz := now() + interval '2 days';

  -- Event 1 (future date initially -> shifted past later for completion)
  v_evt1_id         uuid;
  v_bid1_id         uuid;
  -- Event 2 (past date for immediate 72h auto-approval + admin_manual test)
  v_evt2_id         uuid;
  v_bid2_id         uuid;
  -- Event 3 (due auto-approval completion test)
  v_evt3_id         uuid;
  v_bid3_id         uuid;

  v_rfq1_id         uuid;
  v_q1_id           uuid;
  v_bkg1_id         uuid;
  v_rfq2_id         uuid;
  v_q2_id           uuid;
  v_bkg2_id         uuid;
  v_rfq_open_id     uuid;
  v_q_open_id       uuid;
  v_bkg_open_id     uuid;

  v_t1_ms1          uuid;
  v_t1_ms2          uuid;
  v_t1_ms3          uuid;
  v_t1_e2_ms1       uuid;
  v_t1_e2_ms2       uuid;
  v_t1_e2_ms3       uuid;
  v_t1_e3_ms1       uuid;
  v_t1_e3_ms2       uuid;
  v_t1_e3_ms3       uuid;

  v_t2_ms1          uuid;
  v_t2_ms2          uuid;
  v_t2_ms3          uuid;
  v_t2_b2_ms1       uuid;
  v_t2_b2_ms2       uuid;
  v_t2_b2_ms3       uuid;

  v_res             jsonb;
  v_pay_res         jsonb;
  v_pay_id          uuid;
  v_payout_id       uuid;
  v_rec             record;
  v_cnt             int;
  v_orig_mode       text;
  v_step            text := 'setup';

  -- Check 1 flags
  v_c1_no_dml       boolean := false;
  v_c1_priv_locks   boolean := false;
  v_c1_s8_revoked   boolean := false;
  v_c1_payout_mode  boolean := false;

  -- Check 2 flags
  v_c2_payee_only   boolean := false;
  v_c2_pending_blk  boolean := false;
  v_c2_note_redact  boolean := false;
  v_c2_t2_final_blk boolean := false;
  v_c2_t1_final_blk boolean := false;
  v_c2_adv_mid_ok   boolean := false;
  v_c2_repeat_blk   boolean := false;
  v_c2_auto_null    boolean := false;
  v_c2_auto_72h     boolean := false;

  -- Check 3 flags
  v_c3_payer_only   boolean := false;
  v_c3_state_blk    boolean := false;
  v_c3_sandbox_ok   boolean := false;
  v_c3_repeat_blk   boolean := false;
  v_c3_unique_idx   boolean := false;
  v_c3_math_ok      boolean := false;

  -- Check 4 flags
  v_c4_manual_hold  boolean := false;
  v_c4_non_admin    boolean := false;
  v_c4_ref_req      boolean := false;
  v_c4_admin_log    boolean := false;
  v_c4_audit_row    boolean := false;

  -- Check 5 flags
  v_c5_not_sched    boolean := false;
  v_c5_undue_skip   boolean := false;
  v_c5_due_ok       boolean := false;
  v_c5_idemp        boolean := false;

  -- Check 6 flags
  v_c6_t2_comp      boolean := false;
  v_c6_open_blk     boolean := false;
  v_c6_t1_comp      boolean := false;
  v_c6_auto_comp    boolean := false;
  v_c6_admin_comp   boolean := false;

  -- Check 7 flags
  v_c7_rcpt_auth    boolean := false;
  v_c7_rcpt_mask    boolean := false;
  v_c7_rcpt_comm    boolean := false;
  v_c7_rcpt_nopii   boolean := false;
  v_c7_views_iso    boolean := false;

  -- Check 8 flags
  v_c8_req_notif    boolean := false;
  v_c8_app_notif    boolean := false;
  v_c8_rel_notif    boolean := false;
  v_c8_sys_msgs     boolean := false;
  v_c8_fail_iso     boolean := false;

  v_v_count_before  int;
  v_v_count_after   int;
  v_c_count_before  int;
  v_c_count_after   int;
  v_ms_row          public.escrow_milestones%ROWTYPE;
  v_evt_row         public.events%ROWTYPE;
  v_bkg_row         public.bookings%ROWTYPE;
  v_pay_row         public.payments%ROWTYPE;
BEGIN
  -- --------------------------------------------------------------------------
  -- PRE-CLEANUP (Leftovers from any previous failed run)
  -- --------------------------------------------------------------------------
  ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS chk_s11bv_force_notif_fail;

  DELETE FROM public.notifications
  WHERE recipient_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local');

  DELETE FROM public.conversations
  WHERE title LIKE 's11bv-%'
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's11bv-%' OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local'))
     OR rfq_id IN (
       SELECT id FROM public.rfqs
       WHERE title LIKE 's11bv-%'
          OR company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s11b-verify.plankori.local')
          OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s11b-verify.plankori.local')
     )
     OR booking_id IN (
       SELECT id FROM public.bookings
       WHERE company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s11b-verify.plankori.local')
          OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s11b-verify.plankori.local')
     );

  DELETE FROM public.event_tasks
  WHERE event_id IN (SELECT id FROM public.events WHERE title LIKE 's11bv-%' OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local'));

  UPDATE public.escrow_milestones
  SET funded_payment_id = NULL, payout_payment_id = NULL
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local')
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's11bv-%');

  DELETE FROM public.payments
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local');

  DELETE FROM public.escrow_milestones
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local')
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's11bv-%');

  DELETE FROM public.vendor_availability
  WHERE vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s11b-verify.plankori.local');

  DELETE FROM public.bookings
  WHERE company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s11b-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s11b-verify.plankori.local');

  DELETE FROM public.rfqs
  WHERE title LIKE 's11bv-%'
     OR company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s11b-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s11b-verify.plankori.local');

  DELETE FROM public.audit_logs
  WHERE actor_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local');

  DELETE FROM public.events
  WHERE title LIKE 's11bv-%'
     OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local');

  DELETE FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local';

  SELECT public.get_payout_mode() INTO v_orig_mode;

  -- --------------------------------------------------------------------------
  -- MAIN VERIFICATION BLOCK
  -- --------------------------------------------------------------------------
  BEGIN
    SELECT id INTO v_evt_cat_id FROM public.event_categories WHERE is_active = true ORDER BY display_order LIMIT 1;
    SELECT id INTO v_vnd_cat_id FROM public.vendor_categories WHERE is_active = true ORDER BY display_order LIMIT 1;
    SELECT id INTO v_vnd_cat_2_id FROM public.vendor_categories WHERE is_active = true AND id <> v_vnd_cat_id ORDER BY display_order LIMIT 1;
    v_vnd_cat_2_id := COALESCE(v_vnd_cat_2_id, v_vnd_cat_id);

    -- Provision synthetic users
    INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    VALUES
      (v_host_uid,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's11bv-host@s11b-verify.plankori.local',     '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"host","full_name":"Arif Rahman"}', now(), now()),
      (v_stranger_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's11bv-stranger@s11b-verify.plankori.local', '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"host","full_name":"Stranger User"}', now(), now()),
      (v_comp_uid,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's11bv-comp@s11b-verify.plankori.local',     '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"company","full_name":"s11bv Comp","business_name":"s11bv Star Events"}', now(), now()),
      (v_vend_uid,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's11bv-vend@s11b-verify.plankori.local',     '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"s11bv Vend","business_name":"s11bv Gold Catering"}', now(), now()),
      (v_admin_uid,    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's11bv-admin@s11b-verify.plankori.local',    '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"host","full_name":"s11bv Admin"}', now(), now());

    UPDATE public.profiles SET phone = '+8801700009911' WHERE id IN (v_host_uid, v_stranger_uid);
    UPDATE public.profiles SET role = 'admin' WHERE id = v_admin_uid;

    SELECT id INTO v_comp_id FROM public.companies WHERE owner_id = v_comp_uid;
    SELECT id INTO v_vend_id FROM public.vendors WHERE owner_id = v_vend_uid;

    UPDATE public.companies SET verification_status = 'verified', verified_at = now(), division = 'Dhaka', district = 'Dhaka' WHERE id = v_comp_id;
    UPDATE public.vendors SET verification_status = 'verified', verified_at = now(), division = 'Dhaka', district = 'Dhaka', primary_category_id = v_vnd_cat_id WHERE id = v_vend_id;

    PERFORM public.activate_subscription(v_comp_uid, 'company_pro', 'monthly', now());
    PERFORM public.activate_subscription(v_vend_uid, 'vendor_pro', 'monthly', now());

    -- Create Events 1, 2, 3 (future date first so publish/bid/award rules pass cleanly)
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;

    INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline)
    VALUES
      (v_host_uid, v_evt_cat_id, 's11bv-Event-1', 'S11b verification event one for release and completion testing.', v_future_date, 'Dhaka', 'Dhaka', 200, 100000, 200000, v_deadline_iso)
    RETURNING id INTO v_evt1_id;
    PERFORM public.publish_event(v_evt1_id);

    INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline)
    VALUES
      (v_host_uid, v_evt_cat_id, 's11bv-Event-2', 'S11b verification event two for admin manual and trigger testing.', v_future_date + 2, 'Dhaka', 'Dhaka', 150, 80000, 150000, v_deadline_iso)
    RETURNING id INTO v_evt2_id;
    PERFORM public.publish_event(v_evt2_id);

    INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline)
    VALUES
      (v_host_uid, v_evt_cat_id, 's11bv-Event-3', 'S11b verification event three for 72h auto-approval completion.', v_future_date, 'Dhaka', 'Dhaka', 120, 60000, 120000, v_deadline_iso)
    RETURNING id INTO v_evt3_id;
    PERFORM public.publish_event(v_evt3_id);
    RESET ROLE;

    -- Company submits bids
    PERFORM set_config('request.jwt.claim.sub', v_comp_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_bid1_id := public.submit_bid(v_evt1_id, 100000, 's11bv Bid 1 cover letter exceeding fifty characters for verification.', '[{"title":"Full Package","quantity":1,"unit_price":100000}]'::jsonb, '[]'::jsonb, v_bid_valid);
    v_bid2_id := public.submit_bid(v_evt2_id, 80000, 's11bv Bid 2 cover letter exceeding fifty characters for verification.', '[{"title":"Full Package","quantity":1,"unit_price":80000}]'::jsonb, '[]'::jsonb, v_bid_valid);
    v_bid3_id := public.submit_bid(v_evt3_id, 60000, 's11bv Bid 3 cover letter exceeding fifty characters for verification.', '[{"title":"Full Package","quantity":1,"unit_price":60000}]'::jsonb, '[]'::jsonb, v_bid_valid);
    RESET ROLE;

    -- Host awards all 3 events
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.award_event_to_bid(v_evt1_id, v_bid1_id);
    PERFORM public.award_event_to_bid(v_evt2_id, v_bid2_id);
    PERFORM public.award_event_to_bid(v_evt3_id, v_bid3_id);
    RESET ROLE;

    SELECT id INTO v_t1_ms1 FROM public.escrow_milestones WHERE bid_id = v_bid1_id AND sequence_order = 1;
    SELECT id INTO v_t1_ms2 FROM public.escrow_milestones WHERE bid_id = v_bid1_id AND sequence_order = 2;
    SELECT id INTO v_t1_ms3 FROM public.escrow_milestones WHERE bid_id = v_bid1_id AND sequence_order = 3;

    SELECT id INTO v_t1_e2_ms1 FROM public.escrow_milestones WHERE bid_id = v_bid2_id AND sequence_order = 1;
    SELECT id INTO v_t1_e2_ms2 FROM public.escrow_milestones WHERE bid_id = v_bid2_id AND sequence_order = 2;
    SELECT id INTO v_t1_e2_ms3 FROM public.escrow_milestones WHERE bid_id = v_bid2_id AND sequence_order = 3;

    SELECT id INTO v_t1_e3_ms1 FROM public.escrow_milestones WHERE bid_id = v_bid3_id AND sequence_order = 1;
    SELECT id INTO v_t1_e3_ms2 FROM public.escrow_milestones WHERE bid_id = v_bid3_id AND sequence_order = 2;
    SELECT id INTO v_t1_e3_ms3 FROM public.escrow_milestones WHERE bid_id = v_bid3_id AND sequence_order = 3;

    -- Create Track 2 bookings (bkg1 on evt1, bkg2 on evt2, bkg_open on evt1)
    PERFORM set_config('request.jwt.claim.sub', v_comp_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_rfq1_id := public.send_rfq(v_evt1_id, v_vend_id, NULL, v_vnd_cat_id, 's11bv-RFQ-1', 'Catering setup for s11bv Event 1.', v_future_date, 200, 50000, 'Dhaka Venue 1', v_rfq_deadline);
    v_rfq2_id := public.send_rfq(v_evt2_id, v_vend_id, NULL, v_vnd_cat_id, 's11bv-RFQ-2', 'Catering setup for s11bv Event 2.', v_future_date + 2, 150, 40000, 'Dhaka Venue 2', v_rfq_deadline);
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_vend_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_q1_id := public.submit_quotation(v_rfq1_id, 50000, '[{"title":"Catering 1","quantity":1,"unit_price":50000}]'::jsonb, 'Food', NULL, NULL, now() + interval '7 days');
    v_q2_id := public.submit_quotation(v_rfq2_id, 40000, '[{"title":"Catering 2","quantity":1,"unit_price":40000}]'::jsonb, 'Food', NULL, NULL, now() + interval '7 days');
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res := public.accept_quotation(v_q1_id);
    v_bkg1_id := (v_res ->> 'booking_id')::uuid;
    v_res := public.accept_quotation(v_q2_id);
    v_bkg2_id := (v_res ->> 'booking_id')::uuid;
    RESET ROLE;

    SELECT id INTO v_t2_ms1 FROM public.escrow_milestones WHERE booking_id = v_bkg1_id AND sequence_order = 1;
    SELECT id INTO v_t2_ms2 FROM public.escrow_milestones WHERE booking_id = v_bkg1_id AND sequence_order = 2;
    SELECT id INTO v_t2_ms3 FROM public.escrow_milestones WHERE booking_id = v_bkg1_id AND sequence_order = 3;

    SELECT id INTO v_t2_b2_ms1 FROM public.escrow_milestones WHERE booking_id = v_bkg2_id AND sequence_order = 1;
    SELECT id INTO v_t2_b2_ms2 FROM public.escrow_milestones WHERE booking_id = v_bkg2_id AND sequence_order = 2;
    SELECT id INTO v_t2_b2_ms3 FROM public.escrow_milestones WHERE booking_id = v_bkg2_id AND sequence_order = 3;

    -- Fund Track 1 Event 1 ms1 & ms2 (leave ms3 pending initially, fund later) and Event 2 ms1..3 and Event 3 ms1..3
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_pay_res := public.create_payment_session(v_t1_ms1, 'sslcommerz');
    RESET ROLE;
    PERFORM public.complete_payment(v_pay_res ->> 'payment_reference', 'sslcommerz', jsonb_build_object('gateway_trx_id', 'TRX-S11BV-T1M1', 'gateway_val_id', 'VAL-S11BV-T1M1', 'amount', v_pay_res ->> 'amount', 'currency', 'BDT'));

    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_pay_res := public.create_payment_session(v_t1_ms2, 'sslcommerz');
    RESET ROLE;
    PERFORM public.complete_payment(v_pay_res ->> 'payment_reference', 'sslcommerz', jsonb_build_object('gateway_trx_id', 'TRX-S11BV-T1M2', 'gateway_val_id', 'VAL-S11BV-T1M2', 'amount', v_pay_res ->> 'amount', 'currency', 'BDT'));

    -- Fund Event 2 all 3 milestones
    FOR v_rec IN SELECT id FROM public.escrow_milestones WHERE bid_id = v_bid2_id ORDER BY sequence_order LOOP
      PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
      PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
      SET LOCAL ROLE authenticated;
      v_pay_res := public.create_payment_session(v_rec.id, 'bkash');
      RESET ROLE;
      PERFORM public.complete_payment(v_pay_res ->> 'payment_reference', 'bkash', jsonb_build_object('gateway_trx_id', 'TRX-S11BV-E2-' || v_rec.id::text, 'amount', v_pay_res ->> 'amount', 'currency', 'BDT'));
    END LOOP;

    -- Fund Event 3 all 3 milestones
    FOR v_rec IN SELECT id FROM public.escrow_milestones WHERE bid_id = v_bid3_id ORDER BY sequence_order LOOP
      PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
      PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
      SET LOCAL ROLE authenticated;
      v_pay_res := public.create_payment_session(v_rec.id, 'bkash');
      RESET ROLE;
      PERFORM public.complete_payment(v_pay_res ->> 'payment_reference', 'bkash', jsonb_build_object('gateway_trx_id', 'TRX-S11BV-E3-' || v_rec.id::text, 'amount', v_pay_res ->> 'amount', 'currency', 'BDT'));
    END LOOP;

    -- Fund Track 2 Booking 1 all 3 milestones and Booking 2 all 3 milestones
    FOR v_rec IN SELECT id FROM public.escrow_milestones WHERE booking_id = v_bkg1_id ORDER BY sequence_order LOOP
      PERFORM set_config('request.jwt.claim.sub', v_comp_uid::text, true);
      PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid::text, 'role', 'authenticated')::text, true);
      SET LOCAL ROLE authenticated;
      v_pay_res := public.create_payment_session(v_rec.id, 'sslcommerz');
      RESET ROLE;
      PERFORM public.complete_payment(v_pay_res ->> 'payment_reference', 'sslcommerz', jsonb_build_object('gateway_trx_id', 'TRX-S11BV-B1-' || v_rec.id::text, 'gateway_val_id', 'VAL-S11BV-B1-' || v_rec.id::text, 'amount', v_pay_res ->> 'amount', 'currency', 'BDT'));
    END LOOP;

    FOR v_rec IN SELECT id FROM public.escrow_milestones WHERE booking_id = v_bkg2_id ORDER BY sequence_order LOOP
      PERFORM set_config('request.jwt.claim.sub', v_comp_uid::text, true);
      PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid::text, 'role', 'authenticated')::text, true);
      SET LOCAL ROLE authenticated;
      v_pay_res := public.create_payment_session(v_rec.id, 'bkash');
      RESET ROLE;
      PERFORM public.complete_payment(v_pay_res ->> 'payment_reference', 'bkash', jsonb_build_object('gateway_trx_id', 'TRX-S11BV-B2-' || v_rec.id::text, 'amount', v_pay_res ->> 'amount', 'currency', 'BDT'));
    END LOOP;

    -- ------------------------------------------------------------------------
    -- CHECK 1: Zero client writes, privilege locks, revoked S8 RPCs, get_payout_mode
    -- ------------------------------------------------------------------------
    v_step := 'check1';
    UPDATE public.platform_settings SET value_text = 'sandbox_auto' WHERE key = 'payout_mode';

    PERFORM set_config('request.jwt.claim.sub', v_comp_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;

    v_c1_payout_mode := (public.get_payout_mode() = 'sandbox_auto');

    -- Try direct UPDATE on escrow_milestones (incl. new columns) -> must fail
    BEGIN
      UPDATE public.escrow_milestones SET approved_by = v_comp_uid, auto_approved = true WHERE id = v_t1_ms1;
      v_c1_no_dml := false;
    EXCEPTION WHEN insufficient_privilege THEN
      v_c1_no_dml := true;
    END;

    -- Try direct INSERT on payments -> must fail
    BEGIN
      INSERT INTO public.payments (payment_reference, payer_id, purpose, gateway, amount)
      VALUES ('PKP-HACK-00001', v_comp_uid, 'payout', 'manual_bank', 100);
      v_c1_no_dml := false;
    EXCEPTION WHEN insufficient_privilege THEN
      v_c1_no_dml := v_c1_no_dml AND true;
    END;

    -- Try calling service_role-only functions -> must fail
    BEGIN
      PERFORM public.process_auto_approvals();
      v_c1_priv_locks := false;
    EXCEPTION WHEN insufficient_privilege THEN
      v_c1_priv_locks := true;
    END;

    BEGIN
      PERFORM public.settle_milestone_release(v_t1_ms1);
      v_c1_priv_locks := false;
    EXCEPTION WHEN insufficient_privilege THEN
      v_c1_priv_locks := v_c1_priv_locks AND true;
    END;

    BEGIN
      PERFORM public.complete_booking_internal(v_bkg1_id);
      v_c1_priv_locks := false;
    EXCEPTION WHEN insufficient_privilege THEN
      v_c1_priv_locks := v_c1_priv_locks AND true;
    END;

    BEGIN
      PERFORM public.complete_event_internal(v_evt1_id);
      v_c1_priv_locks := false;
    EXCEPTION WHEN insufficient_privilege THEN
      v_c1_priv_locks := v_c1_priv_locks AND true;
    END;

    -- Try calling revoked S8 RPCs -> must fail
    BEGIN
      PERFORM public.confirm_booking_completed(v_bkg1_id);
      v_c1_s8_revoked := false;
    EXCEPTION WHEN insufficient_privilege THEN
      v_c1_s8_revoked := true;
    END;

    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.confirm_event_completed(v_evt1_id);
      v_c1_s8_revoked := false;
    EXCEPTION WHEN insufficient_privilege THEN
      v_c1_s8_revoked := v_c1_s8_revoked AND true;
    END;
    RESET ROLE;

    -- Also check anon cannot call process_auto_approvals
    v_c1_priv_locks := v_c1_priv_locks AND NOT has_function_privilege('anon', 'public.process_auto_approvals()', 'EXECUTE')
      AND NOT has_function_privilege('authenticated', 'public.process_auto_approvals()', 'EXECUTE');

    INSERT INTO pg_temp.s11b_verify_results VALUES (
      1,
      CASE WHEN v_c1_no_dml AND v_c1_priv_locks AND v_c1_s8_revoked AND v_c1_payout_mode THEN 'PASS' ELSE 'FAIL' END,
      'Privileges, zero client DML, revoked S8 RPCs & get_payout_mode',
      format('no_dml=%s priv_locks=%s s8_revoked=%s payout_mode=%s', v_c1_no_dml, v_c1_priv_locks, v_c1_s8_revoked, v_c1_payout_mode)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 2: request_milestone_release rules, redaction & 72h date rule
    -- ------------------------------------------------------------------------
    v_step := 'check2';
    -- Payee only (host tries to request Track 1 milestone -> FORBIDDEN)
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.request_milestone_release(v_t1_ms1, 'Host attempt');
      v_c2_payee_only := false;
    EXCEPTION WHEN OTHERS THEN
      v_c2_payee_only := (SQLERRM LIKE 'FORBIDDEN:%');
    END;
    RESET ROLE;

    -- Company requests Track 1 pending ms3 -> rejected (not funded)
    PERFORM set_config('request.jwt.claim.sub', v_comp_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.request_milestone_release(v_t1_ms3, NULL);
      v_c2_pending_blk := false;
    EXCEPTION WHEN OTHERS THEN
      v_c2_pending_blk := (SQLERRM LIKE 'INVALID_STATE_TRANSITION:%');
    END;

    -- Company requests Track 1 advance ms1 (future event_date) with contact info -> succeeds, redacted, auto_approve_after NULL
    v_res := public.request_milestone_release(v_t1_ms1, 'Setup done; call 01711223344 or mail test@example.com');
    RESET ROLE;

    SELECT * INTO v_ms_row FROM public.escrow_milestones WHERE id = v_t1_ms1;
    v_c2_note_redact := (
      v_ms_row.release_note IS NOT NULL
      AND v_ms_row.release_note NOT LIKE '%01711223344%'
      AND v_ms_row.release_note NOT LIKE '%test@example.com%'
    );
    v_c2_auto_null := (v_ms_row.status = 'release_requested' AND v_ms_row.auto_approve_after IS NULL AND v_ms_row.release_requested_by = v_comp_uid);

    -- Repeated request -> rejected
    PERFORM set_config('request.jwt.claim.sub', v_comp_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.request_milestone_release(v_t1_ms1, 'Repeat');
      v_c2_repeat_blk := false;
    EXCEPTION WHEN OTHERS THEN
      v_c2_repeat_blk := (SQLERRM LIKE 'INVALID_STATE_TRANSITION:%');
    END;

    -- Track 1 final ms3 funded on Event 2, NOT ready yet -> rejected
    BEGIN
      PERFORM public.request_milestone_release(v_t1_e2_ms3, 'Early final');
      v_c2_t1_final_blk := false;
    EXCEPTION WHEN OTHERS THEN
      v_c2_t1_final_blk := (SQLERRM LIKE 'INVALID_STATE_TRANSITION:%not yet deliverable%');
    END;

    -- Track 1 mid ms2 on Event 1 funded -> allowed
    v_res := public.request_milestone_release(v_t1_ms2, 'Mid milestone');
    v_c2_adv_mid_ok := ((v_res ->> 'status') = 'release_requested');
    RESET ROLE;

    -- Track 2 final ms3 on Booking 1 (status confirmed, NOT delivered) -> rejected
    PERFORM set_config('request.jwt.claim.sub', v_vend_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.request_milestone_release(v_t2_ms3, 'Early final T2');
      v_c2_t2_final_blk := false;
    EXCEPTION WHEN OTHERS THEN
      v_c2_t2_final_blk := (SQLERRM LIKE 'INVALID_STATE_TRANSITION:%not yet deliverable%');
    END;
    RESET ROLE;

    -- Shift Booking 1 service_date to past_date, request Track 2 advance ms1 -> auto_approve_after = release_requested_at + 72h
    UPDATE public.bookings SET service_date = v_past_date, service_end_date = NULL WHERE id = v_bkg1_id;
    PERFORM set_config('request.jwt.claim.sub', v_vend_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res := public.request_milestone_release(v_t2_ms1, 'Past service date advance');
    RESET ROLE;

    SELECT * INTO v_ms_row FROM public.escrow_milestones WHERE id = v_t2_ms1;
    v_c2_auto_72h := (
      v_ms_row.auto_approve_after IS NOT NULL
      AND v_ms_row.auto_approve_after = v_ms_row.release_requested_at + interval '72 hours'
    );

    INSERT INTO pg_temp.s11b_verify_results VALUES (
      2,
      CASE WHEN v_c2_payee_only AND v_c2_pending_blk AND v_c2_note_redact AND v_c2_t2_final_blk AND v_c2_t1_final_blk AND v_c2_adv_mid_ok AND v_c2_repeat_blk AND v_c2_auto_null AND v_c2_auto_72h THEN 'PASS' ELSE 'FAIL' END,
      'request_milestone_release rules, redaction & 72h date rule',
      format('payee=%s pend=%s red=%s t2blk=%s t1blk=%s mid=%s rep=%s null=%s h72=%s', v_c2_payee_only, v_c2_pending_blk, v_c2_note_redact, v_c2_t2_final_blk, v_c2_t1_final_blk, v_c2_adv_mid_ok, v_c2_repeat_blk, v_c2_auto_null, v_c2_auto_72h)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 3: approve_milestone_release in sandbox_auto, unique payout & math
    -- ------------------------------------------------------------------------
    v_step := 'check3';
    -- Wrong user (company tries to approve Track 1 ms1) -> FORBIDDEN
    PERFORM set_config('request.jwt.claim.sub', v_comp_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.approve_milestone_release(v_t1_ms1);
      v_c3_payer_only := false;
    EXCEPTION WHEN OTHERS THEN
      v_c3_payer_only := (SQLERRM LIKE 'FORBIDDEN:%');
    END;
    RESET ROLE;

    -- Payer tries to approve Track 1 pending ms3 -> INVALID_STATE_TRANSITION
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.approve_milestone_release(v_t1_ms3);
      v_c3_state_blk := false;
    EXCEPTION WHEN OTHERS THEN
      v_c3_state_blk := (SQLERRM LIKE 'INVALID_STATE_TRANSITION:%');
    END;

    -- Host approves Track 1 advance ms1 in sandbox_auto
    v_res := public.approve_milestone_release(v_t1_ms1);
    RESET ROLE;

    SELECT * INTO v_ms_row FROM public.escrow_milestones WHERE id = v_t1_ms1;
    SELECT * INTO v_pay_row FROM public.payments WHERE id = v_ms_row.payout_payment_id;
    v_payout_id := v_pay_row.id;

    v_c3_sandbox_ok := (
      v_ms_row.status = 'released'
      AND v_ms_row.approved_by = v_host_uid
      AND v_ms_row.auto_approved = false
      AND v_ms_row.released_at IS NOT NULL
      AND v_ms_row.payout_payment_id IS NOT NULL
      AND v_pay_row.purpose = 'payout'
      AND v_pay_row.payer_id = v_ms_row.payee_id
      AND v_pay_row.payee_id IS NULL
      AND v_pay_row.gateway = 'manual_bank'
      AND v_pay_row.amount = v_ms_row.net_payout_amount
      AND v_pay_row.status = 'succeeded'
      AND (v_pay_row.metadata ->> 'direction') = 'out'
      AND (v_pay_row.metadata ->> 'mode') = 'sandbox_simulated'
      AND ((v_pay_row.metadata ->> 'commission_amount')::numeric = v_ms_row.commission_amount)
      AND ((v_pay_row.metadata ->> 'gross_amount')::numeric = v_ms_row.gross_amount)
    );

    -- Second approval rejected
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.approve_milestone_release(v_t1_ms1);
      v_c3_repeat_blk := false;
    EXCEPTION WHEN OTHERS THEN
      v_c3_repeat_blk := (SQLERRM LIKE 'INVALID_STATE_TRANSITION:%');
    END;
    RESET ROLE;

    -- Partial unique index blocks duplicate payout insert
    BEGIN
      INSERT INTO public.payments (payment_reference, payer_id, payee_id, purpose, gateway, milestone_id, amount, currency, status)
      VALUES ('PKP-DUP-PAYOUT1', v_ms_row.payee_id, NULL, 'payout', 'manual_bank', v_t1_ms1, v_ms_row.net_payout_amount, 'BDT', 'succeeded');
      v_c3_unique_idx := false;
    EXCEPTION WHEN unique_violation THEN
      v_c3_unique_idx := true;
    END;

    -- Commission & net math matches gross = commission + net & 30% of 100000 = 30000, 3% = 900, net = 29100
    v_c3_math_ok := (
      v_ms_row.gross_amount = v_ms_row.commission_amount + v_ms_row.net_payout_amount
      AND v_ms_row.gross_amount = 30000.00
      AND v_ms_row.commission_amount = 900.00
      AND v_ms_row.net_payout_amount = 29100.00
    );

    INSERT INTO pg_temp.s11b_verify_results VALUES (
      3,
      CASE WHEN v_c3_payer_only AND v_c3_state_blk AND v_c3_sandbox_ok AND v_c3_repeat_blk AND v_c3_unique_idx AND v_c3_math_ok THEN 'PASS' ELSE 'FAIL' END,
      'approve_milestone_release sandbox_auto, unique payout & math',
      format('payer=%s state=%s sandbox=%s rep=%s uniq=%s math=%s', v_c3_payer_only, v_c3_state_blk, v_c3_sandbox_ok, v_c3_repeat_blk, v_c3_unique_idx, v_c3_math_ok)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 4: admin_manual mode & admin_log_payout
    -- ------------------------------------------------------------------------
    v_step := 'check4';
    UPDATE public.platform_settings SET value_text = 'admin_manual' WHERE key = 'payout_mode';

    -- Host approves Track 1 mid ms2 -> stays approved_for_release, NO payout row
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res := public.approve_milestone_release(v_t1_ms2);
    RESET ROLE;

    SELECT * INTO v_ms_row FROM public.escrow_milestones WHERE id = v_t1_ms2;
    SELECT count(*)::int INTO v_cnt FROM public.payments WHERE milestone_id = v_t1_ms2 AND purpose = 'payout';
    v_c4_manual_hold := (v_ms_row.status = 'approved_for_release' AND v_ms_row.payout_payment_id IS NULL AND v_cnt = 0);

    -- Non-admin rejected
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.admin_log_payout(v_t1_ms2, 'BEFTN-999999', 'Attempt');
      v_c4_non_admin := false;
    EXCEPTION WHEN OTHERS THEN
      v_c4_non_admin := (SQLERRM LIKE 'FORBIDDEN:%');
    END;
    RESET ROLE;

    -- Admin with blank reference rejected
    PERFORM set_config('request.jwt.claim.sub', v_admin_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.admin_log_payout(v_t1_ms2, '  ', 'No ref');
      v_c4_ref_req := false;
    EXCEPTION WHEN OTHERS THEN
      v_c4_ref_req := (SQLERRM LIKE 'VALIDATION_ERROR:%');
    END;

    -- Admin logs payout with reference
    v_res := public.admin_log_payout(v_t1_ms2, 'BEFTN-20261209-7788', 'Manual bank transfer settled');
    RESET ROLE;

    SELECT * INTO v_ms_row FROM public.escrow_milestones WHERE id = v_t1_ms2;
    SELECT * INTO v_pay_row FROM public.payments WHERE id = v_ms_row.payout_payment_id;
    v_c4_admin_log := (
      v_ms_row.status = 'released'
      AND v_pay_row.purpose = 'payout'
      AND (v_pay_row.metadata ->> 'mode') = 'admin_manual'
      AND (v_pay_row.metadata ->> 'bank_reference') = 'BEFTN-20261209-7788'
    );

    SELECT count(*)::int INTO v_cnt
    FROM public.audit_logs
    WHERE actor_id = v_admin_uid
      AND action = 'admin_payout_logged'
      AND entity_type = 'escrow_milestone'
      AND entity_id = v_t1_ms2;
    v_c4_audit_row := (v_cnt = 1);

    UPDATE public.platform_settings SET value_text = 'sandbox_auto' WHERE key = 'payout_mode';

    INSERT INTO pg_temp.s11b_verify_results VALUES (
      4,
      CASE WHEN v_c4_manual_hold AND v_c4_non_admin AND v_c4_ref_req AND v_c4_admin_log AND v_c4_audit_row THEN 'PASS' ELSE 'FAIL' END,
      'admin_manual hold, admin_log_payout & audit_logs',
      format('hold=%s non_adm=%s ref_req=%s log=%s audit=%s', v_c4_manual_hold, v_c4_non_admin, v_c4_ref_req, v_c4_admin_log, v_c4_audit_row)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 5: process_auto_approvals unscheduled, due vs undue, idempotent
    -- ------------------------------------------------------------------------
    v_step := 'check5';
    -- Confirm no trigger in public references process_auto_approvals
    SELECT count(*)::int INTO v_cnt
    FROM pg_trigger t
    JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE NOT t.tgisinternal
      AND p.pronamespace = 'public'::regnamespace
      AND pg_get_functiondef(p.oid) ILIKE '%process_auto_approvals%';
    v_c5_not_sched := (v_cnt = 0);

    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
      EXECUTE 'SELECT count(*)::int FROM cron.job WHERE command ILIKE ''%process_auto_approvals%''' INTO v_cnt;
      v_c5_not_sched := v_c5_not_sched AND (v_cnt = 0);
    END IF;

    -- Track 2 bkg1 ms1 was requested on past_date so auto_approve_after is +72h in future (undue).
    -- Also request Track 1 Event 2 ms1 on future date (auto_approve_after NULL, undue).
    PERFORM set_config('request.jwt.claim.sub', v_comp_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.request_milestone_release(v_t1_e2_ms1, 'Future date undue');
    RESET ROLE;

    v_cnt := public.process_auto_approvals();
    SELECT * INTO v_ms_row FROM public.escrow_milestones WHERE id = v_t2_ms1;
    v_c5_undue_skip := (v_cnt = 0 AND v_ms_row.status = 'release_requested');

    -- Make Track 2 bkg1 ms1 due by shifting auto_approve_after into the past
    UPDATE public.escrow_milestones
    SET auto_approve_after = now() - interval '1 hour'
    WHERE id = v_t2_ms1;

    v_cnt := public.process_auto_approvals();
    SELECT * INTO v_ms_row FROM public.escrow_milestones WHERE id = v_t2_ms1;
    v_c5_due_ok := (
      v_cnt = 1
      AND v_ms_row.status = 'released'
      AND v_ms_row.auto_approved = true
      AND v_ms_row.approved_by IS NULL
      AND v_ms_row.payout_payment_id IS NOT NULL
    );

    -- Idempotent second call returns 0
    v_cnt := public.process_auto_approvals();
    v_c5_idemp := (v_cnt = 0);

    INSERT INTO pg_temp.s11b_verify_results VALUES (
      5,
      CASE WHEN v_c5_not_sched AND v_c5_undue_skip AND v_c5_due_ok AND v_c5_idemp THEN 'PASS' ELSE 'FAIL' END,
      'process_auto_approvals unscheduled, due vs undue & idempotent',
      format('not_sched=%s undue_skip=%s due_ok=%s idemp=%s', v_c5_not_sched, v_c5_undue_skip, v_c5_due_ok, v_c5_idemp)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 6: Final-milestone completion (Track 2 & Track 1, open-booking guard, auto & admin)
    -- ------------------------------------------------------------------------
    v_step := 'check6';
    -- 6a: Track 2 bkg1 delivery -> final release request -> company approve -> completed + vendor count +1
    SELECT completed_bookings_count INTO v_v_count_before FROM public.vendors WHERE id = v_vend_id;

    PERFORM set_config('request.jwt.claim.sub', v_vend_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.start_delivery(v_bkg1_id);
    PERFORM public.mark_delivered(v_bkg1_id, 'Delivered cleanly');
    PERFORM public.request_milestone_release(v_t2_ms3, 'Final delivery complete');
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.approve_milestone_release(v_t2_ms3);
    RESET ROLE;

    SELECT * INTO v_bkg_row FROM public.bookings WHERE id = v_bkg1_id;
    SELECT completed_bookings_count INTO v_v_count_after FROM public.vendors WHERE id = v_vend_id;
    v_c6_t2_comp := (v_bkg_row.status = 'completed' AND v_bkg_row.completed_at IS NOT NULL AND v_v_count_after = v_v_count_before + 1);

    -- 6b: Track 1 Event 1: prepare a quoted second RFQ before shifting event_date past, fund final ms3, mark ready, request final, THEN accept_quotation -> open booking blocks approval & rolls back!
    PERFORM set_config('request.jwt.claim.sub', v_comp_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_rfq_open_id := public.send_rfq(v_evt1_id, v_vend_id, NULL, v_vnd_cat_2_id, 's11bv-RFQ-Open', 'Late extra vendor booking.', v_future_date - 1, 50, 15000, 'Dhaka Venue Open', v_rfq_deadline);
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_vend_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_q_open_id := public.submit_quotation(v_rfq_open_id, 15000, '[{"title":"Late Extra","quantity":1,"unit_price":15000}]'::jsonb, 'Extra', NULL, NULL, now() + interval '7 days');
    RESET ROLE;

    UPDATE public.events SET event_date = v_past_date, event_end_date = NULL WHERE id = v_evt1_id;

    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_pay_res := public.create_payment_session(v_t1_ms3, 'sslcommerz');
    RESET ROLE;
    PERFORM public.complete_payment(v_pay_res ->> 'payment_reference', 'sslcommerz', jsonb_build_object('gateway_trx_id', 'TRX-S11BV-T1M3', 'gateway_val_id', 'VAL-S11BV-T1M3', 'amount', v_pay_res ->> 'amount', 'currency', 'BDT'));

    PERFORM set_config('request.jwt.claim.sub', v_comp_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.mark_event_ready(v_evt1_id);
    PERFORM public.request_milestone_release(v_t1_ms3, 'Event 1 final release');
    v_res := public.accept_quotation(v_q_open_id);
    v_bkg_open_id := (v_res ->> 'booking_id')::uuid;
    RESET ROLE;

    -- Host tries to approve final ms3 while bkg_open is open -> must raise exact message and roll back ms3 status!
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.approve_milestone_release(v_t1_ms3);
      v_c6_open_blk := false;
    EXCEPTION WHEN OTHERS THEN
      v_c6_open_blk := (SQLERRM LIKE 'INVALID_STATE_TRANSITION: the event still has open vendor bookings%');
    END;
    RESET ROLE;

    SELECT * INTO v_ms_row FROM public.escrow_milestones WHERE id = v_t1_ms3;
    SELECT * INTO v_evt_row FROM public.events WHERE id = v_evt1_id;
    v_c6_open_blk := v_c6_open_blk AND v_ms_row.status = 'release_requested' AND v_evt_row.status = 'in_progress' AND v_ms_row.payout_payment_id IS NULL;

    -- Cancel pending_advance bkg_open -> approve Event 1 final -> event completes & company counter +1
    PERFORM set_config('request.jwt.claim.sub', v_comp_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.cancel_booking(v_bkg_open_id, 'No longer needed before event signoff.');
    RESET ROLE;

    SELECT completed_events_count INTO v_c_count_before FROM public.companies WHERE id = v_comp_id;
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.approve_milestone_release(v_t1_ms3);
    RESET ROLE;

    SELECT * INTO v_evt_row FROM public.events WHERE id = v_evt1_id;
    SELECT completed_events_count INTO v_c_count_after FROM public.companies WHERE id = v_comp_id;
    v_c6_t1_comp := (v_evt_row.status = 'completed' AND v_evt_row.completed_at IS NOT NULL AND v_c_count_after = v_c_count_before + 1);

    -- 6c: Auto-approval path completes Event 3
    UPDATE public.events SET event_date = v_past_date WHERE id = v_evt3_id;
    PERFORM set_config('request.jwt.claim.sub', v_comp_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.mark_event_ready(v_evt3_id);
    PERFORM public.request_milestone_release(v_t1_e3_ms3, 'Auto-approve final test');
    RESET ROLE;

    UPDATE public.escrow_milestones SET auto_approve_after = now() - interval '1 minute' WHERE id = v_t1_e3_ms3;
    v_cnt := public.process_auto_approvals();
    SELECT * INTO v_evt_row FROM public.events WHERE id = v_evt3_id;
    v_c6_auto_comp := (v_cnt = 1 AND v_evt_row.status = 'completed');

    -- 6d: Admin manual release path completes Booking 2
    UPDATE public.platform_settings SET value_text = 'admin_manual' WHERE key = 'payout_mode';
    UPDATE public.bookings SET service_date = v_past_date, service_end_date = NULL WHERE id = v_bkg2_id;
    PERFORM set_config('request.jwt.claim.sub', v_vend_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.start_delivery(v_bkg2_id);
    PERFORM public.mark_delivered(v_bkg2_id, 'Delivered Booking 2');
    PERFORM public.request_milestone_release(v_t2_b2_ms3, 'Final Booking 2');
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.approve_milestone_release(v_t2_b2_ms3);
    RESET ROLE;

    SELECT * INTO v_bkg_row FROM public.bookings WHERE id = v_bkg2_id;
    PERFORM set_config('request.jwt.claim.sub', v_admin_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.admin_log_payout(v_t2_b2_ms3, 'BEFTN-B2-9988', 'Paid B2 final');
    RESET ROLE;

    SELECT * INTO v_ms_row FROM public.escrow_milestones WHERE id = v_t2_b2_ms3;
    v_c6_admin_comp := (v_bkg_row.status = 'completed' AND v_ms_row.status = 'released');
    UPDATE public.platform_settings SET value_text = 'sandbox_auto' WHERE key = 'payout_mode';

    INSERT INTO pg_temp.s11b_verify_results VALUES (
      6,
      CASE WHEN v_c6_t2_comp AND v_c6_open_blk AND v_c6_t1_comp AND v_c6_auto_comp AND v_c6_admin_comp THEN 'PASS' ELSE 'FAIL' END,
      'Final-milestone completion (T2, T1, open-booking rollback, auto, admin)',
      format('t2=%s open_blk=%s t1=%s auto=%s admin=%s', v_c6_t2_comp, v_c6_open_blk, v_c6_t1_comp, v_c6_auto_comp, v_c6_admin_comp)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 7: get_receipt & ledger views privacy, masking & isolation
    -- ------------------------------------------------------------------------
    v_step := 'check7';
    -- Funded payment on Track 1 ms1
    SELECT funded_payment_id INTO v_pay_id FROM public.escrow_milestones WHERE id = v_t1_ms1;

    -- Stranger blocked
    PERFORM set_config('request.jwt.claim.sub', v_stranger_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_stranger_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.get_receipt(v_pay_id);
      v_c7_rcpt_auth := false;
    EXCEPTION WHEN OTHERS THEN
      v_c7_rcpt_auth := (SQLERRM LIKE 'FORBIDDEN:%');
    END;
    RESET ROLE;

    -- Host views funded payment receipt -> allowed, masked trx id, commission hidden, host first name 'Arif', no PII
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res := public.get_receipt(v_pay_id);
    v_c7_rcpt_auth := v_c7_rcpt_auth AND ((v_res ->> 'payment_id')::uuid = v_pay_id);
    v_c7_rcpt_mask := ((v_res ->> 'masked_trx_id') = '****T1M1');
    v_c7_rcpt_comm := ((v_res ->> 'show_commission')::boolean = false AND (v_res ->> 'commission_amount') IS NULL AND (v_res ->> 'from_label') = 'Arif' AND (v_res ->> 'to_label') = 's11bv Star Events');
    v_c7_rcpt_nopii := (
      v_res::text NOT LIKE '%@s11b-verify.plankori.local%'
      AND v_res::text NOT LIKE '%+8801700009911%'
      AND NOT (v_res ? 'gateway_raw_payload')
      AND NOT (v_res ? 'payer_id')
    );

    -- Check ledger view isolation for host (only host rows, no Track 2 rows) and deny host access to company payout advice
    SELECT count(*)::int INTO v_cnt FROM public.my_escrow_milestones_ledger WHERE track = 'company_to_vendor';
    v_c7_views_iso := (v_cnt = 0);
    BEGIN
      PERFORM public.get_receipt(v_payout_id);
      v_c7_rcpt_auth := false;
    EXCEPTION WHEN OTHERS THEN
      v_c7_rcpt_auth := v_c7_rcpt_auth AND (SQLERRM LIKE 'FORBIDDEN:%');
    END;
    RESET ROLE;

    -- Beneficiary (company) views payout receipt -> allowed, show_commission = true
    PERFORM set_config('request.jwt.claim.sub', v_comp_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res := public.get_receipt(v_payout_id);
    v_c7_rcpt_comm := v_c7_rcpt_comm AND ((v_res ->> 'show_commission')::boolean = true AND (v_res ->> 'net_payout_amount')::numeric = 29100.00);
    SELECT count(*)::int INTO v_cnt FROM public.my_payment_ledger WHERE id = v_payout_id;
    v_c7_views_iso := v_c7_views_iso AND (v_cnt = 1);
    RESET ROLE;

    -- Stranger sees 0 rows in ledger views
    PERFORM set_config('request.jwt.claim.sub', v_stranger_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_stranger_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*)::int INTO v_cnt FROM public.my_payment_ledger;
    v_c7_views_iso := v_c7_views_iso AND (v_cnt = 0);
    SELECT count(*)::int INTO v_cnt FROM public.my_escrow_milestones_ledger;
    v_c7_views_iso := v_c7_views_iso AND (v_cnt = 0);
    RESET ROLE;

    INSERT INTO pg_temp.s11b_verify_results VALUES (
      7,
      CASE WHEN v_c7_rcpt_auth AND v_c7_rcpt_mask AND v_c7_rcpt_comm AND v_c7_rcpt_nopii AND v_c7_views_iso THEN 'PASS' ELSE 'FAIL' END,
      'get_receipt & ledger views privacy, masking & isolation',
      format('auth=%s mask=%s comm=%s nopii=%s views=%s', v_c7_rcpt_auth, v_c7_rcpt_mask, v_c7_rcpt_comm, v_c7_rcpt_nopii, v_c7_views_iso)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 8: Notifications, system messages & trigger failure isolation
    -- ------------------------------------------------------------------------
    v_step := 'check8';
    SELECT count(*)::int INTO v_cnt FROM public.notifications WHERE recipient_id = v_host_uid AND type = 'milestone_release_requested' AND entity_id = v_t1_ms1;
    v_c8_req_notif := (v_cnt = 1);

    SELECT count(*)::int INTO v_cnt FROM public.notifications WHERE recipient_id = v_comp_uid AND type = 'milestone_release_approved' AND entity_id = v_t1_ms1;
    v_c8_app_notif := (v_cnt = 1);

    SELECT count(*)::int INTO v_cnt FROM public.notifications WHERE recipient_id = v_comp_uid AND type = 'milestone_released' AND entity_id = v_t1_ms1;
    v_c8_rel_notif := (v_cnt = 1);

    -- Auto-approved milestone also notifies payer (host on e3_ms3)
    SELECT count(*)::int INTO v_cnt FROM public.notifications WHERE recipient_id = v_host_uid AND type = 'milestone_released' AND entity_id = v_t1_e3_ms3;
    v_c8_rel_notif := v_c8_rel_notif AND (v_cnt = 1);

    -- System messages on Event 1 conversation
    SELECT count(DISTINCT m.system_key)::int INTO v_cnt
    FROM public.messages m
    JOIN public.conversations c ON c.id = m.conversation_id
    WHERE c.event_id = v_evt1_id
      AND c.type = 'host_company'
      AND m.is_system_message = true
      AND m.system_key IN ('release_requested', 'release_approved', 'payout_recorded', 'event_completed');
    v_c8_sys_msgs := (v_cnt = 4);

    -- Auto-approved & booking_completed system messages exist
    SELECT count(*)::int INTO v_cnt
    FROM public.messages m
    JOIN public.conversations c ON c.id = m.conversation_id
    WHERE c.event_id = v_evt3_id
      AND c.type = 'host_company'
      AND m.is_system_message = true
      AND m.system_key = 'release_auto_approved';
    v_c8_sys_msgs := v_c8_sys_msgs AND (v_cnt >= 1);

    -- Trigger failure isolation: force notifications INSERT failure and verify Event 2 ms2 request+approval still commits cleanly
    UPDATE public.events SET event_date = v_past_date WHERE id = v_evt2_id;
    ALTER TABLE public.notifications ADD CONSTRAINT chk_s11bv_force_notif_fail CHECK (false) NOT VALID;

    PERFORM set_config('request.jwt.claim.sub', v_comp_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.request_milestone_release(v_t1_e2_ms2, 'Trigger isolation test');
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.approve_milestone_release(v_t1_e2_ms2);
    RESET ROLE;

    ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS chk_s11bv_force_notif_fail;

    SELECT * INTO v_ms_row FROM public.escrow_milestones WHERE id = v_t1_e2_ms2;
    v_c8_fail_iso := (v_ms_row.status = 'released' AND v_ms_row.payout_payment_id IS NOT NULL);

    INSERT INTO pg_temp.s11b_verify_results VALUES (
      8,
      CASE WHEN v_c8_req_notif AND v_c8_app_notif AND v_c8_rel_notif AND v_c8_sys_msgs AND v_c8_fail_iso THEN 'PASS' ELSE 'FAIL' END,
      'Release notifications, system messages & trigger failure isolation',
      format('req=%s app=%s rel=%s sys=%s iso=%s', v_c8_req_notif, v_c8_app_notif, v_c8_rel_notif, v_c8_sys_msgs, v_c8_fail_iso)
    );

  EXCEPTION
    WHEN OTHERS THEN
      RESET ROLE;
      ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS chk_s11bv_force_notif_fail;
      UPDATE public.platform_settings SET value_text = COALESCE(v_orig_mode, 'sandbox_auto') WHERE key = 'payout_mode';
      INSERT INTO pg_temp.s11b_verify_results VALUES (99, 'FAIL', 'Unhandled exception in ' || v_step, SQLERRM)
      ON CONFLICT (check_no) DO UPDATE SET status = 'FAIL', check_name = EXCLUDED.check_name, details = EXCLUDED.details;
  END;

  -- --------------------------------------------------------------------------
  -- GUARANTEED POST-CLEANUP
  -- --------------------------------------------------------------------------
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);
  ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS chk_s11bv_force_notif_fail;
  UPDATE public.platform_settings SET value_text = COALESCE(v_orig_mode, 'sandbox_auto') WHERE key = 'payout_mode';

  DELETE FROM public.notifications
  WHERE recipient_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local');

  DELETE FROM public.conversations
  WHERE title LIKE 's11bv-%'
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's11bv-%' OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local'))
     OR rfq_id IN (
       SELECT id FROM public.rfqs
       WHERE title LIKE 's11bv-%'
          OR company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s11b-verify.plankori.local')
          OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s11b-verify.plankori.local')
     )
     OR booking_id IN (
       SELECT id FROM public.bookings
       WHERE company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s11b-verify.plankori.local')
          OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s11b-verify.plankori.local')
     );

  DELETE FROM public.event_tasks
  WHERE event_id IN (SELECT id FROM public.events WHERE title LIKE 's11bv-%' OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local'));

  UPDATE public.escrow_milestones
  SET funded_payment_id = NULL, payout_payment_id = NULL
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local')
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's11bv-%');

  DELETE FROM public.payments
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local');

  DELETE FROM public.escrow_milestones
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local')
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's11bv-%');

  DELETE FROM public.vendor_availability
  WHERE vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s11b-verify.plankori.local');

  DELETE FROM public.bookings
  WHERE company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s11b-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s11b-verify.plankori.local');

  DELETE FROM public.rfqs
  WHERE title LIKE 's11bv-%'
     OR company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s11b-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s11b-verify.plankori.local');

  DELETE FROM public.audit_logs
  WHERE actor_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local');

  DELETE FROM public.events
  WHERE title LIKE 's11bv-%'
     OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local');

  DELETE FROM auth.users WHERE email LIKE '%@s11b-verify.plankori.local';
END;
$$;

SELECT check_no, status, check_name, details
FROM pg_temp.s11b_verify_results
ORDER BY check_no;
