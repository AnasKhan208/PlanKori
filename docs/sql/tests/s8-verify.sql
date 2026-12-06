-- ============================================================================
-- PlanKori — Slice S8 SQL Verification Script (Pasteable in Supabase SQL Editor)
-- File: docs/sql/tests/s8-verify.sql
-- Purpose: Verifies D1..D7, S8 schema/views/grants/RLS, date locking & release,
--          overwriting tentative/blocked rows, booking lifecycle transitions,
--          D5 guard trigger fix, event completion sign-off, and checklist RPCs.
-- Cleanup: Runs marker-based cleanup before start AND after execution (even if
--          an unexpected exception or assertion failure occurs).
-- ============================================================================

CREATE TEMP TABLE IF NOT EXISTS pg_temp.s8_verify_results (
  check_no   int PRIMARY KEY,
  status     text NOT NULL,
  check_name text NOT NULL,
  details    text
);
TRUNCATE TABLE pg_temp.s8_verify_results;

DO $$
DECLARE
  v_host_uid        uuid := gen_random_uuid();
  v_other_host_uid  uuid := gen_random_uuid();
  v_comp_win_uid    uuid := gen_random_uuid();
  v_comp_oth_uid    uuid := gen_random_uuid();
  v_vend_a_uid      uuid := gen_random_uuid();
  v_vend_b_uid      uuid := gen_random_uuid();

  v_comp_win_id     uuid;
  v_comp_oth_id     uuid;
  v_vend_a_id       uuid;
  v_vend_b_id       uuid;
  v_evt_cat_id      uuid;
  v_cat_catering    uuid;
  v_cat_decor       uuid;
  v_svc_a_id        uuid;
  v_svc_b_id        uuid;

  v_evt_inprog_id   uuid;
  v_evt_future_id   uuid;
  v_evt_other_id    uuid;

  v_rfq_a1_id       uuid;
  v_q_a1_id         uuid;
  v_bkg_a1_id       uuid;

  v_rfq_a2_id       uuid;
  v_q_a2_id         uuid;
  v_bkg_a2_id       uuid;

  v_rfq_b1_id       uuid;
  v_q_b1_id         uuid;
  v_bkg_b1_id       uuid;

  v_rfq_can_id      uuid;
  v_q_can_id        uuid;
  v_bkg_can_id      uuid;

  v_rfq_early_id    uuid;
  v_q_early_id      uuid;
  v_bkg_early_id    uuid;

  v_rfq_fut_can_id  uuid;
  v_q_fut_can_id    uuid;
  v_bkg_fut_can_id  uuid;

  v_today_dhaka     date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_d1              date := ((now() AT TIME ZONE 'Asia/Dhaka')::date + 20);
  v_d2              date := ((now() AT TIME ZONE 'Asia/Dhaka')::date + 21);
  v_d_conflict      date := ((now() AT TIME ZONE 'Asia/Dhaka')::date + 22);
  v_d_early         date := ((now() AT TIME ZONE 'Asia/Dhaka')::date + 5);
  v_d_past          date := ((now() AT TIME ZONE 'Asia/Dhaka')::date - 2);

  -- Check 1: D1 table privileges & schema
  v_c1_rls          boolean := false;
  v_c1_priv_ok      boolean := false;
  v_c1_cols_ok      boolean := false;
  v_c1_ins_blk      boolean := false;
  v_c1_upd_blk      boolean := false;
  v_c1_del_blk      boolean := false;

  -- Check 2: D2 base table RLS & masked views
  v_task_vis_id     uuid;
  v_task_hid_id     uuid;
  v_task_can_id     uuid;
  v_c2_host_base    int := 99;
  v_c2_comp_win     int := 0;
  v_c2_comp_oth     int := 99;
  v_c2_vend_a       int := 0;
  v_c2_vend_b_vis   int := 0;
  v_c2_vend_b_oth   int := 99;
  v_c2_host_vis     int := 0;
  v_c2_other_h_vis  int := 99;
  v_c2_anon_blk     boolean := false;
  v_c2_view_cols    boolean := false;
  v_c2_bkg_st_cnt   int := 0;

  -- Check 3: D4 confirm_booking / release_booking_dates privileges & atomic locking
  v_c3_auth_conf_blk boolean := false;
  v_c3_auth_rel_blk  boolean := false;
  v_c3_conf_res      public.booking_status;
  v_c3_idem_res      public.booking_status;
  v_c3_locked_cnt    int := 0;
  v_c3_notes_cleared boolean := false;
  v_c3_unavail_blk   boolean := false;
  v_c3_no_partial    boolean := false;
  v_c3_vend_lk_blk   boolean := false;
  v_c3_rel_cnt       int := 0;
  v_c3_after_rel_cnt int := 99;

  -- Check 4: D3 booking lifecycle & delivery_note redaction & disputed block
  v_c4_early_blk     boolean := false;
  v_c4_start_ok      boolean := false;
  v_c4_deliv_ok      boolean := false;
  v_c4_redacted_ok   boolean := false;
  v_c4_dispute_blk   boolean := false;
  v_c4_comp_ok       boolean := false;
  v_c4_cnt_inc       boolean := false;
  v_vend_b_cnt_pre   int := 0;
  v_vend_b_cnt_post  int := 0;
  v_ms_t2_id         uuid;

  -- Check 5: D3 cancel_booking & S11 funded cancellation guard
  v_c5_pend_can_ok   boolean := false;
  v_c5_ms_cancelled  boolean := false;
  v_c5_audit_ok      boolean := false;
  v_c5_reason_red    boolean := false;
  v_c5_conf_can_blk  boolean := false;

  -- Check 6: D5 guard triggers still block client writes while allowing RPCs
  v_c6_prof_blk      boolean := false;
  v_c6_comp_cnt_blk  boolean := false;
  v_c6_comp_rat_blk  boolean := false;
  v_c6_comp_ver_blk  boolean := false;
  v_c6_vend_cnt_blk  boolean := false;
  v_c6_vend_rat_blk  boolean := false;
  v_c6_vend_ver_blk  boolean := false;

  -- Check 7: D6 event completion sign-off
  v_c7_fut_blk       boolean := false;
  v_c7_open_bkg_blk  boolean := false;
  v_c7_early_conf    boolean := false;
  v_c7_ready_ok      boolean := false;
  v_c7_comp_ok       boolean := false;
  v_c7_cnt_inc       boolean := false;
  v_comp_cnt_pre     int := 0;
  v_comp_cnt_post    int := 0;

  -- Check 8: D7 checklist RPC bounds, 100-cap, redaction & reorder
  v_c8_nonwin_blk    boolean := false;
  v_c8_can_bkg_blk   boolean := false;
  v_c8_for_bkg_blk   boolean := false;
  v_c8_bad_asgn_blk  boolean := false;
  v_c8_redact_ok     boolean := false;
  v_c8_cap100_blk    boolean := false;
  v_c8_vend_can_blk  boolean := false;
  v_c8_vend_for_blk  boolean := false;
  v_c8_vend_done_ok  boolean := false;
  v_c8_reord_for_blk boolean := false;
  v_c8_reord_ok      boolean := false;
  v_tmp_task_id      uuid;
  i                  int;
  v_rec              record;
