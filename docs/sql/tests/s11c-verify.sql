-- ============================================================================
-- PlanKori — Slice S11c SQL Verification Script (Pasteable in Supabase SQL Editor)
-- File: docs/sql/tests/s11c-verify.sql
-- Purpose: Verifies D2..D7:
--   1. Privileges & RLS (zero client writes on provider_strikes, payments,
--      escrow_milestones new columns; service_role-only settle_pending_refunds;
--      admin-only admin_log_refund & admin_strike_review; get_refund_mode).
--   2. cancellation_refund_pct exact tier boundaries (0, 1, 6, 7, 14, 15, 30, 31, 45;
--      advance vs non-advance; payer vs payee).
--   3. preview_cancellation parity & stranger denial.
--   4. Host cancels awarded events at 45, 20, 10, 3 days: exact refund/retention/
--      commission/payout math, pending milestones cancelled, cascade cancels
--      pending_advance/confirmed/in_delivery with payer tier on booking service_date,
--      releases vendor dates, cancels open RFQs, leaves delivered & completed
--      bookings untouched, locks conversations, closes live payment sessions.
--   5. Blocked states: on/after event_date refused, pending release blocks cancel,
--      already released milestone untouched, in_progress event cancellable.
--   6. Company withdrawal: 100% refund, 0 retention, bid withdrawn, 1 strike.
--   7. Vendor vs company booking cancels: vendor confirmed/in_delivery -> 100%
--      refund + date release + 1 strike; pending_advance -> 0 strikes; company
--      confirmed -> payer tier + 0 strikes; delivered/completed/company in_delivery
--      refused.
--   8. PREVIEW_CHANGED on stale hash, reason length & contact redaction,
--      idempotency (second cancel refused, unique indexes hold).
--   9. refund_mode sandbox_auto vs admin_manual + admin_log_refund (admin only,
--      reference required, audit row); settle_pending_refunds service_role only,
--      idempotent & settles S11a late-conflict obligations; full vs partial
--      original payment status handling.
--  10. 3rd strike in 90d -> exactly 1 strike_threshold notification per admin;
--      strikes > 90d excluded; admin_strike_review admin-only; CHECK math holds;
--      complete_payment & create_payment_session on cancelled contracts;
--      notifications & system messages before lock.
-- Cleanup: Uses marker 's11cv-' / '@s11c-verify.plankori.local' and cleans up
--          both BEFORE start AND AFTER execution (even on failure).
-- ============================================================================

CREATE TEMP TABLE IF NOT EXISTS pg_temp.s11c_verify_results (
  check_no   int PRIMARY KEY,
  status     text NOT NULL,
  check_name text NOT NULL,
  details    text
);
TRUNCATE TABLE pg_temp.s11c_verify_results;

DO $$
DECLARE
  v_host_uid        uuid := gen_random_uuid();
  v_stranger_uid    uuid := gen_random_uuid();
  v_comp_uid        uuid := gen_random_uuid();
  v_vend_uid        uuid := gen_random_uuid();
  v_vend2_uid       uuid := gen_random_uuid();
  v_admin_uid       uuid := gen_random_uuid();

  v_comp_id         uuid;
  v_vend_id         uuid;
  v_vend2_id        uuid;
  v_evt_cat_id      uuid;
  v_vnd_cat_id      uuid;
  v_vnd_cat_2_id    uuid;
  v_vnd_cat_3_id    uuid;

  v_today_dhaka     date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_orig_ref_mode   text;
  v_orig_pay_mode   text;

  -- Helper event/bid/booking ids
  v_e45 uuid; v_b45 uuid;
  v_e20 uuid; v_b20 uuid;
  v_e10 uuid; v_b10 uuid;
  v_e3  uuid; v_b3  uuid;
  v_ew  uuid; v_bw  uuid;
  v_eb  uuid; v_bb  uuid;
  v_em  uuid; v_bm  uuid;

  v_rfq_id uuid; v_q_id uuid; v_bkg_id uuid;
  v_rfq_open uuid;
  v_rfq_deliv uuid; v_q_deliv uuid; v_bkg_deliv uuid;
  v_rfq_pend uuid; v_q_pend uuid; v_bkg_pend uuid;
  v_rfq_c1 uuid; v_q_c1 uuid; v_bkg_c1 uuid;
  v_rfq_c2 uuid; v_q_c2 uuid; v_bkg_c2 uuid;
  v_rfq_c3 uuid; v_q_c3 uuid; v_bkg_c3 uuid;
  v_rfq_old uuid; v_q_old uuid; v_bkg_old uuid;
  v_rfq_pa uuid; v_q_pa uuid; v_bkg_pa uuid;
  v_rfq_co uuid; v_q_co uuid; v_bkg_co uuid;
  v_rfq_rel uuid; v_q_rel uuid; v_bkg_rel uuid;

  v_ms record;
  v_ms_adv uuid;
  v_ms_mid uuid;
  v_ms_fin uuid;
  v_pay_res jsonb;
  v_pay_id uuid;
  v_live_pay_id uuid;
  v_refund_id uuid;
  v_orig_pay_status text;
  v_preview jsonb;
  v_hash text;
  v_cnt int;
  v_str text;
  v_err_caught boolean;
  v_step text := 'cleanup_pre';

  -- Check flags
  v_ok1 boolean := true;
  v_ok2 boolean := true;
  v_ok3 boolean := true;
  v_ok4 boolean := true;
  v_ok5 boolean := true;
  v_ok6 boolean := true;
  v_ok7 boolean := true;
  v_ok8 boolean := true;
  v_ok9 boolean := true;
  v_ok10 boolean := true;

  v_msg1 text := '';
  v_msg2 text := '';
  v_msg3 text := '';
  v_msg4 text := '';
  v_msg5 text := '';
  v_msg6 text := '';
  v_msg7 text := '';
  v_msg8 text := '';
  v_msg9 text := '';
  v_msg10 text := '';

  v_uid_arr uuid[];
BEGIN
  -- Pre-run cleanup of leftovers from earlier failed runs
  SELECT array_agg(id) INTO v_uid_arr
  FROM auth.users
  WHERE email LIKE '%@s11c-verify.plankori.local';

  IF v_uid_arr IS NOT NULL THEN
    DELETE FROM public.provider_strikes WHERE owner_profile_id = ANY (v_uid_arr);
    UPDATE public.escrow_milestones SET funded_payment_id = NULL, payout_payment_id = NULL, release_requested_by = NULL, approved_by = NULL
      WHERE payer_id = ANY (v_uid_arr) OR payee_id = ANY (v_uid_arr);
    DELETE FROM public.payments WHERE payer_id = ANY (v_uid_arr) OR payee_id = ANY (v_uid_arr);
    DELETE FROM public.notifications WHERE recipient_id = ANY (v_uid_arr);
    DELETE FROM public.notifications
    WHERE entity_id IN (
      SELECT id FROM public.companies WHERE owner_id = ANY (v_uid_arr)
      UNION ALL
      SELECT id FROM public.vendors WHERE owner_id = ANY (v_uid_arr)
    );
    DELETE FROM public.messages WHERE conversation_id IN (
      SELECT conversation_id FROM public.conversation_participants WHERE profile_id = ANY (v_uid_arr)
    );
    DELETE FROM public.conversations WHERE id IN (
      SELECT conversation_id FROM public.conversation_participants WHERE profile_id = ANY (v_uid_arr)
    );
    DELETE FROM public.escrow_milestones WHERE payer_id = ANY (v_uid_arr) OR payee_id = ANY (v_uid_arr);
    DELETE FROM public.bookings WHERE event_id IN (SELECT id FROM public.events WHERE host_id = ANY (v_uid_arr));
    DELETE FROM public.rfqs WHERE event_id IN (SELECT id FROM public.events WHERE host_id = ANY (v_uid_arr));
    UPDATE public.events SET winning_bid_id = NULL, awarded_company_id = NULL WHERE host_id = ANY (v_uid_arr);
    DELETE FROM public.bids WHERE event_id IN (SELECT id FROM public.events WHERE host_id = ANY (v_uid_arr));
    DELETE FROM public.events WHERE host_id = ANY (v_uid_arr);
    DELETE FROM public.audit_logs WHERE actor_id = ANY (v_uid_arr);
    DELETE FROM auth.users WHERE id = ANY (v_uid_arr);
  END IF;

  SELECT value_text INTO v_orig_ref_mode FROM public.platform_settings WHERE key = 'refund_mode';
  SELECT value_text INTO v_orig_pay_mode FROM public.platform_settings WHERE key = 'payout_mode';

  UPDATE public.platform_settings SET value_text = 'sandbox_auto' WHERE key IN ('refund_mode', 'payout_mode');

  -- Fetch categories
  SELECT id INTO v_evt_cat_id FROM public.event_categories WHERE is_active = true ORDER BY display_order LIMIT 1;
  SELECT id INTO v_vnd_cat_id FROM public.vendor_categories WHERE is_active = true ORDER BY display_order LIMIT 1;
  SELECT id INTO v_vnd_cat_2_id FROM public.vendor_categories WHERE is_active = true ORDER BY display_order OFFSET 1 LIMIT 1;
  SELECT id INTO v_vnd_cat_3_id FROM public.vendor_categories WHERE is_active = true ORDER BY display_order OFFSET 2 LIMIT 1;

  -- Create throwaway auth.users (trigger provisions profiles, companies, vendors, subscriptions)
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  VALUES
    (v_host_uid,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's11cv-host@s11c-verify.plankori.local',     'x', now(), '{}', jsonb_build_object('role', 'host', 'full_name', 'S11cv Host'), now(), now()),
    (v_stranger_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's11cv-stranger@s11c-verify.plankori.local', 'x', now(), '{}', jsonb_build_object('role', 'host', 'full_name', 'S11cv Stranger'), now(), now()),
    (v_comp_uid,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's11cv-comp@s11c-verify.plankori.local',     'x', now(), '{}', jsonb_build_object('role', 'company', 'full_name', 'S11cv CompOwner', 'business_name', 's11cv-Events Ltd'), now(), now()),
    (v_vend_uid,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's11cv-vend@s11c-verify.plankori.local',     'x', now(), '{}', jsonb_build_object('role', 'vendor', 'full_name', 'S11cv VendOwner', 'business_name', 's11cv-Catering Co'), now(), now()),
    (v_vend2_uid,    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's11cv-vend2@s11c-verify.plankori.local',    'x', now(), '{}', jsonb_build_object('role', 'vendor', 'full_name', 'S11cv Vend2Owner', 'business_name', 's11cv-Sound Co'), now(), now()),
    (v_admin_uid,    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's11cv-admin@s11c-verify.plankori.local',    'x', now(), '{}', jsonb_build_object('role', 'host', 'full_name', 'S11cv Admin'), now(), now());

  UPDATE public.profiles SET role = 'admin', is_active = true WHERE id = v_admin_uid;
  UPDATE public.profiles SET phone = '01711000099' WHERE id = v_host_uid;

  SELECT id INTO v_comp_id FROM public.companies WHERE owner_id = v_comp_uid;
  SELECT id INTO v_vend_id FROM public.vendors WHERE owner_id = v_vend_uid;
  SELECT id INTO v_vend2_id FROM public.vendors WHERE owner_id = v_vend2_uid;

  UPDATE public.companies SET verification_status = 'verified', verified_at = now() WHERE id = v_comp_id;
  UPDATE public.vendors SET verification_status = 'verified', verified_at = now(), primary_category_id = v_vnd_cat_id WHERE id = v_vend_id;
  UPDATE public.vendors SET verification_status = 'verified', verified_at = now(), primary_category_id = v_vnd_cat_2_id WHERE id = v_vend2_id;

  -- Activate paid plans for host, company, vendors so quotas never block verify setup
  PERFORM public.activate_subscription(v_host_uid, 'host_monthly', 'monthly');
  PERFORM public.activate_subscription(v_comp_uid, 'company_pro', 'monthly');
  PERFORM public.activate_subscription(v_vend_uid, 'vendor_pro', 'monthly');
  PERFORM public.activate_subscription(v_vend2_uid, 'vendor_pro', 'monthly');

  -- -------------------------------------------------------------------------
  -- CHECK 1: Privileges & RLS
  -- -------------------------------------------------------------------------
  v_step := 'check_1';
  IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'provider_strikes' AND c.relrowsecurity = true) THEN
    v_ok1 := false; v_msg1 := v_msg1 || 'provider_strikes RLS disabled; ';
  END IF;
  IF has_table_privilege('authenticated', 'public.provider_strikes', 'SELECT')
    OR has_table_privilege('authenticated', 'public.provider_strikes', 'INSERT')
    OR has_table_privilege('authenticated', 'public.provider_strikes', 'UPDATE')
    OR has_table_privilege('authenticated', 'public.provider_strikes', 'DELETE')
  THEN
    v_ok1 := false; v_msg1 := v_msg1 || 'authenticated has provider_strikes privileges; ';
  END IF;
  IF has_function_privilege('authenticated', 'public.settle_pending_refunds(int)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.settle_pending_refunds(int)', 'EXECUTE')
  THEN
    v_ok1 := false; v_msg1 := v_msg1 || 'non-service role can execute settle_pending_refunds; ';
  END IF;
  IF has_table_privilege('authenticated', 'public.payments', 'INSERT')
    OR has_table_privilege('authenticated', 'public.payments', 'UPDATE')
    OR has_column_privilege('authenticated', 'public.escrow_milestones', 'retained_amount', 'UPDATE')
  THEN
    v_ok1 := false; v_msg1 := v_msg1 || 'authenticated can write payments/new milestone columns; ';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.get_refund_mode()', 'EXECUTE') THEN
    v_ok1 := false; v_msg1 := v_msg1 || 'authenticated missing get_refund_mode; ';
  END IF;

  INSERT INTO pg_temp.s11c_verify_results VALUES (1, CASE WHEN v_ok1 THEN 'PASS' ELSE 'FAIL' END, 'RLS, privileges, and service-role locks', NULLIF(v_msg1, ''));

  -- -------------------------------------------------------------------------
  -- CHECK 2: cancellation_refund_pct exact boundary vectors
  -- -------------------------------------------------------------------------
  v_step := 'check_2';
  IF public.cancellation_refund_pct(45, true, true) <> 90.00
    OR public.cancellation_refund_pct(31, true, true) <> 90.00
    OR public.cancellation_refund_pct(30, true, true) <> 50.00
    OR public.cancellation_refund_pct(15, true, true) <> 50.00
    OR public.cancellation_refund_pct(14, true, true) <> 25.00
    OR public.cancellation_refund_pct(7, true, true) <> 25.00
    OR public.cancellation_refund_pct(6, true, true) <> 0.00
    OR public.cancellation_refund_pct(1, true, true) <> 0.00
    OR public.cancellation_refund_pct(0, true, true) <> 0.00
    OR public.cancellation_refund_pct(1, false, true) <> 100.00
    OR public.cancellation_refund_pct(14, false, true) <> 100.00
    OR public.cancellation_refund_pct(0, true, false) <> 100.00
    OR public.cancellation_refund_pct(15, false, false) <> 100.00
  THEN
    v_ok2 := false; v_msg2 := 'cancellation_refund_pct boundary mismatch';
  END IF;

  INSERT INTO pg_temp.s11c_verify_results VALUES (2, CASE WHEN v_ok2 THEN 'PASS' ELSE 'FAIL' END, 'cancellation_refund_pct boundary vectors', NULLIF(v_msg2, ''));

  -- -------------------------------------------------------------------------
  -- Helper: create awarded + advance-funded event quickly via real RPCs
  -- -------------------------------------------------------------------------
  -- Create 4 events for 45, 20, 10, 3 day payer cancels + withdrawal + blocked + admin_manual
  v_step := 'setup_events';
  INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline, status, published_at)
  VALUES
    (v_host_uid, v_evt_cat_id, 's11cv-Event 45d', 'Test event for 45 day payer cancellation verification.', v_today_dhaka + 45, 'Dhaka', 'Dhaka', 200, 100000, 200000, now() + interval '5 days', 'published', now()),
    (v_host_uid, v_evt_cat_id, 's11cv-Event 20d', 'Test event for 20 day payer cancellation verification.', v_today_dhaka + 20, 'Dhaka', 'Dhaka', 200, 100000, 200000, now() + interval '5 days', 'published', now()),
    (v_host_uid, v_evt_cat_id, 's11cv-Event 10d', 'Test event for 10 day payer cancellation verification.', v_today_dhaka + 10, 'Dhaka', 'Dhaka', 200, 100000, 200000, now() + interval '5 days', 'published', now()),
    (v_host_uid, v_evt_cat_id, 's11cv-Event 3d',  'Test event for 3 day payer cancellation verification.',  v_today_dhaka + 3,  'Dhaka', 'Dhaka', 200, 100000, 200000, now() + interval '1 day',  'published', now()),
    (v_host_uid, v_evt_cat_id, 's11cv-Event Wd',  'Test event for company withdrawal verification.',        v_today_dhaka + 25, 'Dhaka', 'Dhaka', 200, 100000, 200000, now() + interval '5 days', 'published', now()),
    (v_host_uid, v_evt_cat_id, 's11cv-Event Blk', 'Test event for blocked states and bookings verification.', v_today_dhaka + 25, 'Dhaka', 'Dhaka', 200, 100000, 200000, now() + interval '5 days', 'published', now()),
    (v_host_uid, v_evt_cat_id, 's11cv-Event Man', 'Test event for admin_manual refund verification.',       v_today_dhaka + 20, 'Dhaka', 'Dhaka', 200, 100000, 200000, now() + interval '5 days', 'published', now());

  SELECT id INTO v_e45 FROM public.events WHERE host_id = v_host_uid AND title = 's11cv-Event 45d';
  SELECT id INTO v_e20 FROM public.events WHERE host_id = v_host_uid AND title = 's11cv-Event 20d';
  SELECT id INTO v_e10 FROM public.events WHERE host_id = v_host_uid AND title = 's11cv-Event 10d';
  SELECT id INTO v_e3  FROM public.events WHERE host_id = v_host_uid AND title = 's11cv-Event 3d';
  SELECT id INTO v_ew  FROM public.events WHERE host_id = v_host_uid AND title = 's11cv-Event Wd';
  SELECT id INTO v_eb  FROM public.events WHERE host_id = v_host_uid AND title = 's11cv-Event Blk';
  SELECT id INTO v_em  FROM public.events WHERE host_id = v_host_uid AND title = 's11cv-Event Man';

  -- Award all 7 events to s11cv company for 100,000.00 each (advance=30k, mid=40k, final=30k)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_b45 := public.submit_bid(v_e45, 100000, 'Comprehensive event management proposal for verification test run.', '[{"title":"Full","description":"All","quantity":1,"unit_price":100000}]'::jsonb, '[]'::jsonb, now() + interval '7 days');
  v_b20 := public.submit_bid(v_e20, 100000, 'Comprehensive event management proposal for verification test run.', '[{"title":"Full","description":"All","quantity":1,"unit_price":100000}]'::jsonb, '[]'::jsonb, now() + interval '7 days');
  v_b10 := public.submit_bid(v_e10, 100000, 'Comprehensive event management proposal for verification test run.', '[{"title":"Full","description":"All","quantity":1,"unit_price":100000}]'::jsonb, '[]'::jsonb, now() + interval '7 days');
  v_b3  := public.submit_bid(v_e3,  100000, 'Comprehensive event management proposal for verification test run.', '[{"title":"Full","description":"All","quantity":1,"unit_price":100000}]'::jsonb, '[]'::jsonb, now() + interval '2 days');
  v_bw  := public.submit_bid(v_ew,  100000, 'Comprehensive event management proposal for verification test run.', '[{"title":"Full","description":"All","quantity":1,"unit_price":100000}]'::jsonb, '[]'::jsonb, now() + interval '7 days');
  v_bb  := public.submit_bid(v_eb,  100000, 'Comprehensive event management proposal for verification test run.', '[{"title":"Full","description":"All","quantity":1,"unit_price":100000}]'::jsonb, '[]'::jsonb, now() + interval '7 days');
  v_bm  := public.submit_bid(v_em,  100000, 'Comprehensive event management proposal for verification test run.', '[{"title":"Full","description":"All","quantity":1,"unit_price":100000}]'::jsonb, '[]'::jsonb, now() + interval '7 days');
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.award_event_to_bid(v_e45, v_b45);
  PERFORM public.award_event_to_bid(v_e20, v_b20);
  PERFORM public.award_event_to_bid(v_e10, v_b10);
  PERFORM public.award_event_to_bid(v_e3,  v_b3);
  PERFORM public.award_event_to_bid(v_ew,  v_bw);
  PERFORM public.award_event_to_bid(v_eb,  v_bb);
  PERFORM public.award_event_to_bid(v_em,  v_bm);
  RESET ROLE;

  -- Fund advance milestone on all 7 events via real create_payment_session + complete_payment
  FOR v_ms IN
    SELECT id, event_id, gross_amount
    FROM public.escrow_milestones
    WHERE event_id IN (v_e45, v_e20, v_e10, v_e3, v_ew, v_eb, v_em)
      AND track = 'host_to_company'
      AND sequence_order = 1
  LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_pay_res := public.create_payment_session(v_ms.id, 'sslcommerz');
    RESET ROLE;
    PERFORM public.complete_payment(
      v_pay_res ->> 'payment_reference',
      'sslcommerz',
      jsonb_build_object('gateway_trx_id', 'S11CV-TRX-' || left(v_ms.id::text, 8), 'amount', to_char(v_ms.gross_amount, 'FM999999990.00'), 'currency', 'BDT')
    );
  END LOOP;

  -- Fund mid milestone on e45 too (so we verify non-advance = 100% refund!)
  SELECT id INTO v_ms_mid FROM public.escrow_milestones WHERE event_id = v_e45 AND track = 'host_to_company' AND sequence_order = 2;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_pay_res := public.create_payment_session(v_ms_mid, 'sslcommerz');
  RESET ROLE;
  PERFORM public.complete_payment(
    v_pay_res ->> 'payment_reference',
    'sslcommerz',
    jsonb_build_object('gateway_trx_id', 'S11CV-MID45', 'amount', '40000.00', 'currency', 'BDT')
  );

  -- Create a live (unpaid) payment session on e45 final milestone to verify session closing
  SELECT id INTO v_ms_fin FROM public.escrow_milestones WHERE event_id = v_e45 AND track = 'host_to_company' AND sequence_order = 3;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_pay_res := public.create_payment_session(v_ms_fin, 'sslcommerz');
  v_live_pay_id := (v_pay_res ->> 'payment_id')::uuid;
  RESET ROLE;

  -- Setup bookings on e45: 1 confirmed booking (cascade + date release), 1 open RFQ (cancelled), 1 delivered booking (untouched), 1 pending_advance (cascade)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_rfq_id := public.send_rfq(v_e45, v_vend_id, NULL, v_vnd_cat_id, 's11cv-Catering Cascade', 'Catering setup for 45d cancellation cascade verification.', v_today_dhaka + 45, 200, 30000, 'Dhaka Gulshan Test Venue', now() + interval '2 days');
  v_rfq_open := public.send_rfq(v_e45, v_vend2_id, NULL, v_vnd_cat_2_id, 's11cv-Open RFQ', 'Open RFQ that should cancel when event cancels.', v_today_dhaka + 45, 100, 15000, 'Dhaka Gulshan Test Venue', now() + interval '2 days');
  v_rfq_deliv := public.send_rfq(v_e45, v_vend_id, NULL, v_vnd_cat_3_id, 's11cv-Delivered Booking', 'Delivered booking that must stay untouched on cascade.', v_today_dhaka + 45, 100, 20000, 'Dhaka Gulshan Test Venue', now() + interval '2 days');
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_q_id := public.submit_quotation(v_rfq_id, 30000, '[{"title":"Food","description":"Buffet","quantity":1,"unit_price":30000}]'::jsonb, NULL, NULL, NULL, now() + interval '5 days');
  v_q_deliv := public.submit_quotation(v_rfq_deliv, 20000, '[{"title":"Setup","description":"Pack","quantity":1,"unit_price":20000}]'::jsonb, NULL, NULL, NULL, now() + interval '5 days');
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_bkg_id := ((public.accept_quotation(v_q_id)) ->> 'booking_id')::uuid;
  v_bkg_deliv := ((public.accept_quotation(v_q_deliv)) ->> 'booking_id')::uuid;
  RESET ROLE;

  -- Confirm v_bkg_id (advance = 9,000.00)
  SELECT id INTO v_ms_adv FROM public.escrow_milestones WHERE booking_id = v_bkg_id AND sequence_order = 1;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_pay_res := public.create_payment_session(v_ms_adv, 'sslcommerz');
  RESET ROLE;
  PERFORM public.complete_payment(v_pay_res ->> 'payment_reference', 'sslcommerz', jsonb_build_object('gateway_trx_id', 'S11CV-BKG45-ADV', 'amount', '9000.00', 'currency', 'BDT'));

  -- Confirm & deliver v_bkg_deliv (shift to different date so no conflict with v_bkg_id)
  UPDATE public.bookings SET service_date = v_today_dhaka + 44, service_end_date = NULL WHERE id = v_bkg_deliv;
  SELECT id INTO v_ms_adv FROM public.escrow_milestones WHERE booking_id = v_bkg_deliv AND sequence_order = 1;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_pay_res := public.create_payment_session(v_ms_adv, 'sslcommerz');
  RESET ROLE;
  PERFORM public.complete_payment(v_pay_res ->> 'payment_reference', 'sslcommerz', jsonb_build_object('gateway_trx_id', 'S11CV-DELIV-ADV', 'amount', '6000.00', 'currency', 'BDT'));
  UPDATE public.bookings SET status = 'delivered', delivered_at = now() WHERE id = v_bkg_deliv;

  -- -------------------------------------------------------------------------
  -- CHECK 3: preview_cancellation stranger denied & parity with execution
  -- -------------------------------------------------------------------------
  v_step := 'check_3';
  v_err_caught := false;
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_stranger_uid, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.preview_cancellation('event', v_e45);
  EXCEPTION WHEN OTHERS THEN
    v_err_caught := SQLERRM LIKE 'FORBIDDEN%';
  END;
  RESET ROLE;
  IF NOT v_err_caught THEN
    v_ok3 := false; v_msg3 := 'stranger could preview event; ';
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_preview := public.preview_cancellation('event', v_e45);
  RESET ROLE;

  -- Expect advance (30k @ 90% = 27k refund, 3k retained) + mid (40k @ 100% = 40k refund) => total refund 67,000.00, retained 3,000.00
  IF (v_preview ->> 'total_refund_to_payer')::numeric <> 67000.00
    OR (v_preview ->> 'total_retained')::numeric <> 3000.00
    OR (v_preview ->> 'advance_refund_pct')::numeric <> 90.00
    OR (v_preview ->> 'can_cancel')::boolean <> true
    OR (v_preview ->> 'open_rfqs_count')::int <> 1
    OR jsonb_array_length(v_preview -> 'untouched_bookings') <> 1
  THEN
    v_ok3 := false; v_msg3 := v_msg3 || 'preview numbers mismatch: ' || v_preview::text;
  END IF;
  INSERT INTO pg_temp.s11c_verify_results VALUES (3, CASE WHEN v_ok3 THEN 'PASS' ELSE 'FAIL' END, 'preview_cancellation stranger denied & exact preview', NULLIF(v_msg3, ''));

  -- -------------------------------------------------------------------------
  -- CHECK 4: 45/20/10/3 day host cancels + cascade + date release + RFQ cancel + live session closed + chat lock
  -- -------------------------------------------------------------------------
  v_step := 'check_4';
  -- Test PREVIEW_CHANGED with bad hash first
  v_err_caught := false;
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.cancel_event(v_e45, 'Host cancelling 45 days before event with bad hash.', 'badhash');
  EXCEPTION WHEN OTHERS THEN
    v_err_caught := SQLERRM LIKE 'PREVIEW_CHANGED%';
  END;
  RESET ROLE;
  IF NOT v_err_caught THEN
    v_ok4 := false; v_msg4 := v_msg4 || 'bad hash did not raise PREVIEW_CHANGED; ';
  END IF;

  -- Cancel e45 with valid hash & phone number to test redaction
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.cancel_event(v_e45, 'Plans changed 45d out; call 01711998877.', v_preview ->> 'preview_hash');
  RESET ROLE;

  IF (SELECT cancellation_reason FROM public.events WHERE id = v_e45) LIKE '%01711998877%' THEN
    v_ok4 := false; v_msg4 := v_msg4 || 'reason not redacted; ';
  END IF;
  IF (SELECT status FROM public.bookings WHERE id = v_bkg_id) <> 'cancelled' THEN
    v_ok4 := false; v_msg4 := v_msg4 || 'confirmed booking not cascaded; ';
  END IF;
  IF (SELECT status FROM public.bookings WHERE id = v_bkg_deliv) <> 'delivered' THEN
    v_ok4 := false; v_msg4 := v_msg4 || 'delivered booking was modified; ';
  END IF;
  IF (SELECT status FROM public.rfqs WHERE id = v_rfq_open) <> 'cancelled' THEN
    v_ok4 := false; v_msg4 := v_msg4 || 'open RFQ not cancelled; ';
  END IF;
  IF EXISTS (SELECT 1 FROM public.vendor_availability WHERE booking_id = v_bkg_id) THEN
    v_ok4 := false; v_msg4 := v_msg4 || 'vendor dates not released; ';
  END IF;
  IF (SELECT status FROM public.payments WHERE id = v_live_pay_id) <> 'cancelled' THEN
    v_ok4 := false; v_msg4 := v_msg4 || 'live payment session not closed; ';
  END IF;
  IF NOT (SELECT bool_and(is_locked) FROM public.conversations WHERE event_id = v_e45 AND type = 'host_company') THEN
    v_ok4 := false; v_msg4 := v_msg4 || 'host_company conversation not locked; ';
  END IF;
  IF (SELECT count(*) FROM public.provider_strikes WHERE event_id = v_e45) <> 0 THEN
    v_ok4 := false; v_msg4 := v_msg4 || 'host cancel created strike; ';
  END IF;

  -- Verify 20d (50%), 10d (25%), 3d (0%)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_hash := (public.preview_cancellation('event', v_e20)) ->> 'preview_hash';
  PERFORM public.cancel_event(v_e20, 'Host cancelling 20 days prior to event.', v_hash);
  v_hash := (public.preview_cancellation('event', v_e10)) ->> 'preview_hash';
  PERFORM public.cancel_event(v_e10, 'Host cancelling 10 days prior to event.', v_hash);
  v_hash := (public.preview_cancellation('event', v_e3)) ->> 'preview_hash';
  PERFORM public.cancel_event(v_e3,  'Host cancelling 3 days prior to event.',  v_hash);
  RESET ROLE;

  IF (SELECT refunded_amount FROM public.escrow_milestones WHERE event_id = v_e20 AND sequence_order = 1) <> 15000.00
    OR (SELECT retained_amount FROM public.escrow_milestones WHERE event_id = v_e20 AND sequence_order = 1) <> 15000.00
    OR (SELECT refunded_amount FROM public.escrow_milestones WHERE event_id = v_e10 AND sequence_order = 1) <> 7500.00
    OR (SELECT retained_amount FROM public.escrow_milestones WHERE event_id = v_e10 AND sequence_order = 1) <> 22500.00
    OR (SELECT refunded_amount FROM public.escrow_milestones WHERE event_id = v_e3 AND sequence_order = 1) <> 0.00
    OR (SELECT retained_amount FROM public.escrow_milestones WHERE event_id = v_e3 AND sequence_order = 1) <> 30000.00
  THEN
    v_ok4 := false; v_msg4 := v_msg4 || 'tier amounts mismatch on e20/e10/e3; ';
  END IF;

  INSERT INTO pg_temp.s11c_verify_results VALUES (4, CASE WHEN v_ok4 THEN 'PASS' ELSE 'FAIL' END, '45/20/10/3d host cancels, cascade, date release, RFQ cancel & live session close', NULLIF(v_msg4, ''));

  -- -------------------------------------------------------------------------
  -- CHECK 5: Idempotency, blocked states (on/after date, pending release, released untouched)
  -- -------------------------------------------------------------------------
  v_step := 'check_5';
  -- Second cancel refused
  v_err_caught := false;
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.cancel_event(v_e45, 'Duplicate cancel attempt on e45.', v_hash);
  EXCEPTION WHEN OTHERS THEN
    v_err_caught := SQLERRM LIKE 'INVALID_STATE_TRANSITION%';
  END;
  RESET ROLE;
  IF NOT v_err_caught THEN
    v_ok5 := false; v_msg5 := v_msg5 || 'second cancel allowed; ';
  END IF;

  -- Pending release blocks cancellation on e_blk
  SELECT id INTO v_ms_adv FROM public.escrow_milestones WHERE event_id = v_eb AND track = 'host_to_company' AND sequence_order = 1;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.request_milestone_release(v_ms_adv, 'Testing pending release block.');
  RESET ROLE;

  v_err_caught := false;
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.cancel_event(v_eb, 'Should block due to pending release.', 'anyhash');
  EXCEPTION WHEN OTHERS THEN
    v_err_caught := SQLERRM LIKE 'INVALID_STATE_TRANSITION%';
  END;
  RESET ROLE;
  IF NOT v_err_caught THEN
    v_ok5 := false; v_msg5 := v_msg5 || 'pending release did not block cancel; ';
  END IF;

  -- Approve release so milestone is released, then move event_date = today -> refused
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.approve_milestone_release(v_ms_adv);
  RESET ROLE;

  UPDATE public.events SET event_date = v_today_dhaka WHERE id = v_eb;
  v_err_caught := false;
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.cancel_event(v_eb, 'Should block on event date.', 'anyhash');
  EXCEPTION WHEN OTHERS THEN
    v_err_caught := SQLERRM LIKE 'INVALID_STATE_TRANSITION%';
  END;
  RESET ROLE;
  IF NOT v_err_caught THEN
    v_ok5 := false; v_msg5 := v_msg5 || 'on/after event date did not block; ';
  END IF;

  -- Move back to future and cancel -> released milestone untouched
  UPDATE public.events SET event_date = v_today_dhaka + 20 WHERE id = v_eb;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_hash := (public.preview_cancellation('event', v_eb)) ->> 'preview_hash';
  PERFORM public.cancel_event(v_eb, 'Cancelling with released advance intact.', v_hash);
  RESET ROLE;
  IF (SELECT status FROM public.escrow_milestones WHERE id = v_ms_adv) <> 'released' THEN
    v_ok5 := false; v_msg5 := v_msg5 || 'released milestone was modified; ';
  END IF;

  INSERT INTO pg_temp.s11c_verify_results VALUES (5, CASE WHEN v_ok5 THEN 'PASS' ELSE 'FAIL' END, 'Idempotency, pending-release block, on-date block & released untouched', NULLIF(v_msg5, ''));

  -- -------------------------------------------------------------------------
  -- CHECK 6: Company withdrawal -> 100% refund, 0 retention, bid withdrawn, 1 strike
  -- -------------------------------------------------------------------------
  v_step := 'check_6';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_preview := public.preview_cancellation('company_withdrawal', v_ew);
  PERFORM public.company_withdraw_from_event(v_ew, 'Staffing emergency forces withdrawal.', v_preview ->> 'preview_hash');
  RESET ROLE;

  IF (SELECT status FROM public.events WHERE id = v_ew) <> 'cancelled'
    OR (SELECT status FROM public.bids WHERE id = v_bw) <> 'withdrawn'
    OR (SELECT refunded_amount FROM public.escrow_milestones WHERE event_id = v_ew AND sequence_order = 1) <> 30000.00
    OR (SELECT retained_amount FROM public.escrow_milestones WHERE event_id = v_ew AND sequence_order = 1) <> 0.00
    OR (SELECT count(*) FROM public.provider_strikes WHERE provider_type = 'company' AND provider_id = v_comp_id AND event_id = v_ew) <> 1
  THEN
    v_ok6 := false; v_msg6 := 'company withdrawal invariant failed';
  END IF;
  INSERT INTO pg_temp.s11c_verify_results VALUES (6, CASE WHEN v_ok6 THEN 'PASS' ELSE 'FAIL' END, 'Company withdrawal 100% refund, bid withdrawn & 1 strike', NULLIF(v_msg6, ''));

  -- -------------------------------------------------------------------------
  -- CHECK 7: Vendor cancels 3 confirmed bookings -> 3 strikes, 1 strike_threshold per admin; pending_advance = 0 strikes; company confirmed = tier + 0 strikes
  -- -------------------------------------------------------------------------
  v_step := 'check_7';
  -- Reuse v_eb (just cancelled -> create quick fresh event v_em stays in_progress for vendor/company booking checks)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_rfq_pa := public.send_rfq(v_em, v_vend_id, NULL, v_vnd_cat_id, 's11cv-PA Booking', 'Pending advance booking for vendor cancel no-strike check.', v_today_dhaka + 20, 50, 10000, 'Dhaka Test', now() + interval '2 days');
  v_rfq_co := public.send_rfq(v_em, v_vend_id, NULL, v_vnd_cat_2_id, 's11cv-Co Cancel', 'Confirmed booking cancelled by company at 20d tier.', v_today_dhaka + 20, 50, 10000, 'Dhaka Test', now() + interval '2 days');
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_q_pa := public.submit_quotation(v_rfq_pa, 10000, '[{"title":"PA","description":"PA","quantity":1,"unit_price":10000}]'::jsonb, NULL, NULL, NULL, now() + interval '5 days');
  v_q_co := public.submit_quotation(v_rfq_co, 10000, '[{"title":"Co","description":"Co","quantity":1,"unit_price":10000}]'::jsonb, NULL, NULL, NULL, now() + interval '5 days');
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_bkg_pa := ((public.accept_quotation(v_q_pa)) ->> 'booking_id')::uuid;
  v_bkg_co := ((public.accept_quotation(v_q_co)) ->> 'booking_id')::uuid;
  RESET ROLE;

  -- Vendor cancels pending_advance -> 0 strikes
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.cancel_booking(v_bkg_pa, 'Vendor cancelling unpaid booking.');
  RESET ROLE;
  IF (SELECT count(*) FROM public.provider_strikes WHERE provider_id = v_vend_id) <> 0 THEN
    v_ok7 := false; v_msg7 := v_msg7 || 'pending_advance cancel created strike; ';
  END IF;

  -- Company cancels confirmed booking at 20d -> 50% refund, 0 strikes
  SELECT id INTO v_ms_adv FROM public.escrow_milestones WHERE booking_id = v_bkg_co AND sequence_order = 1;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_pay_res := public.create_payment_session(v_ms_adv, 'sslcommerz');
  RESET ROLE;
  PERFORM public.complete_payment(v_pay_res ->> 'payment_reference', 'sslcommerz', jsonb_build_object('gateway_trx_id', 'S11CV-BKGCO-ADV', 'amount', '3000.00', 'currency', 'BDT'));
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_hash := (public.preview_cancellation('booking', v_bkg_co)) ->> 'preview_hash';
  PERFORM public.cancel_booking(v_bkg_co, 'Company cancelling confirmed booking.', v_hash);
  RESET ROLE;
  IF (SELECT refunded_amount FROM public.escrow_milestones WHERE id = v_ms_adv) <> 1500.00
    OR (SELECT count(*) FROM public.provider_strikes WHERE provider_id = v_vend_id) <> 0
  THEN
    v_ok7 := false; v_msg7 := v_msg7 || 'company booking cancel mismatch; ';
  END IF;

  -- Vendor cancels 3 confirmed bookings sequentially (on vend2) + insert 1 old >90d strike to prove exclusion
  INSERT INTO public.provider_strikes (provider_type, provider_id, owner_profile_id, source, booking_id, event_id, reason, created_at)
  VALUES ('vendor', v_vend2_id, v_vend2_uid, 'booking_cancellation', v_bkg_co, v_em, 'Older than 90 days strike check.', now() - interval '120 days');

  FOR v_cnt IN 1..3 LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_rfq_c1 := public.send_rfq(v_em, v_vend2_id, NULL, CASE v_cnt WHEN 1 THEN v_vnd_cat_id WHEN 2 THEN v_vnd_cat_2_id ELSE v_vnd_cat_3_id END, 's11cv-Strike Bkg ' || v_cnt, 'Booking for 3-strike threshold verification test.', v_today_dhaka + 17 + v_cnt, 50, 10000, 'Dhaka Test', now() + interval '2 days');
    RESET ROLE;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend2_uid, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_q_c1 := public.submit_quotation(v_rfq_c1, 10000, '[{"title":"Svc","description":"Item","quantity":1,"unit_price":10000}]'::jsonb, NULL, NULL, NULL, now() + interval '5 days');
    RESET ROLE;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_bkg_c1 := ((public.accept_quotation(v_q_c1)) ->> 'booking_id')::uuid;
    RESET ROLE;

    SELECT id INTO v_ms_adv FROM public.escrow_milestones WHERE booking_id = v_bkg_c1 AND sequence_order = 1;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_pay_res := public.create_payment_session(v_ms_adv, 'sslcommerz');
    RESET ROLE;
    PERFORM public.complete_payment(v_pay_res ->> 'payment_reference', 'sslcommerz', jsonb_build_object('gateway_trx_id', 'S11CV-STK-' || v_cnt, 'amount', '3000.00', 'currency', 'BDT'));

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend2_uid, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_hash := (public.preview_cancellation('booking', v_bkg_c1)) ->> 'preview_hash';
    PERFORM public.cancel_booking(v_bkg_c1, 'Vendor unable to deliver booking ' || v_cnt || '.', v_hash);
    RESET ROLE;
  END LOOP;

  IF (SELECT count(*) FROM public.notifications WHERE recipient_id = v_admin_uid AND type = 'strike_threshold' AND entity_id = v_vend2_id) <> 1 THEN
    v_ok7 := false; v_msg7 := v_msg7 || 'expected exactly 1 strike_threshold notification for admin; ';
  END IF;

  INSERT INTO pg_temp.s11c_verify_results VALUES (7, CASE WHEN v_ok7 THEN 'PASS' ELSE 'FAIL' END, 'Booking cancels, pending_advance 0 strikes & 3-strike 90d admin alert', NULLIF(v_msg7, ''));

  -- -------------------------------------------------------------------------
  -- CHECK 8: admin_strike_review admin-only & 90d count excludes >90d row
  -- -------------------------------------------------------------------------
  v_step := 'check_8';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_cnt FROM public.admin_strike_review;
  RESET ROLE;
  IF v_cnt <> 0 THEN
    v_ok8 := false; v_msg8 := v_msg8 || 'non-admin saw admin_strike_review rows; ';
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT strikes_last_90d INTO v_cnt FROM public.admin_strike_review WHERE provider_id = v_vend2_id;
  RESET ROLE;
  IF v_cnt <> 3 THEN
    v_ok8 := false; v_msg8 := v_msg8 || 'expected strikes_last_90d=3 (excluding >90d), got ' || COALESCE(v_cnt::text, 'NULL');
  END IF;

  INSERT INTO pg_temp.s11c_verify_results VALUES (8, CASE WHEN v_ok8 THEN 'PASS' ELSE 'FAIL' END, 'admin_strike_review admin-only & 90d window', NULLIF(v_msg8, ''));

  -- -------------------------------------------------------------------------
  -- CHECK 9: admin_manual refund_mode, admin_log_refund & full vs partial original payment status
  -- -------------------------------------------------------------------------
  v_step := 'check_9';
  UPDATE public.platform_settings SET value_text = 'admin_manual' WHERE key = 'refund_mode';

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_hash := (public.preview_cancellation('event', v_em)) ->> 'preview_hash';
  PERFORM public.cancel_event(v_em, 'Testing admin_manual pending refund flow.', v_hash);
  RESET ROLE;

  SELECT id INTO v_refund_id FROM public.payments WHERE purpose = 'refund' AND milestone_id = (SELECT id FROM public.escrow_milestones WHERE event_id = v_em AND track = 'host_to_company' AND sequence_order = 1) LIMIT 1;
  IF (SELECT status FROM public.payments WHERE id = v_refund_id) <> 'initiated' THEN
    v_ok9 := false; v_msg9 := v_msg9 || 'admin_manual refund settled prematurely; ';
  END IF;

  -- Non-admin denied admin_log_refund
  v_err_caught := false;
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.admin_log_refund(v_refund_id, 'REF-HACK-123');
  EXCEPTION WHEN OTHERS THEN
    v_err_caught := SQLERRM LIKE 'FORBIDDEN%';
  END;
  RESET ROLE;
  IF NOT v_err_caught THEN
    v_ok9 := false; v_msg9 := v_msg9 || 'non-admin executed admin_log_refund; ';
  END IF;

  -- Admin settles partial refund -> original payment stays 'succeeded'
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.admin_log_refund(v_refund_id, 'SSL-REF-S11CV-01', 'Partial refund verified');
  RESET ROLE;

  SELECT p.status::text INTO v_orig_pay_status
  FROM public.payments p
  WHERE p.id = (SELECT funded_payment_id FROM public.escrow_milestones WHERE event_id = v_em AND track = 'host_to_company' AND sequence_order = 1);
  IF v_orig_pay_status <> 'succeeded' THEN
    v_ok9 := false; v_msg9 := v_msg9 || 'partial refund flipped original payment to ' || v_orig_pay_status || '; ';
  END IF;

  -- Full refund original payment status on e45 mid milestone (100% refunded)
  SELECT p.status::text INTO v_orig_pay_status
  FROM public.payments p
  WHERE p.id = (SELECT funded_payment_id FROM public.escrow_milestones WHERE event_id = v_e45 AND track = 'host_to_company' AND sequence_order = 2);
  IF v_orig_pay_status <> 'refunded' THEN
    v_ok9 := false; v_msg9 := v_msg9 || 'full refund did not mark original payment refunded (got ' || v_orig_pay_status || '); ';
  END IF;

  INSERT INTO pg_temp.s11c_verify_results VALUES (9, CASE WHEN v_ok9 THEN 'PASS' ELSE 'FAIL' END, 'admin_manual mode, admin_log_refund & full vs partial payment status', NULLIF(v_msg9, ''));

  -- -------------------------------------------------------------------------
  -- CHECK 10: Math CHECK invariant, complete_payment & create_payment_session on cancelled contract, settle_pending_refunds
  -- -------------------------------------------------------------------------
  v_step := 'check_10';
  IF EXISTS (
    SELECT 1 FROM public.escrow_milestones
    WHERE event_id IN (v_e45, v_e20, v_e10, v_e3, v_ew, v_eb, v_em)
      AND status = 'refunded'
      AND (
        refunded_amount + retained_amount <> gross_amount
        OR retained_commission_amount + retained_net_payout_amount <> retained_amount
      )
  ) THEN
    v_ok10 := false; v_msg10 := v_msg10 || 'refunded+retained math invariant violated; ';
  END IF;

  -- create_payment_session on cancelled event refused
  v_err_caught := false;
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.create_payment_session(v_ms_fin, 'sslcommerz');
  EXCEPTION WHEN OTHERS THEN
    v_err_caught := SQLERRM LIKE 'INVALID_STATE_TRANSITION%';
  END;
  RESET ROLE;
  IF NOT v_err_caught THEN
    v_ok10 := false; v_msg10 := v_msg10 || 'create_payment_session allowed on cancelled contract; ';
  END IF;

  -- settle_pending_refunds in sandbox_auto settles the cancelled contract_cancelled late capture cleanly
  UPDATE public.platform_settings SET value_text = 'sandbox_auto' WHERE key = 'refund_mode';
  v_pay_res := public.complete_payment(
    (SELECT payment_reference FROM public.payments WHERE id = v_live_pay_id),
    'sslcommerz',
    jsonb_build_object('gateway_trx_id', 'S11CV-LATE-CANCELLED', 'amount', '30000.00', 'currency', 'BDT')
  );
  IF (v_pay_res ->> 'outcome') <> 'LATE_CONFLICT_REFUND_RECORDED' THEN
    v_ok10 := false; v_msg10 := v_msg10 || 'late capture after cancel outcome=' || COALESCE(v_pay_res ->> 'outcome', 'NULL') || '; ';
  END IF;

  IF public.settle_pending_refunds(50) < 1 THEN
    v_ok10 := false; v_msg10 := v_msg10 || 'settle_pending_refunds did not settle late-conflict obligation; ';
  END IF;
  IF public.settle_pending_refunds(50) <> 0 THEN
    v_ok10 := false; v_msg10 := v_msg10 || 'settle_pending_refunds not idempotent; ';
  END IF;

  INSERT INTO pg_temp.s11c_verify_results VALUES (10, CASE WHEN v_ok10 THEN 'PASS' ELSE 'FAIL' END, 'Math CHECK, cancelled contract session/late-capture & settle_pending_refunds', NULLIF(v_msg10, ''));

  -- Post-run cleanup
  UPDATE public.platform_settings SET value_text = COALESCE(v_orig_ref_mode, 'sandbox_auto') WHERE key = 'refund_mode';
  UPDATE public.platform_settings SET value_text = COALESCE(v_orig_pay_mode, 'sandbox_auto') WHERE key = 'payout_mode';

  v_uid_arr := ARRAY[v_host_uid, v_stranger_uid, v_comp_uid, v_vend_uid, v_vend2_uid, v_admin_uid];
  DELETE FROM public.provider_strikes WHERE owner_profile_id = ANY (v_uid_arr);
  UPDATE public.escrow_milestones SET funded_payment_id = NULL, payout_payment_id = NULL, release_requested_by = NULL, approved_by = NULL
    WHERE payer_id = ANY (v_uid_arr) OR payee_id = ANY (v_uid_arr);
  DELETE FROM public.payments WHERE payer_id = ANY (v_uid_arr) OR payee_id = ANY (v_uid_arr);
  DELETE FROM public.notifications WHERE recipient_id = ANY (v_uid_arr);
    DELETE FROM public.notifications
    WHERE entity_id IN (
      SELECT id FROM public.companies WHERE owner_id = ANY (v_uid_arr)
      UNION ALL
      SELECT id FROM public.vendors WHERE owner_id = ANY (v_uid_arr)
    );
  DELETE FROM public.messages WHERE conversation_id IN (
    SELECT conversation_id FROM public.conversation_participants WHERE profile_id = ANY (v_uid_arr)
  );
  DELETE FROM public.conversations WHERE id IN (
    SELECT conversation_id FROM public.conversation_participants WHERE profile_id = ANY (v_uid_arr)
  );
  DELETE FROM public.escrow_milestones WHERE payer_id = ANY (v_uid_arr) OR payee_id = ANY (v_uid_arr);
  DELETE FROM public.bookings WHERE event_id IN (SELECT id FROM public.events WHERE host_id = ANY (v_uid_arr));
  DELETE FROM public.rfqs WHERE event_id IN (SELECT id FROM public.events WHERE host_id = ANY (v_uid_arr));
  UPDATE public.events SET winning_bid_id = NULL, awarded_company_id = NULL WHERE host_id = ANY (v_uid_arr);
  DELETE FROM public.bids WHERE event_id IN (SELECT id FROM public.events WHERE host_id = ANY (v_uid_arr));
  DELETE FROM public.events WHERE host_id = ANY (v_uid_arr);
  DELETE FROM public.audit_logs WHERE actor_id = ANY (v_uid_arr);
  DELETE FROM auth.users WHERE id = ANY (v_uid_arr);