BEGIN
  -- --------------------------------------------------------------------------
  -- PRE-CLEANUP: Remove any leftovers from previous aborted runs (by markers)
  -- --------------------------------------------------------------------------
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);

  DELETE FROM public.event_tasks
  WHERE event_id IN (
    SELECT e.id FROM public.events e
    LEFT JOIN auth.users u ON u.id = e.host_id
    WHERE u.email LIKE '%@s8-verify.plankori.local' OR e.title LIKE 's8v-%'
  )
  OR booking_id IN (
    SELECT b.id FROM public.bookings b
    WHERE b.booking_reference LIKE 'BK-S8V-%' OR b.booking_reference LIKE 'BK-S8VER-%'
  );

  DELETE FROM public.escrow_milestones
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s8-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s8-verify.plankori.local')
     OR booking_id IN (SELECT id FROM public.bookings WHERE booking_reference LIKE 'BK-S8V-%' OR booking_reference LIKE 'BK-S8VER-%')
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's8v-%');

  DELETE FROM public.vendor_availability
  WHERE vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s8-verify.plankori.local')
     OR booking_id IN (SELECT id FROM public.bookings WHERE booking_reference LIKE 'BK-S8V-%' OR booking_reference LIKE 'BK-S8VER-%');

  DELETE FROM public.bookings
  WHERE booking_reference LIKE 'BK-S8V-%'
     OR booking_reference LIKE 'BK-S8VER-%'
     OR company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s8-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s8-verify.plankori.local');

  DELETE FROM public.rfqs
  WHERE title LIKE 's8v-%'
     OR title LIKE 'S8 RFQ %'
     OR company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s8-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s8-verify.plankori.local');

  DELETE FROM public.audit_logs
  WHERE actor_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s8-verify.plankori.local');

  DELETE FROM public.vendor_services
  WHERE title LIKE 's8v-%'
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s8-verify.plankori.local');

  DELETE FROM public.events
  WHERE title LIKE 's8v-%'
     OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s8-verify.plankori.local');

  DELETE FROM auth.users WHERE email LIKE '%@s8-verify.plankori.local';

  -- --------------------------------------------------------------------------
  -- MAIN EXECUTION SUBTRANSACTION (guarantees cleanup even on SQL error)
  -- --------------------------------------------------------------------------
  BEGIN
    -- Synthetic accounts (use business_name in raw_user_meta_data per handle_new_auth_user)
    INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    VALUES
      (v_host_uid,       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's8v-host@s8-verify.plankori.local',     '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"host","full_name":"s8v Verify Host"}', now(), now()),
      (v_other_host_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's8v-host-oth@s8-verify.plankori.local', '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"host","full_name":"s8v Other Host"}', now(), now()),
      (v_comp_win_uid,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's8v-comp-win@s8-verify.plankori.local', '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"company","full_name":"s8v Winner Co","business_name":"s8v Winner Events"}', now(), now()),
      (v_comp_oth_uid,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's8v-comp-oth@s8-verify.plankori.local', '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"company","full_name":"s8v Other Co","business_name":"s8v Other Events"}', now(), now()),
      (v_vend_a_uid,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's8v-vend-a@s8-verify.plankori.local',   '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"s8v Vend A","business_name":"s8v Caterer A"}', now(), now()),
      (v_vend_b_uid,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's8v-vend-b@s8-verify.plankori.local',   '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"s8v Vend B","business_name":"s8v Decor B"}', now(), now());

    UPDATE public.profiles SET phone = '+8801700000801' WHERE id IN (v_host_uid, v_other_host_uid);

    SELECT id INTO v_comp_win_id FROM public.companies WHERE owner_id = v_comp_win_uid;
    SELECT id INTO v_comp_oth_id FROM public.companies WHERE owner_id = v_comp_oth_uid;
    UPDATE public.companies SET verification_status = 'verified', verified_at = now(), division = 'Dhaka', district = 'Dhaka' WHERE id IN (v_comp_win_id, v_comp_oth_id);

    SELECT id INTO v_vend_a_id FROM public.vendors WHERE owner_id = v_vend_a_uid;
    SELECT id INTO v_vend_b_id FROM public.vendors WHERE owner_id = v_vend_b_uid;
    UPDATE public.vendors SET verification_status = 'verified', verified_at = now(), division = 'Dhaka', district = 'Dhaka' WHERE id IN (v_vend_a_id, v_vend_b_id);

    -- Give company_premium so RFQ quotas never interfere
    UPDATE public.subscriptions
    SET plan_id = (SELECT id FROM public.subscription_plans WHERE code = 'company_premium'),
        status = 'active', current_period_start = now() - interval '1 day', current_period_end = now() + interval '29 days'
    WHERE subscriber_id = v_comp_win_uid;

    SELECT id INTO v_evt_cat_id FROM public.event_categories WHERE is_active = true ORDER BY display_order ASC LIMIT 1;
    SELECT id INTO v_cat_catering FROM public.vendor_categories WHERE slug = 'catering' AND is_active = true LIMIT 1;
    SELECT id INTO v_cat_decor FROM public.vendor_categories WHERE slug = 'decoration-stage' AND is_active = true LIMIT 1;
    IF v_cat_decor IS NULL THEN
      SELECT id INTO v_cat_decor FROM public.vendor_categories WHERE is_active = true AND id <> v_cat_catering ORDER BY display_order ASC LIMIT 1;
    END IF;
    IF v_evt_cat_id IS NULL OR v_cat_catering IS NULL OR v_cat_decor IS NULL OR v_cat_catering = v_cat_decor THEN
      RAISE EXCEPTION 'PRECONDITION_FAILED: Missing active event/vendor categories for S8 verification';
    END IF;

    -- vendor_services: title 3..120, description 20..3000, base_price >= 0, min_order_qty > 0
    INSERT INTO public.vendor_services (vendor_id, category_id, title, description, pricing_unit, base_price, min_order_qty, is_active)
    VALUES (
      v_vend_a_id, v_cat_catering, 's8v-Catering Package',
      'Full Bangladeshi banquet catering service with servers for up to 300 guests.',
      'per_event', 100000, 1, true
    )
    RETURNING id INTO v_svc_a_id;

    INSERT INTO public.vendor_services (vendor_id, category_id, title, description, pricing_unit, base_price, min_order_qty, is_active)
    VALUES (
      v_vend_b_id, v_cat_decor, 's8v-Decor Package',
      'Custom floral wedding canopy stage, warm lighting truss, and entrance decor.',
      'per_event', 80000, 1, true
    )
    RETURNING id INTO v_svc_b_id;

    -- Events: past in_progress, future in_progress, and other-host isolation event
    INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, venue_name, address_line, guest_count, budget_min, budget_max, bidding_deadline, status, awarded_company_id, agreed_total_amount)
    VALUES (
      v_host_uid, v_evt_cat_id, 's8v-Past In-Progress Gala',
      'Past-date in_progress gala event fixture for S8 booking lifecycle and sign-off checks.',
      v_d_past, 'Dhaka', 'Dhaka', 'Sena Malancha Hall', 'House 12, Road 7, Banani, Dhaka 1213',
      200, 200000, 400000, now() - interval '5 days', 'in_progress', v_comp_win_id, 300000
    )
    RETURNING id INTO v_evt_inprog_id;

    INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, venue_name, address_line, guest_count, budget_min, budget_max, bidding_deadline, status, awarded_company_id, agreed_total_amount)
    VALUES (
      v_host_uid, v_evt_cat_id, 's8v-Future In-Progress Event',
      'Future-date in_progress event fixture for S8 readiness guard and checklist 100-cap checks.',
      v_d_conflict + 5, 'Dhaka', 'Dhaka', 'Lakeshore Banquet', 'Road 41, Gulshan 2, Dhaka 1212',
      150, 200000, 400000, now() + interval '2 days', 'in_progress', v_comp_win_id, 250000
    )
    RETURNING id INTO v_evt_future_id;

    INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline, status, awarded_company_id, agreed_total_amount)
    VALUES (
      v_other_host_uid, v_evt_cat_id, 's8v-Other Host Event',
      'Separate host awarded event fixture for cross-host masked view isolation check.',
      v_d1, 'Dhaka', 'Dhaka', 120, 150000, 300000, now() + interval '2 days', 'awarded', v_comp_oth_id, 200000
    )
    RETURNING id INTO v_evt_other_id;

    -- Pre-populate vendor A dates: d1 tentative (w/ note), d2 blocked (w/ note)
    INSERT INTO public.vendor_availability (vendor_id, available_date, status, note)
    VALUES
      (v_vend_a_id, v_d1, 'tentative', 'Private tentative hold note'),
      (v_vend_a_id, v_d2, 'blocked',   'Private blocked hold note');

    -- Helper RFQs / Quotations / Bookings
    -- All satisfy chk_rfqs_title_len (5..120), chk_rfqs_requirements_len (20..3000),
    -- chk_rfqs_delivery_location_len (5..300), chk_rfqs_guest_or_unit_count (1..100000),
    -- idx_rfqs_unique_active (distinct event_id + vendor_id + category_id),
    -- and chk_quotations_line_items / chk_quotations_negotiation_history.

    -- 1. A1: Vendor A, Catering on Past Event (multi-day d1..d_conflict)
    INSERT INTO public.rfqs (event_id, company_id, vendor_id, vendor_service_id, category_id, title, requirements_description, service_date, guest_or_unit_count, delivery_location, response_deadline, status)
    VALUES (
      v_evt_inprog_id, v_comp_win_id, v_vend_a_id, v_svc_a_id, v_cat_catering,
      's8v-RFQ A1 Multi-day Catering',
      'Multi-day banquet catering service fixture for S8 date locking verification.',
      v_d1, 200, 'Banani Convention Hall, Dhaka', now() + interval '2 days', 'accepted'
    )
    RETURNING id INTO v_rfq_a1_id;

    INSERT INTO public.quotations (rfq_id, vendor_id, quoted_amount, line_items, negotiation_history, valid_until, status, accepted_at)
    VALUES (
      v_rfq_a1_id, v_vend_a_id, 100000,
      '[{"title":"Multi-day Catering","description":"Full setup and service","quantity":1,"unit_price":100000}]'::jsonb,
      jsonb_build_array(
        jsonb_build_object('seq', 1, 'actor', 'vendor', 'action', 'quote', 'amount', 100000, 'note', null, 'at', now()),
        jsonb_build_object('seq', 2, 'actor', 'company', 'action', 'accept', 'amount', 100000, 'note', null, 'at', now())
      ),
      now() + interval '7 days', 'accepted', now()
    )
    RETURNING id INTO v_q_a1_id;

    INSERT INTO public.bookings (booking_reference, event_id, company_id, vendor_id, rfq_id, quotation_id, vendor_service_id, service_date, service_end_date, agreed_amount, commission_rate_pct, delivery_address, status)
    VALUES ('BK-S8V-001', v_evt_inprog_id, v_comp_win_id, v_vend_a_id, v_rfq_a1_id, v_q_a1_id, v_svc_a_id, v_d1, v_d_conflict, 100000, 5, 'Banani Convention Hall, Dhaka', 'pending_advance')
    RETURNING id INTO v_bkg_a1_id;

    -- 2. A2: Vendor A, Catering on Future Event (overlaps v_d_conflict..v_d_conflict+1)
    INSERT INTO public.rfqs (event_id, company_id, vendor_id, vendor_service_id, category_id, title, requirements_description, service_date, guest_or_unit_count, delivery_location, response_deadline, status)
    VALUES (
      v_evt_future_id, v_comp_win_id, v_vend_a_id, v_svc_a_id, v_cat_catering,
      's8v-RFQ A2 Overlap Conflict',
      'Overlapping date conflict catering fixture for S8 atomic locking verification.',
      v_d_conflict, 150, 'Gulshan Convention Hall, Dhaka', now() + interval '2 days', 'accepted'
    )
    RETURNING id INTO v_rfq_a2_id;

    INSERT INTO public.quotations (rfq_id, vendor_id, quoted_amount, line_items, negotiation_history, valid_until, status, accepted_at)
    VALUES (
      v_rfq_a2_id, v_vend_a_id, 90000,
      '[{"title":"Banquet Catering A2","description":"Executive dinner service","quantity":1,"unit_price":90000}]'::jsonb,
      jsonb_build_array(
        jsonb_build_object('seq', 1, 'actor', 'vendor', 'action', 'quote', 'amount', 90000, 'note', null, 'at', now()),
        jsonb_build_object('seq', 2, 'actor', 'company', 'action', 'accept', 'amount', 90000, 'note', null, 'at', now())
      ),
      now() + interval '7 days', 'accepted', now()
    )
    RETURNING id INTO v_q_a2_id;

    INSERT INTO public.bookings (booking_reference, event_id, company_id, vendor_id, rfq_id, quotation_id, vendor_service_id, service_date, service_end_date, agreed_amount, commission_rate_pct, delivery_address, status)
    VALUES ('BK-S8V-002', v_evt_future_id, v_comp_win_id, v_vend_a_id, v_rfq_a2_id, v_q_a2_id, v_svc_a_id, v_d_conflict, v_d_conflict + 1, 90000, 5, 'Gulshan Convention Hall, Dhaka', 'pending_advance')
    RETURNING id INTO v_bkg_a2_id;

    -- 3. B1: Vendor B, Decor on Past Event (service_date = today Dhaka so start_delivery window is open)
    INSERT INTO public.rfqs (event_id, company_id, vendor_id, vendor_service_id, category_id, title, requirements_description, service_date, guest_or_unit_count, delivery_location, response_deadline, status)
    VALUES (
      v_evt_inprog_id, v_comp_win_id, v_vend_b_id, v_svc_b_id, v_cat_decor,
      's8v-RFQ B1 Delivery Lifecycle',
      'Stage floral decor delivery lifecycle fixture for S8 delivery verification.',
      v_today_dhaka, 1, 'Banani Convention Hall, Dhaka', now() - interval '1 day', 'accepted'
    )
    RETURNING id INTO v_rfq_b1_id;

    INSERT INTO public.quotations (rfq_id, vendor_id, quoted_amount, line_items, negotiation_history, valid_until, status, accepted_at)
    VALUES (
      v_rfq_b1_id, v_vend_b_id, 80000,
      '[{"title":"Floral Canopy Decor","description":"Main stage and entrance","quantity":1,"unit_price":80000}]'::jsonb,
      jsonb_build_array(
        jsonb_build_object('seq', 1, 'actor', 'vendor', 'action', 'quote', 'amount', 80000, 'note', null, 'at', now()),
        jsonb_build_object('seq', 2, 'actor', 'company', 'action', 'accept', 'amount', 80000, 'note', null, 'at', now())
      ),
      now() + interval '7 days', 'accepted', now()
    )
    RETURNING id INTO v_q_b1_id;

    INSERT INTO public.bookings (booking_reference, event_id, company_id, vendor_id, rfq_id, quotation_id, vendor_service_id, service_date, agreed_amount, commission_rate_pct, delivery_address, status)
    VALUES ('BK-S8V-003', v_evt_inprog_id, v_comp_win_id, v_vend_b_id, v_rfq_b1_id, v_q_b1_id, v_svc_b_id, v_today_dhaka, 80000, 5, 'Banani Convention Hall, Dhaka', 'pending_advance')
    RETURNING id INTO v_bkg_b1_id;

    INSERT INTO public.escrow_milestones (track, event_id, booking_id, payer_id, payee_id, milestone_type, title, sequence_order, percentage, gross_amount, commission_rate_pct, commission_amount, net_payout_amount, due_date, status)
    VALUES ('company_to_vendor', v_evt_inprog_id, v_bkg_b1_id, v_comp_win_uid, v_vend_b_uid, 'advance', 'Advance (30%)', 1, 30, 24000, 5, 1200, 22800, v_today_dhaka, 'funded')
    RETURNING id INTO v_ms_t2_id;

    -- 4. Can: Vendor B, Catering on Past Event (pending_advance for cancel_booking test + Track 2 milestone)
    INSERT INTO public.rfqs (event_id, company_id, vendor_id, vendor_service_id, category_id, title, requirements_description, service_date, guest_or_unit_count, delivery_location, response_deadline, status)
    VALUES (
      v_evt_inprog_id, v_comp_win_id, v_vend_b_id, NULL, v_cat_catering,
      's8v-RFQ Cancel Pending Booking',
      'Pending advance booking fixture for S8 cancellation and audit log verification.',
      v_d_early, 1, 'Dhanmondi Convention Hall, Dhaka', now() + interval '2 days', 'accepted'
    )
    RETURNING id INTO v_rfq_can_id;

    INSERT INTO public.quotations (rfq_id, vendor_id, quoted_amount, line_items, negotiation_history, valid_until, status, accepted_at)
    VALUES (
      v_rfq_can_id, v_vend_b_id, 50000,
      '[{"title":"Pending Advance Scope","description":"Cancellation test fixture","quantity":1,"unit_price":50000}]'::jsonb,
      jsonb_build_array(
        jsonb_build_object('seq', 1, 'actor', 'vendor', 'action', 'quote', 'amount', 50000, 'note', null, 'at', now()),
        jsonb_build_object('seq', 2, 'actor', 'company', 'action', 'accept', 'amount', 50000, 'note', null, 'at', now())
      ),
      now() + interval '7 days', 'accepted', now()
    )
    RETURNING id INTO v_q_can_id;

    INSERT INTO public.bookings (booking_reference, event_id, company_id, vendor_id, rfq_id, quotation_id, vendor_service_id, service_date, agreed_amount, commission_rate_pct, delivery_address, status)
    VALUES ('BK-S8V-004', v_evt_inprog_id, v_comp_win_id, v_vend_b_id, v_rfq_can_id, v_q_can_id, NULL, v_d_early, 50000, 5, 'Dhanmondi Convention Hall, Dhaka', 'pending_advance')
    RETURNING id INTO v_bkg_can_id;

    INSERT INTO public.escrow_milestones (track, event_id, booking_id, payer_id, payee_id, milestone_type, title, sequence_order, percentage, gross_amount, commission_rate_pct, commission_amount, net_payout_amount, due_date, status)
    VALUES ('company_to_vendor', v_evt_inprog_id, v_bkg_can_id, v_comp_win_uid, v_vend_b_uid, 'advance', 'Advance (30%)', 1, 30, 15000, 5, 750, 14250, v_today_dhaka, 'pending');

    -- 5. Early: Vendor A, Decor on Future Event (service_date = +5d Dhaka for start_delivery early window rejection)
    INSERT INTO public.rfqs (event_id, company_id, vendor_id, vendor_service_id, category_id, title, requirements_description, service_date, guest_or_unit_count, delivery_location, response_deadline, status)
    VALUES (
      v_evt_future_id, v_comp_win_id, v_vend_a_id, NULL, v_cat_decor,
      's8v-RFQ Early Delivery Window',
      'Future service date booking fixture for S8 early start_delivery window rejection.',
      v_d_early, 1, 'Uttara Convention Hall, Dhaka', now() + interval '2 days', 'accepted'
    )
    RETURNING id INTO v_rfq_early_id;

    INSERT INTO public.quotations (rfq_id, vendor_id, quoted_amount, line_items, negotiation_history, valid_until, status, accepted_at)
    VALUES (
      v_rfq_early_id, v_vend_a_id, 40000,
      '[{"title":"Early Window Decor","description":"Window guard test","quantity":1,"unit_price":40000}]'::jsonb,
      jsonb_build_array(
        jsonb_build_object('seq', 1, 'actor', 'vendor', 'action', 'quote', 'amount', 40000, 'note', null, 'at', now()),
        jsonb_build_object('seq', 2, 'actor', 'company', 'action', 'accept', 'amount', 40000, 'note', null, 'at', now())
      ),
      now() + interval '7 days', 'accepted', now()
    )
    RETURNING id INTO v_q_early_id;

    INSERT INTO public.bookings (booking_reference, event_id, company_id, vendor_id, rfq_id, quotation_id, vendor_service_id, service_date, agreed_amount, commission_rate_pct, delivery_address, status)
    VALUES ('BK-S8V-005', v_evt_future_id, v_comp_win_id, v_vend_a_id, v_rfq_early_id, v_q_early_id, NULL, v_d_early, 40000, 5, 'Uttara Convention Hall, Dhaka', 'pending_advance')
    RETURNING id INTO v_bkg_early_id;

    -- 6. FutCan: Vendor B, Decor on Future Event (cancelled booking for Check 8 cancelled-booking task guard)
    INSERT INTO public.rfqs (event_id, company_id, vendor_id, vendor_service_id, category_id, title, requirements_description, service_date, guest_or_unit_count, delivery_location, response_deadline, status)
    VALUES (
      v_evt_future_id, v_comp_win_id, v_vend_b_id, v_svc_b_id, v_cat_decor,
      's8v-RFQ Cancelled Booking Task Guard',
      'Cancelled booking fixture on future event for S8 checklist task link guard check.',
      v_d_early + 2, 1, 'Mirpur Convention Hall, Dhaka', now() + interval '2 days', 'cancelled'
    )
    RETURNING id INTO v_rfq_fut_can_id;

    INSERT INTO public.quotations (rfq_id, vendor_id, quoted_amount, line_items, negotiation_history, valid_until, status, accepted_at)
    VALUES (
      v_rfq_fut_can_id, v_vend_b_id, 45000,
      '[{"title":"Cancelled Decor Pkg","description":"Task link guard fixture","quantity":1,"unit_price":45000}]'::jsonb,
      jsonb_build_array(
        jsonb_build_object('seq', 1, 'actor', 'vendor', 'action', 'quote', 'amount', 45000, 'note', null, 'at', now()),
        jsonb_build_object('seq', 2, 'actor', 'company', 'action', 'accept', 'amount', 45000, 'note', null, 'at', now())
      ),
      now() + interval '7 days', 'accepted', now()
    )
    RETURNING id INTO v_q_fut_can_id;

    INSERT INTO public.bookings (booking_reference, event_id, company_id, vendor_id, rfq_id, quotation_id, vendor_service_id, service_date, agreed_amount, commission_rate_pct, delivery_address, status, cancellation_reason, cancelled_by, cancelled_at)
    VALUES ('BK-S8V-006', v_evt_future_id, v_comp_win_id, v_vend_b_id, v_rfq_fut_can_id, v_q_fut_can_id, v_svc_b_id, v_d_early + 2, 45000, 5, 'Mirpur Convention Hall, Dhaka', 'cancelled', 'Cancelled prior to event for S8 checklist task link guard check.', v_comp_win_uid, now())
    RETURNING id INTO v_bkg_fut_can_id;

    -- Confirm A1, B1, and Early via confirm_booking (service_role)
    v_c3_conf_res := public.confirm_booking(v_bkg_a1_id);
    v_c3_idem_res := public.confirm_booking(v_bkg_a1_id);
    PERFORM public.confirm_booking(v_bkg_b1_id);
    PERFORM public.confirm_booking(v_bkg_early_id);

    -- ------------------------------------------------------------------------
    -- CHECK 1: D1 event_tasks RLS, SELECT-only privileges & schema columns
    -- ------------------------------------------------------------------------
    SELECT relrowsecurity INTO v_c1_rls
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'event_tasks';

    SELECT
      has_table_privilege('authenticated', 'public.event_tasks', 'SELECT')
      AND NOT has_table_privilege('authenticated', 'public.event_tasks', 'INSERT')
      AND NOT has_table_privilege('authenticated', 'public.event_tasks', 'UPDATE')
      AND NOT has_table_privilege('authenticated', 'public.event_tasks', 'DELETE')
      AND NOT has_table_privilege('anon', 'public.event_tasks', 'SELECT')
    INTO v_c1_priv_ok;

    SELECT
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='bookings' AND column_name='delivery_note')
      AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='events' AND column_name='ready_for_completion_at')
      AND EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid WHERE t.typname='milestone_status' AND e.enumlabel='cancelled')
    INTO v_c1_cols_ok;

    PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      INSERT INTO public.event_tasks (event_id, company_id, title) VALUES (v_evt_inprog_id, v_comp_win_id, 's8v-Bypass Direct Insert');
    EXCEPTION WHEN insufficient_privilege THEN
      v_c1_ins_blk := true;
    END;
    BEGIN
      UPDATE public.event_tasks SET title = 's8v-Bypass Update' WHERE event_id = v_evt_inprog_id;
    EXCEPTION WHEN insufficient_privilege THEN
      v_c1_upd_blk := true;
    END;
    BEGIN
      DELETE FROM public.event_tasks WHERE event_id = v_evt_inprog_id;
    EXCEPTION WHEN insufficient_privilege THEN
      v_c1_del_blk := true;
    END;
    RESET ROLE;

    INSERT INTO pg_temp.s8_verify_results VALUES (
      1,
      CASE WHEN v_c1_rls AND v_c1_priv_ok AND v_c1_cols_ok AND v_c1_ins_blk AND v_c1_upd_blk AND v_c1_del_blk
           THEN 'PASS' ELSE 'FAIL' END,
      'D1 event_tasks SELECT-only privileges, client write denial & S8 columns/enums',
      format('rls=%s priv=%s cols=%s insBlk=%s updBlk=%s delBlk=%s',
        v_c1_rls, v_c1_priv_ok, v_c1_cols_ok, v_c1_ins_blk, v_c1_upd_blk, v_c1_del_blk)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 2: D2 base table no-host policy + host_event_tasks & host_event_booking_status
    -- ------------------------------------------------------------------------
    PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_task_vis_id := public.upsert_event_task(v_evt_inprog_id, NULL, 's8v-Host Visible Decor Task', 'Stage floral setup', NULL, v_bkg_b1_id, v_vend_b_uid, true, 'in_progress');
    v_task_hid_id := public.upsert_event_task(v_evt_inprog_id, NULL, 's8v-Internal Margin Task', 'Private company note', NULL, v_bkg_a1_id, NULL, false, 'todo');
    v_task_can_id := public.upsert_event_task(v_evt_inprog_id, NULL, 's8v-Cancelled Host Task', 'Dropped item', NULL, NULL, NULL, true, 'cancelled');
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO v_c2_host_base FROM public.event_tasks WHERE event_id = v_evt_inprog_id;
    SELECT count(*) INTO v_c2_host_vis  FROM public.host_event_tasks WHERE event_id = v_evt_inprog_id;
    SELECT count(*) INTO v_c2_bkg_st_cnt FROM public.host_event_booking_status WHERE event_id = v_evt_inprog_id;
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_other_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_other_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO v_c2_other_h_vis FROM public.host_event_tasks WHERE event_id = v_evt_inprog_id;
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO v_c2_comp_win FROM public.event_tasks WHERE event_id = v_evt_inprog_id;
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_oth_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_oth_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO v_c2_comp_oth FROM public.event_tasks WHERE event_id = v_evt_inprog_id;
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO v_c2_vend_a FROM public.event_tasks WHERE event_id = v_evt_inprog_id;
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_vend_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO v_c2_vend_b_vis FROM public.event_tasks WHERE event_id = v_evt_inprog_id AND id = v_task_vis_id;
    SELECT count(*) INTO v_c2_vend_b_oth FROM public.event_tasks WHERE event_id = v_evt_inprog_id AND id <> v_task_vis_id;
    RESET ROLE;

    SET LOCAL ROLE anon;
    BEGIN
      PERFORM count(*) FROM public.host_event_tasks;
    EXCEPTION WHEN insufficient_privilege THEN
      v_c2_anon_blk := true;
    END;
    RESET ROLE;

    SELECT
      NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'host_event_tasks'
          AND column_name IN ('booking_id', 'assigned_to_profile_id', 'company_id', 'completed_by', 'is_visible_to_host')
      )
      AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'host_event_booking_status'
          AND column_name IN ('vendor_id', 'company_id', 'agreed_amount', 'commission_rate_pct', 'booking_reference', 'delivery_address', 'delivery_note')
      )
    INTO v_c2_view_cols;

    INSERT INTO pg_temp.s8_verify_results VALUES (
      2,
      CASE WHEN v_c2_host_base = 0 AND v_c2_comp_win = 3 AND v_c2_comp_oth = 0
            AND v_c2_vend_a = 1 AND v_c2_vend_b_vis = 1 AND v_c2_vend_b_oth = 0
            AND v_c2_host_vis = 1 AND v_c2_other_h_vis = 0
            AND v_c2_bkg_st_cnt >= 2 AND v_c2_anon_blk AND v_c2_view_cols
           THEN 'PASS' ELSE 'FAIL' END,
      'D2 no-host base policy, party RLS & masked host views column safety',
      format('hostBase=%s compW=%s compO=%s vendA=%s vendBVis=%s vendBOth=%s hostVis=%s othHost=%s bkgSt=%s anonBlk=%s cols=%s',
        v_c2_host_base, v_c2_comp_win, v_c2_comp_oth, v_c2_vend_a, v_c2_vend_b_vis, v_c2_vend_b_oth,
        v_c2_host_vis, v_c2_other_h_vis, v_c2_bkg_st_cnt, v_c2_anon_blk, v_c2_view_cols)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 3: D4 confirm_booking / release_booking_dates privileges & atomic locking
    -- ------------------------------------------------------------------------
    PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.confirm_booking(v_bkg_can_id);
    EXCEPTION WHEN insufficient_privilege THEN
      v_c3_auth_conf_blk := true;
    END;
    BEGIN
      PERFORM public.release_booking_dates(v_bkg_a1_id);
    EXCEPTION WHEN insufficient_privilege THEN
      v_c3_auth_rel_blk := true;
    END;
    RESET ROLE;

    SELECT count(*), bool_and(note IS NULL)
    INTO v_c3_locked_cnt, v_c3_notes_cleared
    FROM public.vendor_availability
    WHERE vendor_id = v_vend_a_id
      AND booking_id = v_bkg_a1_id
      AND status = 'booked'
      AND available_date BETWEEN v_d1 AND v_d_conflict;

    -- Confirming A2 (overlaps v_d_conflict locked by A1) must raise DATE_UNAVAILABLE and write zero dates
    BEGIN
      PERFORM public.confirm_booking(v_bkg_a2_id);
    EXCEPTION WHEN OTHERS THEN
      v_c3_unavail_blk := SQLERRM LIKE 'DATE_UNAVAILABLE:%';
    END;

    v_c3_no_partial := NOT EXISTS (
      SELECT 1 FROM public.vendor_availability
      WHERE vendor_id = v_vend_a_id AND available_date = v_d_conflict + 1
    );

    -- Vendor cannot unlock booked dates via S6 set_vendor_availability
    PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.set_vendor_availability(ARRAY[v_d1], 'available'::public.availability_status, NULL);
    EXCEPTION WHEN OTHERS THEN
      v_c3_vend_lk_blk := SQLERRM LIKE 'DATE_UNAVAILABLE:%';
    END;
    RESET ROLE;

    -- Release booking dates for A1 deletes only A1's rows (leaving Early booking date intact)
    v_c3_rel_cnt := public.release_booking_dates(v_bkg_a1_id);
    SELECT count(*) INTO v_c3_after_rel_cnt
    FROM public.vendor_availability
    WHERE vendor_id = v_vend_a_id AND booking_id = v_bkg_a1_id;

    -- Close A1, A2, Early cleanly for Check 7 later
    UPDATE public.bookings SET status = 'completed', completed_at = now() WHERE id IN (v_bkg_a1_id, v_bkg_a2_id, v_bkg_early_id);

    INSERT INTO pg_temp.s8_verify_results VALUES (
      3,
      CASE WHEN v_c3_auth_conf_blk AND v_c3_auth_rel_blk AND v_c3_conf_res = 'confirmed'
            AND v_c3_idem_res = 'confirmed' AND v_c3_locked_cnt = 3 AND v_c3_notes_cleared
            AND v_c3_unavail_blk AND v_c3_no_partial AND v_c3_vend_lk_blk
            AND v_c3_rel_cnt = 3 AND v_c3_after_rel_cnt = 0
           THEN 'PASS' ELSE 'FAIL' END,
      'D4 confirm_booking / release_booking_dates, tentative/blocked overwrite & atomic conflict guard',
      format('authBlk=%s/%s cnt=%s notes=%s unavail=%s noPart=%s vendLk=%s rel=%s after=%s',
        v_c3_auth_conf_blk, v_c3_auth_rel_blk, v_c3_locked_cnt, v_c3_notes_cleared,
        v_c3_unavail_blk, v_c3_no_partial, v_c3_vend_lk_blk, v_c3_rel_cnt, v_c3_after_rel_cnt)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 4: D3 start_delivery window, mark_delivered redaction & disputed completion block
    -- ------------------------------------------------------------------------
    UPDATE public.bookings SET status = 'confirmed', completed_at = NULL WHERE id = v_bkg_early_id;
    PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.start_delivery(v_bkg_early_id);
    EXCEPTION WHEN OTHERS THEN
      v_c4_early_blk := SQLERRM LIKE 'INVALID_STATE_TRANSITION:%';
    END;
    RESET ROLE;
    UPDATE public.bookings SET status = 'completed', completed_at = now() WHERE id = v_bkg_early_id;

    SELECT completed_bookings_count INTO v_vend_b_cnt_pre FROM public.vendors WHERE id = v_vend_b_id;

    PERFORM set_config('request.jwt.claim.sub', v_vend_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_c4_start_ok := (public.start_delivery(v_bkg_b1_id) = 'in_delivery');
    v_c4_deliv_ok := (public.mark_delivered(v_bkg_b1_id, 'Delivered decor trusses cleanly, call +8801711223344 at gate.') = 'delivered');
    RESET ROLE;

    SELECT position('01711223344' IN delivery_note) = 0 AND position('[Contact shared' IN delivery_note) > 0
    INTO v_c4_redacted_ok
    FROM public.bookings WHERE id = v_bkg_b1_id;

    UPDATE public.escrow_milestones SET status = 'disputed' WHERE id = v_ms_t2_id;
    PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.confirm_booking_completed(v_bkg_b1_id);
    EXCEPTION WHEN OTHERS THEN
      v_c4_dispute_blk := SQLERRM LIKE 'INVALID_STATE_TRANSITION:%';
    END;
    RESET ROLE;

    UPDATE public.escrow_milestones SET status = 'released' WHERE id = v_ms_t2_id;
    PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_c4_comp_ok := (public.confirm_booking_completed(v_bkg_b1_id) = 'completed');
    RESET ROLE;

    SELECT completed_bookings_count INTO v_vend_b_cnt_post FROM public.vendors WHERE id = v_vend_b_id;
    v_c4_cnt_inc := (v_vend_b_cnt_post = v_vend_b_cnt_pre + 1);

    INSERT INTO pg_temp.s8_verify_results VALUES (
      4,
      CASE WHEN v_c4_early_blk AND v_c4_start_ok AND v_c4_deliv_ok AND v_c4_redacted_ok
            AND v_c4_dispute_blk AND v_c4_comp_ok AND v_c4_cnt_inc
           THEN 'PASS' ELSE 'FAIL' END,
      'D3 delivery window, delivery_note redaction, disputed milestone block & counter increment',
      format('earlyBlk=%s start=%s deliv=%s red=%s dispBlk=%s comp=%s cnt=%s->%s',
        v_c4_early_blk, v_c4_start_ok, v_c4_deliv_ok, v_c4_redacted_ok,
        v_c4_dispute_blk, v_c4_comp_ok, v_vend_b_cnt_pre, v_vend_b_cnt_post)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 5: D3 cancel_booking (pending_advance -> milestones cancelled + audit_logs; funded blocked)
    -- ------------------------------------------------------------------------
    PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_c5_pend_can_ok := (public.cancel_booking(v_bkg_can_id, 'Event schedule shifted, contact +8801711223344 cancelled.') = 'cancelled');

    RESET ROLE;
    UPDATE public.bookings SET status = 'confirmed' WHERE id = v_bkg_a2_id;
    PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.cancel_booking(v_bkg_a2_id, 'Trying to cancel confirmed booking before S11');
    EXCEPTION WHEN OTHERS THEN
      v_c5_conf_can_blk := SQLERRM LIKE 'INVALID_STATE_TRANSITION:%S11%';
    END;
    RESET ROLE;
    UPDATE public.bookings SET status = 'completed' WHERE id = v_bkg_a2_id;

    SELECT bool_and(status = 'cancelled') INTO v_c5_ms_cancelled
    FROM public.escrow_milestones WHERE booking_id = v_bkg_can_id AND track = 'company_to_vendor';

    SELECT
      EXISTS (
        SELECT 1 FROM public.audit_logs
        WHERE entity_type = 'booking' AND entity_id = v_bkg_can_id AND action = 'booking_cancelled' AND actor_id = v_comp_win_uid
      ),
      (
        SELECT position('01711223344' IN cancellation_reason) = 0 AND position('[Contact shared' IN cancellation_reason) > 0
        FROM public.bookings WHERE id = v_bkg_can_id
      )
    INTO v_c5_audit_ok, v_c5_reason_red;

    INSERT INTO pg_temp.s8_verify_results VALUES (
      5,
      CASE WHEN v_c5_pend_can_ok AND v_c5_ms_cancelled AND v_c5_audit_ok AND v_c5_reason_red AND v_c5_conf_can_blk
           THEN 'PASS' ELSE 'FAIL' END,
      'D3 cancel_booking on pending_advance, milestone cancel, audit_log, redaction & S11 funded block',
      format('canOk=%s msCan=%s audit=%s red=%s confBlk=%s',
        v_c5_pend_can_ok, v_c5_ms_cancelled, v_c5_audit_ok, v_c5_reason_red, v_c5_conf_can_blk)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 6: D5 guard triggers still block direct owner writes to sensitive columns
    -- ------------------------------------------------------------------------
    PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN UPDATE public.profiles SET role = 'admin' WHERE id = v_comp_win_uid; EXCEPTION WHEN OTHERS THEN v_c6_prof_blk := true; END;
    BEGIN UPDATE public.companies SET completed_events_count = 999 WHERE id = v_comp_win_id; EXCEPTION WHEN OTHERS THEN v_c6_comp_cnt_blk := true; END;
    BEGIN UPDATE public.companies SET avg_rating = 5 WHERE id = v_comp_win_id; EXCEPTION WHEN OTHERS THEN v_c6_comp_rat_blk := true; END;
    BEGIN UPDATE public.companies SET verification_status = 'rejected' WHERE id = v_comp_win_id; EXCEPTION WHEN OTHERS THEN v_c6_comp_ver_blk := true; END;
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN UPDATE public.vendors SET completed_bookings_count = 999 WHERE id = v_vend_a_id; EXCEPTION WHEN OTHERS THEN v_c6_vend_cnt_blk := true; END;
    BEGIN UPDATE public.vendors SET avg_rating = 5 WHERE id = v_vend_a_id; EXCEPTION WHEN OTHERS THEN v_c6_vend_rat_blk := true; END;
    BEGIN UPDATE public.vendors SET verification_status = 'rejected' WHERE id = v_vend_a_id; EXCEPTION WHEN OTHERS THEN v_c6_vend_ver_blk := true; END;
    RESET ROLE;

    INSERT INTO pg_temp.s8_verify_results VALUES (
      6,
      CASE WHEN v_c6_prof_blk AND v_c6_comp_cnt_blk AND v_c6_comp_rat_blk AND v_c6_comp_ver_blk
            AND v_c6_vend_cnt_blk AND v_c6_vend_rat_blk AND v_c6_vend_ver_blk
           THEN 'PASS' ELSE 'FAIL' END,
      'D5 guard triggers block direct authenticated owner tampering of sensitive columns',
      format('prof=%s cCnt=%s cRat=%s cVer=%s vCnt=%s vRat=%s vVer=%s',
        v_c6_prof_blk, v_c6_comp_cnt_blk, v_c6_comp_rat_blk, v_c6_comp_ver_blk,
        v_c6_vend_cnt_blk, v_c6_vend_rat_blk, v_c6_vend_ver_blk)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 7: D6 mark_event_ready & confirm_event_completed sign-off sequence
    -- ------------------------------------------------------------------------
    SELECT completed_events_count INTO v_comp_cnt_pre FROM public.companies WHERE id = v_comp_win_id;

    PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.mark_event_ready(v_evt_future_id);
    EXCEPTION WHEN OTHERS THEN
      v_c7_fut_blk := SQLERRM LIKE 'INVALID_STATE_TRANSITION:%';
    END;

    RESET ROLE;
    UPDATE public.bookings SET status = 'delivered' WHERE id = v_bkg_b1_id;
    PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.mark_event_ready(v_evt_inprog_id);
    EXCEPTION WHEN OTHERS THEN
      v_c7_open_bkg_blk := SQLERRM LIKE 'INVALID_STATE_TRANSITION:%';
    END;
    RESET ROLE;
    UPDATE public.bookings SET status = 'completed' WHERE id = v_bkg_b1_id;

    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.confirm_event_completed(v_evt_inprog_id);
    EXCEPTION WHEN OTHERS THEN
      v_c7_early_conf := SQLERRM LIKE 'INVALID_STATE_TRANSITION:%';
    END;
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_c7_ready_ok := (public.mark_event_ready(v_evt_inprog_id) IS NOT NULL);
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_c7_comp_ok := (public.confirm_event_completed(v_evt_inprog_id) = 'completed');
    RESET ROLE;

    SELECT completed_events_count INTO v_comp_cnt_post FROM public.companies WHERE id = v_comp_win_id;
    v_c7_cnt_inc := (v_comp_cnt_post = v_comp_cnt_pre + 1);

    INSERT INTO pg_temp.s8_verify_results VALUES (
      7,
      CASE WHEN v_c7_fut_blk AND v_c7_open_bkg_blk AND v_c7_early_conf
            AND v_c7_ready_ok AND v_c7_comp_ok AND v_c7_cnt_inc
           THEN 'PASS' ELSE 'FAIL' END,
      'D6 mark_event_ready & confirm_event_completed guards and counter increment',
      format('futBlk=%s openBlk=%s earlyConf=%s ready=%s comp=%s cnt=%s->%s',
        v_c7_fut_blk, v_c7_open_bkg_blk, v_c7_early_conf,
        v_c7_ready_ok, v_c7_comp_ok, v_comp_cnt_pre, v_comp_cnt_post)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 8: D7 checklist RPCs (ownership, cancelled booking, foreign booking,
    --          assignee, redaction, 100-cap, reorder, vendor bounds)
    -- ------------------------------------------------------------------------
    PERFORM set_config('request.jwt.claim.sub', v_comp_oth_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_oth_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.upsert_event_task(v_evt_future_id, NULL, 's8v-Hijack Attempt');
    EXCEPTION WHEN OTHERS THEN
      v_c8_nonwin_blk := SQLERRM LIKE 'FORBIDDEN:%';
    END;
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;

    -- Same-event cancelled booking rejection (strict INVALID_STATE_TRANSITION)
    BEGIN
      PERFORM public.upsert_event_task(v_evt_future_id, NULL, 's8v-Cancelled Booking Link', NULL, NULL, v_bkg_fut_can_id);
    EXCEPTION WHEN OTHERS THEN
      v_c8_can_bkg_blk := SQLERRM LIKE 'INVALID_STATE_TRANSITION:%';
    END;

    -- Foreign-event booking rejection (strict FORBIDDEN)
    BEGIN
      PERFORM public.upsert_event_task(v_evt_future_id, NULL, 's8v-Foreign Booking Link', NULL, NULL, v_bkg_a1_id);
    EXCEPTION WHEN OTHERS THEN
      v_c8_for_bkg_blk := SQLERRM LIKE 'FORBIDDEN:%';
    END;

    -- Invalid assignee rejection
    BEGIN
      PERFORM public.upsert_event_task(v_evt_future_id, NULL, 's8v-Invalid Assignee Task', NULL, NULL, v_bkg_a2_id, v_other_host_uid);
    EXCEPTION WHEN OTHERS THEN
      v_c8_bad_asgn_blk := SQLERRM LIKE 'VALIDATION_ERROR:%';
    END;

    -- Contact redaction in title & description
    v_tmp_task_id := public.upsert_event_task(
      v_evt_future_id, NULL, 's8v-Coordinate 01711223344 pickup', 'Call +8801819334455 on arrival',
      NULL, v_bkg_a2_id, v_vend_a_uid, true, 'todo'
    );
    RESET ROLE;

    SELECT
      position('01711223344' IN title) = 0
      AND position('[Contact shared' IN title) > 0
      AND position('01819334455' IN description) = 0
      AND position('[Contact shared' IN description) > 0
    INTO v_c8_redact_ok
    FROM public.event_tasks WHERE id = v_tmp_task_id;

    -- Vendor can set linked task to done, cannot set cancelled or foreign task
    PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.set_task_status(v_tmp_task_id, 'cancelled'::public.task_status, NULL);
    EXCEPTION WHEN OTHERS THEN
      v_c8_vend_can_blk := SQLERRM LIKE 'FORBIDDEN:%';
    END;
    v_c8_vend_done_ok := (public.set_task_status(v_tmp_task_id, 'done'::public.task_status, NULL) = 'done');
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_vend_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.set_task_status(v_tmp_task_id, 'todo'::public.task_status, NULL);
    EXCEPTION WHEN OTHERS THEN
      v_c8_vend_for_blk := SQLERRM LIKE 'FORBIDDEN:%';
    END;
    RESET ROLE;

    -- 100 active task cap + reorder foreign rejection
    PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    FOR i IN 2..100 LOOP
      PERFORM public.upsert_event_task(v_evt_future_id, NULL, format('s8v-Cap Task %s', i), NULL, NULL, NULL, NULL, true, 'todo');
    END LOOP;
    BEGIN
      PERFORM public.upsert_event_task(v_evt_future_id, NULL, 's8v-Overflow Task 101', NULL, NULL, NULL, NULL, true, 'todo');
    EXCEPTION WHEN OTHERS THEN
      v_c8_cap100_blk := SQLERRM LIKE 'VALIDATION_ERROR:%';
    END;

    BEGIN
      PERFORM public.reorder_event_tasks(v_evt_future_id, ARRAY[v_tmp_task_id, v_task_vis_id]);
    EXCEPTION WHEN OTHERS THEN
      v_c8_reord_for_blk := SQLERRM LIKE 'FORBIDDEN:%';
    END;

    v_c8_reord_ok := (public.reorder_event_tasks(v_evt_future_id, ARRAY[v_tmp_task_id]) = 1);
    RESET ROLE;

    INSERT INTO pg_temp.s8_verify_results VALUES (
      8,
      CASE WHEN v_c8_nonwin_blk AND v_c8_can_bkg_blk AND v_c8_for_bkg_blk AND v_c8_bad_asgn_blk AND v_c8_redact_ok
            AND v_c8_vend_can_blk AND v_c8_vend_for_blk AND v_c8_vend_done_ok
            AND v_c8_cap100_blk AND v_c8_reord_for_blk AND v_c8_reord_ok
           THEN 'PASS' ELSE 'FAIL' END,
      'D7 checklist RPC ownership, redaction, vendor bounds, 100-cap & reorder checks',
      format('nonW=%s canB=%s forB=%s badA=%s red=%s vCan=%s vFor=%s vDone=%s cap=%s rFor=%s rOk=%s',
        v_c8_nonwin_blk, v_c8_can_bkg_blk, v_c8_for_bkg_blk, v_c8_bad_asgn_blk, v_c8_redact_ok,
        v_c8_vend_can_blk, v_c8_vend_for_blk, v_c8_vend_done_ok,
        v_c8_cap100_blk, v_c8_reord_for_blk, v_c8_reord_ok)
    );
  EXCEPTION WHEN OTHERS THEN
    -- Subtransaction rolled back automatically; record failure before running guaranteed cleanup
    INSERT INTO pg_temp.s8_verify_results VALUES (
      99,
      'FAIL',
      'Unhandled SQL exception during S8 verification',
      format('%s: %s', SQLSTATE, SQLERRM)
    )
    ON CONFLICT (check_no) DO UPDATE
      SET status = EXCLUDED.status, check_name = EXCLUDED.check_name, details = EXCLUDED.details;
  END;

  -- --------------------------------------------------------------------------
  -- GUARANTEED POST-CLEANUP: Always removes synthetic data even on failure
  -- --------------------------------------------------------------------------
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);

  DELETE FROM public.event_tasks
  WHERE event_id IN (
    SELECT e.id FROM public.events e
    LEFT JOIN auth.users u ON u.id = e.host_id
    WHERE u.email LIKE '%@s8-verify.plankori.local' OR e.title LIKE 's8v-%'
  )
  OR booking_id IN (
    SELECT b.id FROM public.bookings b
    WHERE b.booking_reference LIKE 'BK-S8V-%' OR b.booking_reference LIKE 'BK-S8VER-%'
  );

  DELETE FROM public.escrow_milestones
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s8-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s8-verify.plankori.local')
     OR booking_id IN (SELECT id FROM public.bookings WHERE booking_reference LIKE 'BK-S8V-%' OR booking_reference LIKE 'BK-S8VER-%')
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's8v-%');

  DELETE FROM public.vendor_availability
  WHERE vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s8-verify.plankori.local')
     OR booking_id IN (SELECT id FROM public.bookings WHERE booking_reference LIKE 'BK-S8V-%' OR booking_reference LIKE 'BK-S8VER-%');

  DELETE FROM public.bookings
  WHERE booking_reference LIKE 'BK-S8V-%'
     OR booking_reference LIKE 'BK-S8VER-%'
     OR company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s8-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s8-verify.plankori.local');

  DELETE FROM public.rfqs
  WHERE title LIKE 's8v-%'
     OR title LIKE 'S8 RFQ %'
     OR company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s8-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s8-verify.plankori.local');

  DELETE FROM public.audit_logs
  WHERE actor_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s8-verify.plankori.local');

  DELETE FROM public.vendor_services
  WHERE title LIKE 's8v-%'
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s8-verify.plankori.local');

  DELETE FROM public.events
  WHERE title LIKE 's8v-%'
     OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s8-verify.plankori.local');

  DELETE FROM auth.users WHERE email LIKE '%@s8-verify.plankori.local';

  FOR v_rec IN SELECT * FROM pg_temp.s8_verify_results ORDER BY check_no LOOP
    RAISE NOTICE '[%] Check % — % (%)', v_rec.status, v_rec.check_no, v_rec.check_name, v_rec.details;
  END LOOP;
END;
$$;

SELECT check_no, status, check_name, details
FROM pg_temp.s8_verify_results
ORDER BY check_no;