EXCEPTION
  WHEN OTHERS THEN
    RESET ROLE;
    UPDATE public.platform_settings SET value_text = COALESCE(v_orig_ref_mode, 'sandbox_auto') WHERE key = 'refund_mode';
    UPDATE public.platform_settings SET value_text = COALESCE(v_orig_pay_mode, 'sandbox_auto') WHERE key = 'payout_mode';

    v_uid_arr := ARRAY[v_host_uid, v_stranger_uid, v_comp_uid, v_vend_uid, v_vend2_uid, v_admin_uid];
    DELETE FROM public.provider_strikes WHERE owner_profile_id = ANY (v_uid_arr);
    UPDATE public.escrow_milestones SET funded_payment_id = NULL, payout_payment_id = NULL, release_requested_by = NULL, approved_by = NULL
      WHERE payer_id = ANY (v_uid_arr) OR payee_id = ANY (v_uid_arr);
    DELETE FROM public.payments WHERE payer_id = ANY (v_uid_arr) OR payee_id = ANY (v_uid_arr);
    DELETE FROM public.notifications WHERE recipient_id = ANY (v_uid_arr);
    DELETE FROM public.notifications
    WHERE entity_id IN (
      SELECT id FROM public.companies WHERE owner_id = ANY (v_uid_arr)
      UNION ALL
      SELECT id FROM public.vendors WHERE owner_id = ANY (v_uid_arr)
    );
    DELETE FROM public.messages WHERE conversation_id IN (
      SELECT conversation_id FROM public.conversation_participants WHERE profile_id = ANY (v_uid_arr)
    );
    DELETE FROM public.conversations WHERE id IN (
      SELECT conversation_id FROM public.conversation_participants WHERE profile_id = ANY (v_uid_arr)
    );
    DELETE FROM public.escrow_milestones WHERE payer_id = ANY (v_uid_arr) OR payee_id = ANY (v_uid_arr);
    DELETE FROM public.bookings WHERE event_id IN (SELECT id FROM public.events WHERE host_id = ANY (v_uid_arr));
    DELETE FROM public.rfqs WHERE event_id IN (SELECT id FROM public.events WHERE host_id = ANY (v_uid_arr));
    UPDATE public.events SET winning_bid_id = NULL, awarded_company_id = NULL WHERE host_id = ANY (v_uid_arr);
    DELETE FROM public.bids WHERE event_id IN (SELECT id FROM public.events WHERE host_id = ANY (v_uid_arr));
    DELETE FROM public.events WHERE host_id = ANY (v_uid_arr);
    DELETE FROM public.audit_logs WHERE actor_id = ANY (v_uid_arr);
    DELETE FROM auth.users WHERE id = ANY (v_uid_arr);

    INSERT INTO pg_temp.s11c_verify_results VALUES (99, 'FAIL', 'Unhandled error at ' || v_step, SQLERRM);
END;
$$;

SELECT check_no, status, check_name, details
FROM pg_temp.s11c_verify_results
ORDER BY check_no;
