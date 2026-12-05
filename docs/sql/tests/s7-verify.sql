-- ============================================================================
-- PlanKori — Slice S7 SQL Integration Verification Script (Hosted Supabase)
-- File: docs/sql/tests/s7-verify.sql
-- Usage: Paste into the Supabase SQL Editor after applying
--        supabase/migrations/0007_s07_rfqs_quotations_bookings.sql and click Run.
-- Expected Output: Every check row prints status = 'PASS' (0 'FAIL' rows).
-- Cleanup: All synthetic @s7-verify.plankori.local accounts and rows are removed.
-- ============================================================================

CREATE TEMP TABLE IF NOT EXISTS pg_temp.s7_verify_results (
  check_no int PRIMARY KEY,
  status text NOT NULL,
  check_name text NOT NULL,
  details text NOT NULL
);
GRANT ALL ON TABLE pg_temp.s7_verify_results TO authenticated, anon;
TRUNCATE TABLE pg_temp.s7_verify_results;

DO $$
DECLARE
  v_host_uid       uuid := '00000000-0000-4000-8000-000000000701';
  v_comp_win_uid   uuid := '00000000-0000-4000-8000-000000000702'; -- verified company_free, won event
  v_comp_other_uid uuid := '00000000-0000-4000-8000-000000000703'; -- verified company_free, did NOT win
  v_comp_unv_uid   uuid := '00000000-0000-4000-8000-000000000704'; -- unverified company
  v_vend_free_uid  uuid := '00000000-0000-4000-8000-000000000705'; -- verified vendor_free (5.00%, quota 5)
  v_vend_basic_uid uuid := '00000000-0000-4000-8000-000000000706'; -- verified vendor_basic (3.00%)
  v_vend_prem_uid  uuid := '00000000-0000-4000-8000-000000000707'; -- verified vendor_premium (1.50%)
  v_vend_unv_uid   uuid := '00000000-0000-4000-8000-000000000708'; -- unverified vendor
  v_vend_susp_uid  uuid := '00000000-0000-4000-8000-000000000709'; -- verified then suspended vendor
  v_admin_uid      uuid := '00000000-0000-4000-8000-000000000710';

  v_comp_win_id    uuid;
  v_comp_other_id  uuid;
  v_comp_unv_id    uuid;
  v_vend_free_id   uuid;
  v_vend_basic_id  uuid;
  v_vend_prem_id   uuid;
  v_vend_unv_id    uuid;
  v_vend_susp_id   uuid;

  v_evt_cat_id     uuid;
  v_cat_catering   uuid;
  v_cat_decor      uuid;
  v_svc_free_id    uuid;
  v_svc_basic_id   uuid;
  v_svc_prem_id    uuid;

  v_evt_awarded_id uuid;
  v_evt_inprog_id  uuid;
  v_evt_draft_id   uuid;
  v_evt_pub_id     uuid;
  v_evt_cancel_id  uuid;
  v_att_id         uuid;

  v_dhaka_today    date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_svc_date_free  date := (now() AT TIME ZONE 'Asia/Dhaka')::date + 20;
  v_svc_date_tent  date := (now() AT TIME ZONE 'Asia/Dhaka')::date + 21;
  v_svc_date_blk   date := (now() AT TIME ZONE 'Asia/Dhaka')::date + 22;
  v_svc_date_bkd   date := (now() AT TIME ZONE 'Asia/Dhaka')::date + 23;
  v_svc_date_conf  date := (now() AT TIME ZONE 'Asia/Dhaka')::date + 19;

  -- Check 1: Schema, RLS, D1 grants, D3 deferred FKs
  v_schema_ok      boolean := false;
  v_rls_ok         boolean := false;
  v_priv_ok        boolean := false;
  v_fks_ok         boolean := false;

  -- Check 2: Client direct write blocks & Host isolation (D1, D2)
  v_comp_ins_blk   boolean := false;
  v_vend_upd_blk   boolean := false;
  v_comp_bkg_blk   boolean := false;
  v_host_ins_blk   boolean := false;
  v_host_del_blk   boolean := false;
  v_anon_ins_blk   boolean := false;

  -- Check 3: send_rfq validation guards & redaction
  v_rfq_unv_comp_blk   boolean := false;
  v_rfq_nonwin_blk     boolean := false;
  v_rfq_draft_blk      boolean := false;
  v_rfq_pub_blk        boolean := false;
  v_rfq_cancel_blk     boolean := false;
  v_rfq_unv_vend_blk   boolean := false;
  v_rfq_susp_vend_blk  boolean := false;
  v_rfq_foreign_svc_blk boolean := false;
  v_rfq_cat_mis_blk    boolean := false;
  v_rfq_date_out_blk   boolean := false;
  v_rfq_blk_date_blk   boolean := false;
  v_rfq_bkd_date_blk   boolean := false;
  v_rfq_dl_short_blk   boolean := false;
  v_rfq_dl_long_blk    boolean := false;
  v_rfq_tent_ok        boolean := false;
  v_rfq_redacted_ok    boolean := false;
  v_rfq_tent_id        uuid;
  v_rfq_main_id        uuid;

  -- Check 4: Duplicate RFQ, 31st RFQ cap & company_free 10/11 quota
  v_dup_rfq_blk        boolean := false;
  v_dup_quota_unchanged boolean := false;
  v_cap31_blk          boolean := false;
  v_quota_10_ok        boolean := false;
  v_quota_11_blk       boolean := false;
  v_quota_stays_10     boolean := false;
  v_tmp_rfq_id         uuid;
  v_quota_before       int;
  v_quota_after        int;

  -- Check 5: decline_rfq & cancel_rfq state machine
  v_dec_nonowner_blk   boolean := false;
  v_dec_ok             boolean := false;
  v_dec_redecline_blk  boolean := false;
  v_can_nonowner_blk   boolean := false;
  v_can_with_q_ok      boolean := false;
  v_rfq_dec_id         uuid;
  v_rfq_can_id         uuid;
  v_q_can_id           uuid;

  -- Check 6: calculate_line_items_total shared vectors & submit_quotation guards
  v_vec_ok             boolean := true;
  v_vec_fail           text := '';
  v_vec_item           jsonb;
  v_q_wrong_vend_blk   boolean := false;
  v_q_expired_rfq_blk  boolean := false;
  v_q_mismatch_blk     boolean := false;
  v_q_bad_valid_blk    boolean := false;
  v_q_second_blk       boolean := false;
  v_rfq_exp_id         uuid;
  v_q_main_id          uuid;

  -- Check 7: vendor_free quotation quota (5/6) & free revisions
  v_vq_5_ok            boolean := false;
  v_vq_6_blk           boolean := false;
  v_vq_rev_free_ok     boolean := false;
  v_vq_count_after     int;

  -- Check 8: Max 5 versions (4 counters + 4 revisions), reject rev 5 counter, withdraw
  v_rev_before_ctr_blk boolean := false;
  v_rev5_ok            boolean := false;
  v_ctr_at_5_blk       boolean := false;
  v_withdraw_ok        boolean := false;
  v_hist_redacted_ok   boolean := false;
  v_rfq_neg_id         uuid;
  v_q_neg_id           uuid;
  v_rfq_wd_id          uuid;
  v_q_wd_id            uuid;

  -- Check 9: accept_quotation happy path + vendor_free/basic/premium snapshots + worked 2,00,000 example
  v_accept_json        jsonb;
  v_bkg_free_id        uuid;
  v_bkg_basic_id       uuid;
  v_bkg_prem_id        uuid;
  v_second_accept_blk  boolean := false;
  v_worked_ok          boolean := false;
  v_rates_ok           boolean := false;
  v_due_ok             boolean := false;
  v_addr_ok            boolean := false;
  v_rfq_basic_id       uuid;
  v_q_basic_id         uuid;
  v_rfq_prem_id        uuid;
  v_q_prem_id          uuid;

  -- Check 10: accept_quotation guards (expired, non-owner, susp/unv vendor, blocked/booked date, confirmed conflict vs pending_advance allowed)
  v_acc_exp_blk        boolean := false;
  v_acc_nonowner_blk   boolean := false;
  v_acc_susp_blk       boolean := false;
  v_acc_blocked_blk    boolean := false;
  v_acc_confirmed_blk  boolean := false;
  v_acc_pend_adv_ok    boolean := false;
  v_rfq_guard_id       uuid;
  v_q_guard_id         uuid;
  v_rfq_pend_id        uuid;
  v_q_pend_id          uuid;
  v_bkg_conf_id        uuid;
  v_bkg_pend_id        uuid;

  -- Check 11: Host & cross-party RLS isolation (bookings, rfqs, quotations, escrow Track 2)
  v_host_rfqs_cnt      int := 99;
  v_host_q_cnt         int := 99;
  v_host_bkg_cnt       int := 99;
  v_host_t2_mil_cnt    int := 99;
  v_other_t2_mil_cnt   int := 99;
  v_payer_t2_mil_cnt   int := 0;
  v_payee_t2_mil_cnt   int := 0;

  -- Check 12: D9 company_awarded_events & event_attachments isolation
  v_cae_win_cnt        int := 0;
  v_cae_cols_safe      boolean := false;
  v_cae_other_cnt      int := 99;
  v_cae_host_cnt       int := 99;
  v_cae_vend_cnt       int := 99;
  v_cae_anon_cnt       int := 99;
  v_att_win_cnt        int := 0;
  v_att_other_cnt      int := 99;

  -- Helpers & vectors
  v_line_vectors       jsonb := '[
    {"name":"single_per_event_item","items":[{"title":"Marigold Stage Decor","description":"Full stage setup","quantity":1,"unit_price":85000}],"expectedTotal":85000},
    {"name":"three_item_catering_quote","items":[{"title":"Kacchi Platter","description":"Mutton kacchi + borhani","quantity":250,"unit_price":750},{"title":"Shahi Firni Dessert","description":"Earthen cup firni","quantity":250,"unit_price":65},{"title":"Buffet Setup & Servers","description":"Chafing dishes & 10 waiters","quantity":1,"unit_price":12500}],"expectedTotal":216250},
    {"name":"decimal_floating_point_edge_0_1_plus_0_2","items":[{"title":"Item A","description":"","quantity":1,"unit_price":0.1},{"title":"Item B","description":"","quantity":1,"unit_price":0.2}],"expectedTotal":0.3},
    {"name":"fractional_qty_multiplication_3_by_333_33","items":[{"title":"Stage Truss Segment","description":"","quantity":3,"unit_price":333.33},{"title":"Lighting Rig","description":"","quantity":7,"unit_price":142.85}],"expectedTotal":1999.94},
    {"name":"per_plate_decimal_250_by_750_55","items":[{"title":"Premium Menu","description":"","quantity":250,"unit_price":750.55},{"title":"Complimentary Water","description":"Included free","quantity":250,"unit_price":0}],"expectedTotal":187637.5},
    {"name":"worked_example_200000_bdt","items":[{"title":"Banquet Catering","description":"","quantity":200,"unit_price":850},{"title":"Crockery & Service Crew","description":"","quantity":1,"unit_price":30000}],"expectedTotal":200000}
  ]'::jsonb;
  v_calc_sum           numeric(12, 2);
  v_rec                record;
  i                    int;
  v_items_main         jsonb := '[{"title":"Banquet Catering","description":"Full setup","quantity":200,"unit_price":850},{"title":"Service Crew","description":"","quantity":1,"unit_price":30000}]'::jsonb;
BEGIN
  -- Cleanup any aborted previous run first
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);

  DELETE FROM public.escrow_milestones
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s7-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s7-verify.plankori.local');
  DELETE FROM public.bookings
  WHERE company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s7-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s7-verify.plankori.local');
  DELETE FROM public.rfqs
  WHERE company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s7-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s7-verify.plankori.local');
  DELETE FROM public.events
  WHERE host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s7-verify.plankori.local');
  DELETE FROM auth.users WHERE email LIKE '%@s7-verify.plankori.local';

  -- Insert synthetic auth.users
  INSERT INTO auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, aud, role)
  VALUES
    (v_host_uid,       '00000000-0000-0000-0000-000000000000', 'host@s7-verify.plankori.local',       '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"host","full_name":"S7 Verify Host"}', now(), now(), 'authenticated', 'authenticated'),
    (v_comp_win_uid,   '00000000-0000-0000-0000-000000000000', 'comp-win@s7-verify.plankori.local',   '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"company","full_name":"S7 Verify Winner Co","company_name":"S7 Winner Events"}', now(), now(), 'authenticated', 'authenticated'),
    (v_comp_other_uid, '00000000-0000-0000-0000-000000000000', 'comp-oth@s7-verify.plankori.local',   '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"company","full_name":"S7 Verify Other Co","company_name":"S7 Other Events"}', now(), now(), 'authenticated', 'authenticated'),
    (v_comp_unv_uid,   '00000000-0000-0000-0000-000000000000', 'comp-unv@s7-verify.plankori.local',   '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"company","full_name":"S7 Verify Unv Co","company_name":"S7 Unv Events"}', now(), now(), 'authenticated', 'authenticated'),
    (v_vend_free_uid,  '00000000-0000-0000-0000-000000000000', 'vend-free@s7-verify.plankori.local',  '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"S7 Vend Free","business_name":"S7 Free Caterer"}', now(), now(), 'authenticated', 'authenticated'),
    (v_vend_basic_uid, '00000000-0000-0000-0000-000000000000', 'vend-basic@s7-verify.plankori.local', '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"S7 Vend Basic","business_name":"S7 Basic Decor"}', now(), now(), 'authenticated', 'authenticated'),
    (v_vend_prem_uid,  '00000000-0000-0000-0000-000000000000', 'vend-prem@s7-verify.plankori.local',  '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"S7 Vend Prem","business_name":"S7 Prem Sound"}', now(), now(), 'authenticated', 'authenticated'),
    (v_vend_unv_uid,   '00000000-0000-0000-0000-000000000000', 'vend-unv@s7-verify.plankori.local',   '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"S7 Vend Unv","business_name":"S7 Unv Vendor"}', now(), now(), 'authenticated', 'authenticated'),
    (v_vend_susp_uid,  '00000000-0000-0000-0000-000000000000', 'vend-susp@s7-verify.plankori.local',  '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"S7 Vend Susp","business_name":"S7 Susp Vendor"}', now(), now(), 'authenticated', 'authenticated'),
    (v_admin_uid,      '00000000-0000-0000-0000-000000000000', 'admin@s7-verify.plankori.local',      '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"admin","full_name":"S7 Admin"}', now(), now(), 'authenticated', 'authenticated');

  UPDATE public.profiles SET phone = '+8801700000701' WHERE id = v_host_uid;
  UPDATE public.profiles SET role = 'admin', is_active = true WHERE id = v_admin_uid;
  UPDATE public.profiles SET is_active = false WHERE id = v_vend_susp_uid;

  SELECT id INTO v_comp_win_id   FROM public.companies WHERE owner_id = v_comp_win_uid;
  SELECT id INTO v_comp_other_id FROM public.companies WHERE owner_id = v_comp_other_uid;
  SELECT id INTO v_comp_unv_id   FROM public.companies WHERE owner_id = v_comp_unv_uid;
  UPDATE public.companies SET verification_status = 'verified', division = 'Dhaka' WHERE id IN (v_comp_win_id, v_comp_other_id);
  UPDATE public.companies SET verification_status = 'pending', division = 'Dhaka' WHERE id = v_comp_unv_id;

  SELECT id INTO v_vend_free_id  FROM public.vendors WHERE owner_id = v_vend_free_uid;
  SELECT id INTO v_vend_basic_id FROM public.vendors WHERE owner_id = v_vend_basic_uid;
  SELECT id INTO v_vend_prem_id  FROM public.vendors WHERE owner_id = v_vend_prem_uid;
  SELECT id INTO v_vend_unv_id   FROM public.vendors WHERE owner_id = v_vend_unv_uid;
  SELECT id INTO v_vend_susp_id  FROM public.vendors WHERE owner_id = v_vend_susp_uid;

  UPDATE public.vendors SET verification_status = 'verified', division = 'Dhaka', district = 'Dhaka'
  WHERE id IN (v_vend_free_id, v_vend_basic_id, v_vend_prem_id, v_vend_susp_id);
  UPDATE public.vendors SET verification_status = 'pending', division = 'Dhaka', district = 'Dhaka'
  WHERE id = v_vend_unv_id;

  -- Vendor subscriptions: free (5%), basic (3%), premium (1.5%)
  UPDATE public.subscriptions
  SET plan_id = (SELECT id FROM public.subscription_plans WHERE code = 'vendor_basic'),
      status = 'active', current_period_start = now() - interval '1 day', current_period_end = now() + interval '29 days', grace_period_end = NULL
  WHERE subscriber_id = v_vend_basic_uid;

  UPDATE public.subscriptions
  SET plan_id = (SELECT id FROM public.subscription_plans WHERE code = 'vendor_premium'),
      status = 'active', current_period_start = now() - interval '1 day', current_period_end = now() + interval '29 days', grace_period_end = NULL
  WHERE subscriber_id = v_vend_prem_uid;

  SELECT id INTO v_evt_cat_id FROM public.event_categories WHERE is_active = true ORDER BY display_order ASC LIMIT 1;
  SELECT id INTO v_cat_catering FROM public.vendor_categories WHERE slug = 'catering' LIMIT 1;
  SELECT id INTO v_cat_decor FROM public.vendor_categories WHERE slug = 'decoration-floral' LIMIT 1;
  IF v_cat_decor IS NULL THEN
    SELECT id INTO v_cat_decor FROM public.vendor_categories WHERE is_active = true AND id <> v_cat_catering LIMIT 1;
  END IF;

INSERT INTO public.vendor_services (vendor_id, category_id, title, description, pricing_unit, base_price, min_order_qty, is_active)
  VALUES (v_vend_free_id, v_cat_catering, 'S7 Catering Package', 'Full Bangladeshi banquet service for 250 guests.', 'per_plate', 750, 50, true)
  RETURNING id INTO v_svc_free_id;

  INSERT INTO public.vendor_services (vendor_id, category_id, title, description, pricing_unit, base_price, min_order_qty, is_active)
  VALUES (v_vend_basic_id, v_cat_decor, 'S7 Floral Stage', 'Floral wedding stage & walkway setup.', 'per_event', 85000, 1, true)
  RETURNING id INTO v_svc_basic_id;

  INSERT INTO public.vendor_services (vendor_id, category_id, title, description, pricing_unit, base_price, min_order_qty, is_active)
  VALUES (v_vend_prem_id, v_cat_catering, 'S7 Royal Catering', 'Premium catering and crockery team.', 'per_event', 150000, 1, true)
  RETURNING id INTO v_svc_prem_id;

  -- Vendor availability dates on free vendor
  INSERT INTO public.vendor_availability (vendor_id, available_date, status, note)
  VALUES
    (v_vend_free_id, v_svc_date_tent, 'tentative', 'Tentative hold'),
    (v_vend_free_id, v_svc_date_blk,  'blocked',   'Family event'),
    (v_vend_free_id, v_svc_date_bkd,  'booked',    NULL);

  -- Create test events (insert v_evt_awarded_id as published first so attachment trigger allows insert)
  INSERT INTO public.events (host_id, category_id, title, description, event_date, event_end_date, division, district, venue_name, address_line, guest_count, budget_min, budget_max, bidding_deadline, status)
  VALUES
    (v_host_uid, v_evt_cat_id, 'S7 Awarded Biye Night', 'Detailed brief for awarded wedding sourcing tests.', v_svc_date_free, v_svc_date_bkd + 2, 'Dhaka', 'Dhaka', 'Sena Malancha Hall', 'House 12, Road 7, Cantonment, Dhaka 1206', 300, 400000, 800000, now() + interval '2 days', 'published')
  RETURNING id INTO v_evt_awarded_id;

  INSERT INTO public.event_attachments (event_id, uploaded_by, file_path, file_name, mime_type, file_size_bytes)
  VALUES (v_evt_awarded_id, v_host_uid, format('%s/%s/moodboard.webp', v_host_uid, v_evt_awarded_id), 'moodboard.webp', 'image/webp', 24576)
  RETURNING id INTO v_att_id;

  UPDATE public.events
  SET status = 'awarded',
      awarded_company_id = v_comp_win_id,
      agreed_total_amount = 650000
  WHERE id = v_evt_awarded_id;

  INSERT INTO public.events (host_id, category_id, title, description, event_date, event_end_date, division, district, venue_name, address_line, guest_count, budget_min, budget_max, bidding_deadline, status, awarded_company_id, agreed_total_amount)
  VALUES
    (v_host_uid, v_evt_cat_id, 'S7 In-Progress Event', 'In progress event for RFQ quota & 31-cap verification.', v_svc_date_free, v_svc_date_bkd + 2, 'Dhaka', 'Dhaka', 'Lakeshore Hall', 'Road 41, Gulshan 2, Dhaka 1212', 200, 300000, 600000, now() + interval '2 days', 'in_progress', v_comp_win_id, 500000)
  RETURNING id INTO v_evt_inprog_id;

  INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline, status)
  VALUES
    (v_host_uid, v_evt_cat_id, 'S7 Draft Event', 'Draft brief.', v_svc_date_free, 'Dhaka', 'Dhaka', 100, 100000, 200000, now() + interval '2 days', 'draft')
  RETURNING id INTO v_evt_draft_id;

  INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline, status)
  VALUES
    (v_host_uid, v_evt_cat_id, 'S7 Published Event', 'Published brief.', v_svc_date_free, 'Dhaka', 'Dhaka', 100, 100000, 200000, now() + interval '2 days', 'published')
  RETURNING id INTO v_evt_pub_id;

  INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline, status, awarded_company_id)
  VALUES
    (v_host_uid, v_evt_cat_id, 'S7 Cancelled Event', 'Cancelled brief.', v_svc_date_free, 'Dhaka', 'Dhaka', 100, 100000, 200000, now() + interval '2 days', 'cancelled', v_comp_win_id)
  RETURNING id INTO v_evt_cancel_id;

  -- --------------------------------------------------------------------------
  -- CHECK 1: RLS, D1 Grants, D3 Deferred FKs & S7 Schema
  -- --------------------------------------------------------------------------
  SELECT
    EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'rfqs' AND c.relrowsecurity)
    AND EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'quotations' AND c.relrowsecurity)
    AND EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'bookings' AND c.relrowsecurity)
  INTO v_rls_ok;

  SELECT
    has_table_privilege('authenticated', 'public.rfqs', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'public.rfqs', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'public.rfqs', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.rfqs', 'DELETE')
    AND NOT has_table_privilege('anon', 'public.rfqs', 'SELECT')
    AND has_table_privilege('authenticated', 'public.quotations', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'public.quotations', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'public.quotations', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.quotations', 'DELETE')
    AND has_table_privilege('authenticated', 'public.bookings', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'public.bookings', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'public.bookings', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.bookings', 'DELETE')
  INTO v_priv_ok;

  SELECT
    EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_vendor_avail_booking')
    AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_escrow_milestones_booking')
  INTO v_fks_ok;

  v_schema_ok :=
    EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'booking_ref_seq' AND c.relkind = 'S')
    AND EXISTS (SELECT 1 FROM pg_views WHERE schemaname = 'public' AND viewname = 'company_awarded_events')
    AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'rfqs' AND column_name = 'decline_reason');

  INSERT INTO pg_temp.s7_verify_results VALUES (
    1,
    CASE WHEN v_rls_ok AND v_priv_ok AND v_fks_ok AND v_schema_ok THEN 'PASS' ELSE 'FAIL' END,
    'D1/D3 RLS, SELECT-only grants, deferred FKs, and S7 schema objects',
    format('rls=%s priv=%s fks=%s schema=%s', v_rls_ok, v_priv_ok, v_fks_ok, v_schema_ok)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 2: Direct INSERT / UPDATE / DELETE denied for company, vendor, host, anon
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    INSERT INTO public.rfqs (event_id, company_id, vendor_id, category_id, title, requirements_description, service_date, guest_or_unit_count, delivery_location, response_deadline)
    VALUES (v_evt_awarded_id, v_comp_win_id, v_vend_free_id, v_cat_catering, 'Direct Hack', 'Direct insert bypass attempt for testing', v_svc_date_free, 100, 'Dhaka', now() + interval '2 days');
  EXCEPTION WHEN insufficient_privilege THEN
    v_comp_ins_blk := true;
  END;
  BEGIN
    INSERT INTO public.bookings (booking_reference, event_id, company_id, vendor_id, rfq_id, quotation_id, service_date, agreed_amount, commission_rate_pct, delivery_address)
    VALUES ('BK-HACK', v_evt_awarded_id, v_comp_win_id, v_vend_free_id, gen_random_uuid(), gen_random_uuid(), v_svc_date_free, 1, 0, 'Hack');
  EXCEPTION WHEN insufficient_privilege THEN
    v_comp_bkg_blk := true;
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_vend_free_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_free_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    UPDATE public.quotations SET status = 'accepted' WHERE vendor_id = v_vend_free_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_vend_upd_blk := true;
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    INSERT INTO public.rfqs (event_id, company_id, vendor_id, category_id, title, requirements_description, service_date, guest_or_unit_count, delivery_location, response_deadline)
    VALUES (v_evt_awarded_id, v_comp_win_id, v_vend_free_id, v_cat_catering, 'Host Hack', 'Host direct insert attempt for testing', v_svc_date_free, 100, 'Dhaka', now() + interval '2 days');
  EXCEPTION WHEN insufficient_privilege THEN
    v_host_ins_blk := true;
  END;
  BEGIN
    DELETE FROM public.bookings;
  EXCEPTION WHEN insufficient_privilege THEN
    v_host_del_blk := true;
  END;
  RESET ROLE;

  SET LOCAL ROLE anon;
  BEGIN
    INSERT INTO public.quotations (rfq_id, vendor_id, quoted_amount, line_items, valid_until)
    VALUES (gen_random_uuid(), v_vend_free_id, 1000, '[{"title":"x","description":"","quantity":1,"unit_price":1000}]'::jsonb, now() + interval '5 days');
  EXCEPTION WHEN insufficient_privilege THEN
    v_anon_ins_blk := true;
  END;
  RESET ROLE;

  INSERT INTO pg_temp.s7_verify_results VALUES (
    2,
    CASE WHEN v_comp_ins_blk AND v_comp_bkg_blk AND v_vend_upd_blk AND v_host_ins_blk AND v_host_del_blk AND v_anon_ins_blk
         THEN 'PASS' ELSE 'FAIL' END,
    'D1 direct INSERT/UPDATE/DELETE on rfqs/quotations/bookings blocked for all client roles',
    format('compRfq=%s compBkg=%s vendUpd=%s hostIns=%s hostDel=%s anonIns=%s',
      v_comp_ins_blk, v_comp_bkg_blk, v_vend_upd_blk, v_host_ins_blk, v_host_del_blk, v_anon_ins_blk)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 3: send_rfq validation guards, availability & D7 redaction
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_comp_unv_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_unv_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.send_rfq(v_evt_awarded_id, v_vend_free_id, v_svc_free_id, v_cat_catering, 'Valid RFQ Title', 'Need catering setup for 250 guests at venue.', v_svc_date_free, 250, 200000, 'Sena Malancha, Dhaka', now() + interval '48 hours');
  EXCEPTION WHEN OTHERS THEN
    v_rfq_unv_comp_blk := SQLERRM LIKE 'VERIFICATION_REQUIRED:%';
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_comp_other_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_other_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.send_rfq(v_evt_awarded_id, v_vend_free_id, v_svc_free_id, v_cat_catering, 'Valid RFQ Title', 'Need catering setup for 250 guests at venue.', v_svc_date_free, 250, 200000, 'Sena Malancha, Dhaka', now() + interval '48 hours');
  EXCEPTION WHEN OTHERS THEN
    v_rfq_nonwin_blk := SQLERRM LIKE 'FORBIDDEN:%';
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM public.send_rfq(v_evt_draft_id, v_vend_free_id, NULL, v_cat_catering, 'Valid RFQ Title', 'Need catering setup for 250 guests at venue.', v_svc_date_free, 250, 200000, 'Sena Malancha, Dhaka', now() + interval '48 hours');
  EXCEPTION WHEN OTHERS THEN v_rfq_draft_blk := SQLERRM LIKE 'INVALID_STATE_TRANSITION:%'; END;

  BEGIN
    PERFORM public.send_rfq(v_evt_draft_id, v_vend_free_id, NULL, v_cat_catering, 'Valid RFQ Title', 'Need catering setup for 250 guests at venue.', v_svc_date_free, 250, 200000, 'Sena Malancha, Dhaka', now() + interval '48 hours');
  EXCEPTION WHEN OTHERS THEN v_rfq_draft_blk := SQLERRM LIKE 'FORBIDDEN:%' OR SQLERRM LIKE 'INVALID_STATE_TRANSITION:%'; END;

  BEGIN
    PERFORM public.send_rfq(v_evt_pub_id, v_vend_free_id, NULL, v_cat_catering, 'Valid RFQ Title', 'Need catering setup for 250 guests at venue.', v_svc_date_free, 250, 200000, 'Sena Malancha, Dhaka', now() + interval '48 hours');
  EXCEPTION WHEN OTHERS THEN v_rfq_pub_blk := SQLERRM LIKE 'FORBIDDEN:%' OR SQLERRM LIKE 'INVALID_STATE_TRANSITION:%'; END;

  BEGIN
    PERFORM public.send_rfq(v_evt_cancel_id, v_vend_free_id, NULL, v_cat_catering, 'Valid RFQ Title', 'Need catering setup for 250 guests at venue.', v_svc_date_free, 250, 200000, 'Sena Malancha, Dhaka', now() + interval '48 hours');
  EXCEPTION WHEN OTHERS THEN v_rfq_cancel_blk := SQLERRM LIKE 'INVALID_STATE_TRANSITION:%'; END;

  BEGIN
    PERFORM public.send_rfq(v_evt_awarded_id, v_vend_unv_id, NULL, v_cat_catering, 'Valid RFQ Title', 'Need catering setup for 250 guests at venue.', v_svc_date_free, 250, 200000, 'Sena Malancha, Dhaka', now() + interval '48 hours');
  EXCEPTION WHEN OTHERS THEN v_rfq_unv_vend_blk := SQLERRM LIKE 'VERIFICATION_REQUIRED:%'; END;

  BEGIN
    PERFORM public.send_rfq(v_evt_awarded_id, v_vend_susp_id, NULL, v_cat_catering, 'Valid RFQ Title', 'Need catering setup for 250 guests at venue.', v_svc_date_free, 250, 200000, 'Sena Malancha, Dhaka', now() + interval '48 hours');
  EXCEPTION WHEN OTHERS THEN v_rfq_susp_vend_blk := SQLERRM LIKE 'VERIFICATION_REQUIRED:%'; END;

  BEGIN
    PERFORM public.send_rfq(v_evt_awarded_id, v_vend_free_id, v_svc_basic_id, v_cat_catering, 'Valid RFQ Title', 'Need catering setup for 250 guests at venue.', v_svc_date_free, 250, 200000, 'Sena Malancha, Dhaka', now() + interval '48 hours');
  EXCEPTION WHEN OTHERS THEN v_rfq_foreign_svc_blk := SQLERRM LIKE 'VALIDATION_ERROR:%'; END;

  BEGIN
    PERFORM public.send_rfq(v_evt_awarded_id, v_vend_free_id, v_svc_free_id, v_cat_decor, 'Valid RFQ Title', 'Need catering setup for 250 guests at venue.', v_svc_date_free, 250, 200000, 'Sena Malancha, Dhaka', now() + interval '48 hours');
  EXCEPTION WHEN OTHERS THEN v_rfq_cat_mis_blk := SQLERRM LIKE 'VALIDATION_ERROR:%'; END;

  BEGIN
    PERFORM public.send_rfq(v_evt_awarded_id, v_vend_free_id, v_svc_free_id, v_cat_catering, 'Valid RFQ Title', 'Need catering setup for 250 guests at venue.', v_svc_date_free - 4, 250, 200000, 'Sena Malancha, Dhaka', now() + interval '48 hours');
  EXCEPTION WHEN OTHERS THEN v_rfq_date_out_blk := SQLERRM LIKE 'VALIDATION_ERROR:%'; END;

  BEGIN
    PERFORM public.send_rfq(v_evt_awarded_id, v_vend_free_id, v_svc_free_id, v_cat_catering, 'Valid RFQ Title', 'Need catering setup for 250 guests at venue.', v_svc_date_blk, 250, 200000, 'Sena Malancha, Dhaka', now() + interval '48 hours');
  EXCEPTION WHEN OTHERS THEN v_rfq_blk_date_blk := SQLERRM LIKE 'DATE_UNAVAILABLE:%'; END;

  BEGIN
    PERFORM public.send_rfq(v_evt_awarded_id, v_vend_free_id, v_svc_free_id, v_cat_catering, 'Valid RFQ Title', 'Need catering setup for 250 guests at venue.', v_svc_date_bkd, 250, 200000, 'Sena Malancha, Dhaka', now() + interval '48 hours');
  EXCEPTION WHEN OTHERS THEN v_rfq_bkd_date_blk := SQLERRM LIKE 'DATE_UNAVAILABLE:%'; END;

  BEGIN
    PERFORM public.send_rfq(v_evt_awarded_id, v_vend_free_id, v_svc_free_id, v_cat_catering, 'Valid RFQ Title', 'Need catering setup for 250 guests at venue.', v_svc_date_free, 250, 200000, 'Sena Malancha, Dhaka', now() + interval '12 hours');
  EXCEPTION WHEN OTHERS THEN v_rfq_dl_short_blk := SQLERRM LIKE 'VALIDATION_ERROR:%'; END;

  BEGIN
    PERFORM public.send_rfq(v_evt_awarded_id, v_vend_free_id, v_svc_free_id, v_cat_catering, 'Valid RFQ Title', 'Need catering setup for 250 guests at venue.', v_svc_date_free, 250, 200000, 'Sena Malancha, Dhaka', now() + interval '15 days');
  EXCEPTION WHEN OTHERS THEN v_rfq_dl_long_blk := SQLERRM LIKE 'VALIDATION_ERROR:%'; END;

  -- Tentative date passes!
  v_rfq_tent_id := public.send_rfq(
    v_evt_inprog_id, v_vend_free_id, v_svc_free_id, v_cat_catering,
    'Tentative Catering Inquiry',
    'Need catering service with full crew setup for 200 guests.',
    v_svc_date_tent, 200, 150000, 'Lakeshore Hall, Dhaka', now() + interval '48 hours'
  );
  v_rfq_tent_ok := v_rfq_tent_id IS NOT NULL;

  -- Main RFQ with contact info in title, requirements, and delivery_location -> redacted!
  v_rfq_main_id := public.send_rfq(
    v_evt_awarded_id, v_vend_free_id, v_svc_free_id, v_cat_catering,
    'Banquet Catering Call 01711223344',
    'Contact me at planner@utsab.com.bd or https://wa.me/8801711223344 for Kacchi setup.',
    v_svc_date_free, 200, 200000,
    'Sena Malancha Call 01819334455', now() + interval '72 hours'
  );
  RESET ROLE;

  SELECT
    position('[Contact shared' in title) > 0
    AND position('01711223344' in title) = 0
    AND position('[Contact shared' in requirements_description) > 0
    AND position('wa.me' in requirements_description) = 0
    AND position('[Contact shared' in delivery_location) > 0
    AND position('01819334455' in delivery_location) = 0
  INTO v_rfq_redacted_ok
  FROM public.rfqs WHERE id = v_rfq_main_id;

  INSERT INTO pg_temp.s7_verify_results VALUES (
    3,
    CASE WHEN v_rfq_unv_comp_blk AND v_rfq_nonwin_blk AND v_rfq_draft_blk AND v_rfq_pub_blk
          AND v_rfq_cancel_blk AND v_rfq_unv_vend_blk AND v_rfq_susp_vend_blk
          AND v_rfq_foreign_svc_blk AND v_rfq_cat_mis_blk AND v_rfq_date_out_blk
          AND v_rfq_blk_date_blk AND v_rfq_bkd_date_blk AND v_rfq_dl_short_blk
          AND v_rfq_dl_long_blk AND v_rfq_tent_ok AND v_rfq_redacted_ok
         THEN 'PASS' ELSE 'FAIL' END,
    'D4/D7 send_rfq validation guards, availability (blocked/booked vs tentative) & redaction',
    format('unvC=%s nonWin=%s drf=%s pub=%s can=%s unvV=%s susp=%s fSvc=%s catM=%s dOut=%s blk=%s bkd=%s dlS=%s dlL=%s tent=%s red=%s',
      v_rfq_unv_comp_blk, v_rfq_nonwin_blk, v_rfq_draft_blk, v_rfq_pub_blk, v_rfq_cancel_blk,
      v_rfq_unv_vend_blk, v_rfq_susp_vend_blk, v_rfq_foreign_svc_blk, v_rfq_cat_mis_blk,
      v_rfq_date_out_blk, v_rfq_blk_date_blk, v_rfq_bkd_date_blk, v_rfq_dl_short_blk,
      v_rfq_dl_long_blk, v_rfq_tent_ok, v_rfq_redacted_ok)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 4: Duplicate active RFQ, company_free quota 10/11 & 31-RFQ per-event cap
  -- --------------------------------------------------------------------------
  SELECT rfqs_sent_count INTO v_quota_before
  FROM public.subscription_usage
  WHERE subscriber_id = v_comp_win_uid
    AND period_month = (date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka')::date);

  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.send_rfq(
      v_evt_awarded_id, v_vend_free_id, v_svc_free_id, v_cat_catering,
      'Duplicate RFQ Check', 'Second active RFQ on same event+vendor+category must fail.',
      v_svc_date_free, 200, 150000, 'Dhaka Cantt', now() + interval '48 hours'
    );
  EXCEPTION WHEN OTHERS THEN
    v_dup_rfq_blk := SQLERRM LIKE 'DUPLICATE_RFQ:%';
  END;
  RESET ROLE;

  SELECT rfqs_sent_count INTO v_quota_after
  FROM public.subscription_usage
  WHERE subscriber_id = v_comp_win_uid
    AND period_month = (date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka')::date);
  v_dup_quota_unchanged := (v_quota_before = v_quota_after);

  -- Pre-set company_free counter to 9 -> 10th succeeds, 11th returns QUOTA_EXCEEDED leaving counter at 10
  INSERT INTO public.subscription_usage (subscriber_id, period_month, rfqs_sent_count)
  VALUES (v_comp_win_uid, (date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka')::date), 9)
  ON CONFLICT (subscriber_id, period_month) DO UPDATE
  SET rfqs_sent_count = 9;

  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_tmp_rfq_id := public.send_rfq(
    v_evt_awarded_id, v_vend_free_id, NULL, v_cat_decor,
    'Quota 10th RFQ Slot', 'Valid RFQ on different category using 10th company_free slot.',
    v_svc_date_free, 100, 50000, 'Sena Malancha, Dhaka', now() + interval '48 hours'
  );
  v_quota_10_ok := v_tmp_rfq_id IS NOT NULL;

  BEGIN
    PERFORM public.send_rfq(
      v_evt_inprog_id, v_vend_basic_id, v_svc_basic_id, v_cat_decor,
      'Quota 11th Blocked', '11th RFQ on company_free must trigger QUOTA_EXCEEDED.',
      v_svc_date_free, 100, 50000, 'Lakeshore, Dhaka', now() + interval '48 hours'
    );
  EXCEPTION WHEN OTHERS THEN
    v_quota_11_blk := SQLERRM LIKE 'QUOTA_EXCEEDED:%';
  END;
  RESET ROLE;

  SELECT rfqs_sent_count = 10 INTO v_quota_stays_10
  FROM public.subscription_usage
  WHERE subscriber_id = v_comp_win_uid
    AND period_month = (date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka')::date);

  -- Seed 29 more active RFQs on v_evt_inprog_id (1 already exists = 30 total) and boost quota -> 31st blocked!
  UPDATE public.subscription_usage
  SET rfqs_sent_count = 0
  WHERE subscriber_id = v_comp_win_uid
    AND period_month = (date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka')::date);
  UPDATE public.subscriptions
  SET plan_id = (SELECT id FROM public.subscription_plans WHERE code = 'company_premium')
  WHERE subscriber_id = v_comp_win_uid;

  INSERT INTO auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, aud, role)
  VALUES
    ('00000000-0000-4000-8000-000000000711', '00000000-0000-0000-0000-000000000000', 'vend-cap1@s7-verify.plankori.local', '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"S7 Cap 1","business_name":"S7 Cap 1"}', now(), now(), 'authenticated', 'authenticated'),
    ('00000000-0000-4000-8000-000000000712', '00000000-0000-0000-0000-000000000000', 'vend-cap2@s7-verify.plankori.local', '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"S7 Cap 2","business_name":"S7 Cap 2"}', now(), now(), 'authenticated', 'authenticated'),
    ('00000000-0000-4000-8000-000000000713', '00000000-0000-0000-0000-000000000000', 'vend-cap3@s7-verify.plankori.local', '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"S7 Cap 3","business_name":"S7 Cap 3"}', now(), now(), 'authenticated', 'authenticated'),
    ('00000000-0000-4000-8000-000000000714', '00000000-0000-4000-8000-000000000000', 'vend-cap4@s7-verify.plankori.local', '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"S7 Cap 4","business_name":"S7 Cap 4"}', now(), now(), 'authenticated', 'authenticated'),
    ('00000000-0000-4000-8000-000000000715', '00000000-0000-0000-0000-000000000000', 'vend-cap5@s7-verify.plankori.local', '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"S7 Cap 5","business_name":"S7 Cap 5"}', now(), now(), 'authenticated', 'authenticated');

  WITH pairs AS (
    SELECT v.id AS vid, c.id AS cid, row_number() OVER () AS rn
    FROM public.vendors v
    CROSS JOIN public.vendor_categories c
    WHERE v.owner_id IN (
      '00000000-0000-4000-8000-000000000711',
      '00000000-0000-4000-8000-000000000712',
      '00000000-0000-4000-8000-000000000713',
      '00000000-0000-4000-8000-000000000714',
      '00000000-0000-4000-8000-000000000715'
    )
    AND c.is_active = true
    LIMIT 29
  )
  INSERT INTO public.rfqs (
    event_id, company_id, vendor_id, category_id, title, requirements_description,
    service_date, guest_or_unit_count, delivery_location, response_deadline, status
  )
  SELECT
    v_evt_inprog_id, v_comp_win_id, pairs.vid, pairs.cid,
    'Cap30 Active ' || pairs.rn, 'Active synthetic RFQ to reach 30 per-event cap.',
    v_svc_date_free, 100, 'Lakeshore, Dhaka', now() + interval '48 hours', 'sent'
  FROM pairs;

  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.send_rfq(
      v_evt_inprog_id, v_vend_basic_id, v_svc_basic_id, v_cat_decor,
      'RFQ 31 Should Fail', '31st active RFQ for the same event must fail.',
      v_svc_date_free, 100, 80000, 'Lakeshore, Dhaka', now() + interval '48 hours'
    );
  EXCEPTION WHEN OTHERS THEN
    v_cap31_blk := SQLERRM LIKE 'VALIDATION_ERROR:%';
  END;
  RESET ROLE;

  DELETE FROM public.rfqs WHERE event_id = v_evt_inprog_id AND title LIKE 'Cap30 Active %';
  -- Restore comp_win back to company_free cleanly before continuing
  UPDATE public.subscriptions
  SET plan_id = (SELECT id FROM public.subscription_plans WHERE code = 'company_free')
  WHERE subscriber_id = v_comp_win_uid;

  INSERT INTO pg_temp.s7_verify_results VALUES (
    4,
    CASE WHEN v_dup_rfq_blk AND v_dup_quota_unchanged AND v_quota_10_ok AND v_quota_11_blk AND v_quota_stays_10 AND v_cap31_blk
         THEN 'PASS' ELSE 'FAIL' END,
    'DUPLICATE_RFQ, company_free 10/11 quota cap & 31-RFQ per-event limit',
    format('dup=%s noBurn=%s q10=%s q11=%s stay10=%s cap31=%s',
      v_dup_rfq_blk, v_dup_quota_unchanged, v_quota_10_ok, v_quota_11_blk, v_quota_stays_10, v_cap31_blk)
  );

  -- Restore company_win plan to company_premium for remaining workflow tests
  UPDATE public.subscriptions
  SET plan_id = (SELECT id FROM public.subscription_plans WHERE code = 'company_premium')
  WHERE subscriber_id = v_comp_win_uid;

  -- --------------------------------------------------------------------------
  -- CHECK 5: decline_rfq & cancel_rfq state machine, redaction & ownership
  -- --------------------------------------------------------------------------
  v_rfq_dec_id := v_tmp_rfq_id; -- Reuse 10th-slot RFQ on vend_free / decor
  PERFORM set_config('request.jwt.claim.sub', v_vend_basic_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_basic_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.decline_rfq(v_rfq_dec_id, 'Not mine');
  EXCEPTION WHEN OTHERS THEN
    v_dec_nonowner_blk := SQLERRM LIKE 'FORBIDDEN:%';
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_vend_free_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_free_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.decline_rfq(v_rfq_dec_id, 'Booked privately call 01711223344');
  BEGIN
    PERFORM public.decline_rfq(v_rfq_dec_id, 'Again');
  EXCEPTION WHEN OTHERS THEN
    v_dec_redecline_blk := SQLERRM LIKE 'INVALID_STATE_TRANSITION:%';
  END;
  RESET ROLE;

  SELECT status = 'declined' AND position('[Contact shared' in decline_reason) > 0
  INTO v_dec_ok
  FROM public.rfqs WHERE id = v_rfq_dec_id;

  -- Cancel RFQ with active quotation -> quotation becomes 'rejected' + 'cancel' history entry
  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_rfq_can_id := public.send_rfq(
    v_evt_inprog_id, v_vend_basic_id, v_svc_basic_id, v_cat_decor,
    'Cancel With Quote RFQ', 'Testing cancel_rfq rejecting an active quotation cleanly.',
    v_svc_date_free, 100, 90000, 'Lakeshore, Dhaka', now() + interval '48 hours'
  );
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_vend_basic_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_basic_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_q_can_id := public.submit_quotation(
    v_rfq_can_id, 85000, '[{"title":"Marigold Stage Decor","description":"Full stage setup","quantity":1,"unit_price":85000}]'::jsonb,
    NULL, NULL, NULL, now() + interval '5 days'
  );
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_comp_other_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_other_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.cancel_rfq(v_rfq_can_id, 'Hack');
  EXCEPTION WHEN OTHERS THEN
    v_can_nonowner_blk := SQLERRM LIKE 'FORBIDDEN:%';
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.cancel_rfq(v_rfq_can_id, 'Event schedule shifted call 01811223344');
  RESET ROLE;

  SELECT
    r.status = 'cancelled'
    AND q.status = 'rejected'
    AND jsonb_array_length(q.negotiation_history) = 2
    AND (q.negotiation_history -> 1 ->> 'action') = 'cancel'
    AND position('[Contact shared' in (q.negotiation_history -> 1 ->> 'note')) > 0
  INTO v_can_with_q_ok
  FROM public.rfqs r JOIN public.quotations q ON q.rfq_id = r.id
  WHERE r.id = v_rfq_can_id;

  INSERT INTO pg_temp.s7_verify_results VALUES (
    5,
    CASE WHEN v_dec_nonowner_blk AND v_dec_ok AND v_dec_redecline_blk AND v_can_nonowner_blk AND v_can_with_q_ok
         THEN 'PASS' ELSE 'FAIL' END,
    'decline_rfq & cancel_rfq state transitions, ownership & redaction',
    format('decNon=%s decOk=%s reDec=%s canNon=%s canWithQ=%s',
      v_dec_nonowner_blk, v_dec_ok, v_dec_redecline_blk, v_can_nonowner_blk, v_can_with_q_ok)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 6: calculate_line_items_total shared vectors & submit_quotation guards
  -- --------------------------------------------------------------------------
  FOR v_vec_item IN SELECT value FROM jsonb_array_elements(v_line_vectors) LOOP
    v_calc_sum := public.calculate_line_items_total(v_vec_item -> 'items');
    IF v_calc_sum <> (v_vec_item ->> 'expectedTotal')::numeric THEN
      v_vec_ok := false;
      v_vec_fail := format('vector=%s expected=%s got=%s', v_vec_item ->> 'name', v_vec_item ->> 'expectedTotal', v_calc_sum);
      EXIT;
    END IF;
  END LOOP;

  -- Create expired-deadline RFQ cleanly, then backdate response_deadline
  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_rfq_exp_id := public.send_rfq(
    v_evt_inprog_id, v_vend_prem_id, NULL, v_cat_decor,
    'Expired RFQ Check', 'Testing submit_quotation block when RFQ response_deadline has passed.',
    v_svc_date_free, 100, 80000, 'Lakeshore, Dhaka', now() + interval '48 hours'
  );
  RESET ROLE;
  UPDATE public.rfqs SET response_deadline = now() - interval '1 hour' WHERE id = v_rfq_exp_id;

  PERFORM set_config('request.jwt.claim.sub', v_vend_basic_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_basic_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.submit_quotation(v_rfq_main_id, 200000, v_items_main, NULL, NULL, NULL, now() + interval '5 days');
  EXCEPTION WHEN OTHERS THEN v_q_wrong_vend_blk := SQLERRM LIKE 'FORBIDDEN:%'; END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_vend_prem_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_prem_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.submit_quotation(v_rfq_exp_id, 85000, '[{"title":"Decor","description":"","quantity":1,"unit_price":85000}]'::jsonb, NULL, NULL, NULL, now() + interval '5 days');
  EXCEPTION WHEN OTHERS THEN
    v_q_expired_rfq_blk := SQLERRM LIKE 'INVALID_STATE_TRANSITION:%' AND lower(SQLERRM) LIKE '%rfq expired%';
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_vend_free_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_free_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.submit_quotation(v_rfq_main_id, 199999, v_items_main, NULL, NULL, NULL, now() + interval '5 days');
  EXCEPTION WHEN OTHERS THEN v_q_mismatch_blk := SQLERRM LIKE 'VALIDATION_ERROR:%'; END;

  BEGIN
    PERFORM public.submit_quotation(v_rfq_main_id, 200000, v_items_main, NULL, NULL, NULL, now() + interval '35 days');
  EXCEPTION WHEN OTHERS THEN v_q_bad_valid_blk := SQLERRM LIKE 'VALIDATION_ERROR:%'; END;

  -- Real submit_quotation on v_rfq_main_id (worked 2,00,000 example)
  v_q_main_id := public.submit_quotation(
    v_rfq_main_id, 200000, v_items_main,
    'Includes crockery call 01711223344', 'Venue power backup', 'Standard terms email me@vendor.bd',
    now() + interval '7 days'
  );

  BEGIN
    PERFORM public.submit_quotation(v_rfq_main_id, 200000, v_items_main, NULL, NULL, NULL, now() + interval '7 days');
  EXCEPTION WHEN OTHERS THEN v_q_second_blk := SQLERRM LIKE 'INVALID_STATE_TRANSITION:%'; END;
  RESET ROLE;

  INSERT INTO pg_temp.s7_verify_results VALUES (
    6,
    CASE WHEN v_vec_ok AND v_q_wrong_vend_blk AND v_q_expired_rfq_blk AND v_q_mismatch_blk AND v_q_bad_valid_blk AND v_q_second_blk AND v_q_main_id IS NOT NULL
         THEN 'PASS' ELSE 'FAIL' END,
    'Line-item sum vectors & submit_quotation guards',
    format('vec=%s(%s) wrongV=%s expRfq=%s mismatch=%s badVal=%s second=%s',
      v_vec_ok, v_vec_fail, v_q_wrong_vend_blk, v_q_expired_rfq_blk, v_q_mismatch_blk, v_q_bad_valid_blk, v_q_second_blk)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 7: vendor_free quotation quota (5/6) & free revisions (0 quota)
  -- --------------------------------------------------------------------------
  INSERT INTO public.subscription_usage (subscriber_id, period_month, quotations_submitted_count)
  VALUES (v_vend_free_uid, (date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka')::date), 4)
  ON CONFLICT (subscriber_id, period_month) DO UPDATE
  SET quotations_submitted_count = 4;

  PERFORM set_config('request.jwt.claim.sub', v_vend_free_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_free_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_q_neg_id := public.submit_quotation(
    v_rfq_tent_id, 200000, v_items_main, NULL, NULL, NULL, now() + interval '7 days'
  );
  v_vq_5_ok := v_q_neg_id IS NOT NULL;

  -- Create another sent RFQ for vend_free to test 6th quota block
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_rfq_wd_id := public.send_rfq(
    v_evt_inprog_id, v_vend_free_id, NULL, v_cat_decor,
    'Withdraw & 6th Quote RFQ', 'RFQ used to verify 6th quotation quota block then withdraw.',
    v_svc_date_free, 100, 90000, 'Lakeshore, Dhaka', now() + interval '48 hours'
  );
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_vend_free_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_free_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.submit_quotation(v_rfq_wd_id, 85000, '[{"title":"Decor","description":"","quantity":1,"unit_price":85000}]'::jsonb, NULL, NULL, NULL, now() + interval '7 days');
  EXCEPTION WHEN OTHERS THEN
    v_vq_6_blk := SQLERRM LIKE 'QUOTA_EXCEEDED:%';
  END;
  RESET ROLE;

  -- Counter + revise while count is 5 MUST succeed WITHOUT consuming quota!
  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.counter_quotation(v_q_neg_id, 190000, 'Counter 1 call +8801711223344');
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_vend_free_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_free_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.revise_quotation(v_q_neg_id, 195000, '[{"title":"Revised Package","description":"","quantity":1,"unit_price":195000}]'::jsonb, 'Revision 2 note test@mail.bd', now() + interval '7 days');
  RESET ROLE;

  SELECT quotations_submitted_count INTO v_vq_count_after
  FROM public.subscription_usage
  WHERE subscriber_id = v_vend_free_uid
    AND period_month = (date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka')::date);
  v_vq_rev_free_ok := (v_vq_count_after = 5);

  INSERT INTO pg_temp.s7_verify_results VALUES (
    7,
    CASE WHEN v_vq_5_ok AND v_vq_6_blk AND v_vq_rev_free_ok THEN 'PASS' ELSE 'FAIL' END,
    'vendor_free 5/6 quotation quota & zero-quota revisions',
    format('q5=%s q6Blk=%s revFreeCount5=%s (cnt=%s)', v_vq_5_ok, v_vq_6_blk, v_vq_rev_free_ok, v_vq_count_after)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 8: Max 5 versions (4 counters + 4 revisions), block counter at rev 5, withdraw
  -- --------------------------------------------------------------------------
  -- Trying to revise v_q_neg_id when it is NOT countered_by_company must fail
  PERFORM set_config('request.jwt.claim.sub', v_vend_free_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_free_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.revise_quotation(v_q_neg_id, 195000, '[{"title":"Revised Package","description":"","quantity":1,"unit_price":195000}]'::jsonb, NULL, NULL);
  EXCEPTION WHEN OTHERS THEN
    v_rev_before_ctr_blk := SQLERRM LIKE 'INVALID_STATE_TRANSITION:%';
  END;
  RESET ROLE;

  -- Complete cycles 2->3, 3->4, 4->5
  FOR i IN 2..4 LOOP
    PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.counter_quotation(v_q_neg_id, 190000 - i * 1000, 'Counter ' || i);
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_vend_free_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_free_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.revise_quotation(v_q_neg_id, 194000 - i * 1000, jsonb_build_array(jsonb_build_object('title','Rev Item','description','','quantity',1,'unit_price',194000 - i * 1000)), 'Rev ' || (i + 1), now() + interval '7 days');
    RESET ROLE;
  END LOOP;

  SELECT revision_number = 5 INTO v_rev5_ok FROM public.quotations WHERE id = v_q_neg_id;

  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.counter_quotation(v_q_neg_id, 175000, '6th round attempt');
  EXCEPTION WHEN OTHERS THEN
    v_ctr_at_5_blk := SQLERRM LIKE 'INVALID_STATE_TRANSITION:%';
  END;
  RESET ROLE;

  -- Withdraw v_q_neg_id -> quotation withdrawn & rfq declined with redacted decline_reason
  PERFORM set_config('request.jwt.claim.sub', v_vend_free_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_free_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.withdraw_quotation(v_q_neg_id, 'Cannot match price contact t.me/vend_free');
  RESET ROLE;

  SELECT
    q.status = 'withdrawn'
    AND r.status = 'declined'
    AND position('[Contact shared' in r.decline_reason) > 0
  INTO v_withdraw_ok
  FROM public.quotations q JOIN public.rfqs r ON r.id = q.rfq_id
  WHERE q.id = v_q_neg_id;

  SELECT
    position('[Contact shared' in (negotiation_history -> 1 ->> 'note')) > 0
    AND position('[Contact shared' in (negotiation_history -> 2 ->> 'note')) > 0
    AND position('[Contact shared' in (negotiation_history -> 9 ->> 'note')) > 0
  INTO v_hist_redacted_ok
  FROM public.quotations WHERE id = v_q_neg_id;

  INSERT INTO pg_temp.s7_verify_results VALUES (
    8,
    CASE WHEN v_rev_before_ctr_blk AND v_rev5_ok AND v_ctr_at_5_blk AND v_withdraw_ok AND v_hist_redacted_ok
         THEN 'PASS' ELSE 'FAIL' END,
    'Max 5 quotation versions, counter block at v5, revise-only-after-counter, withdraw & history redaction',
    format('revBlk=%s rev5=%s ctr5Blk=%s wd=%s histRed=%s',
      v_rev_before_ctr_blk, v_rev5_ok, v_ctr_at_5_blk, v_withdraw_ok, v_hist_redacted_ok)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 9: accept_quotation atomic booking + 3 Track 2 milestones + commission snapshots
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_accept_json := public.accept_quotation(v_q_main_id);
  v_bkg_free_id := (v_accept_json ->> 'booking_id')::uuid;

  BEGIN
    PERFORM public.accept_quotation(v_q_main_id);
  EXCEPTION WHEN OTHERS THEN
    v_second_accept_blk := SQLERRM LIKE 'INVALID_STATE_TRANSITION:%';
  END;
  RESET ROLE;

  -- Check worked 2,00,000 example at vendor_free 5.00%
  SELECT
    (SELECT count(*) FROM public.escrow_milestones WHERE booking_id = v_bkg_free_id AND track = 'company_to_vendor') = 3
    AND (SELECT array_agg(gross_amount ORDER BY sequence_order) FROM public.escrow_milestones WHERE booking_id = v_bkg_free_id AND track = 'company_to_vendor') = ARRAY[60000.00, 80000.00, 60000.00]::numeric[]
    AND (SELECT array_agg(commission_amount ORDER BY sequence_order) FROM public.escrow_milestones WHERE booking_id = v_bkg_free_id AND track = 'company_to_vendor') = ARRAY[3000.00, 4000.00, 3000.00]::numeric[]
    AND (SELECT array_agg(net_payout_amount ORDER BY sequence_order) FROM public.escrow_milestones WHERE booking_id = v_bkg_free_id AND track = 'company_to_vendor') = ARRAY[57000.00, 76000.00, 57000.00]::numeric[]
    AND (SELECT bool_and(gross_amount = commission_amount + net_payout_amount) FROM public.escrow_milestones WHERE booking_id = v_bkg_free_id)
  INTO v_worked_ok;

  SELECT
    b.status = 'pending_advance'
    AND b.agreed_amount = 200000.00
    AND b.commission_rate_pct = 5.00
    AND b.delivery_address = 'House 12, Road 7, Cantonment, Dhaka 1206'
    AND b.booking_reference LIKE 'BK-%'
  INTO v_addr_ok
  FROM public.bookings b WHERE b.id = v_bkg_free_id;

  SELECT
    (SELECT array_agg(due_date ORDER BY sequence_order) FROM public.escrow_milestones WHERE booking_id = v_bkg_free_id)
    = ARRAY[v_dhaka_today, v_svc_date_free - 7, v_svc_date_free]::date[]
  INTO v_due_ok;

  -- Also accept a vendor_basic (3.00%) and vendor_premium (1.50%) quotation
  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_rfq_basic_id := public.send_rfq(
    v_evt_awarded_id, v_vend_basic_id, v_svc_basic_id, v_cat_decor,
    'Basic Vendor Decor RFQ', 'Stage floral decor package for awarded wedding event.',
    v_svc_date_free, 1, 85000, 'Sena Malancha, Dhaka', now() + interval '48 hours'
  );
  v_rfq_prem_id := public.send_rfq(
    v_evt_awarded_id, v_vend_prem_id, v_svc_prem_id, v_cat_catering,
    'Premium Vendor Catering RFQ', 'Secondary catering package for awarded wedding event.',
    v_svc_date_free, 1, 150000, 'Sena Malancha, Dhaka', now() + interval '48 hours'
  );
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_vend_basic_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_basic_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_q_basic_id := public.submit_quotation(v_rfq_basic_id, 85000, '[{"title":"Stage Decor","description":"","quantity":1,"unit_price":85000}]'::jsonb, NULL, NULL, NULL, now() + interval '7 days');
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_vend_prem_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_prem_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_q_prem_id := public.submit_quotation(v_rfq_prem_id, 150000, '[{"title":"Royal Catering","description":"","quantity":1,"unit_price":150000}]'::jsonb, NULL, NULL, NULL, now() + interval '7 days');
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_bkg_basic_id := (public.accept_quotation(v_q_basic_id) ->> 'booking_id')::uuid;
  v_bkg_prem_id  := (public.accept_quotation(v_q_prem_id) ->> 'booking_id')::uuid;
  RESET ROLE;

  SELECT
    (SELECT commission_rate_pct FROM public.bookings WHERE id = v_bkg_basic_id) = 3.00
    AND (SELECT commission_rate_pct FROM public.bookings WHERE id = v_bkg_prem_id) = 1.50
  INTO v_rates_ok;

  INSERT INTO pg_temp.s7_verify_results VALUES (
    9,
    CASE WHEN v_worked_ok AND v_addr_ok AND v_due_ok AND v_rates_ok AND v_second_accept_blk
         THEN 'PASS' ELSE 'FAIL' END,
    'accept_quotation booking + Track 2 2,00,000 worked example + vendor free/basic/premium commission snapshots',
    format('worked=%s addr=%s due=%s rates=%s secondBlk=%s', v_worked_ok, v_addr_ok, v_due_ok, v_rates_ok, v_second_accept_blk)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 10: accept_quotation guards (expired, non-owner, susp vendor, blocked date, confirmed conflict vs pending_advance allowed)
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_rfq_guard_id := public.send_rfq(
    v_evt_inprog_id, v_vend_basic_id, v_svc_basic_id, v_cat_decor,
    'Accept Guards RFQ', 'RFQ used to test expired/nonowner/suspended/blocked/confirmed guards.',
    v_svc_date_conf, 1, 50000, 'Lakeshore, Dhaka', now() + interval '48 hours'
  );
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_vend_basic_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_basic_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_q_guard_id := public.submit_quotation(v_rfq_guard_id, 50000, '[{"title":"Guard Test","description":"","quantity":1,"unit_price":50000}]'::jsonb, NULL, NULL, NULL, now() + interval '7 days');
  RESET ROLE;

  -- 10a: Non-owner accept
  PERFORM set_config('request.jwt.claim.sub', v_comp_other_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_other_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.accept_quotation(v_q_guard_id);
  EXCEPTION WHEN OTHERS THEN v_acc_nonowner_blk := SQLERRM LIKE 'FORBIDDEN:%'; END;
  RESET ROLE;

  -- 10b: Expired quotation
  UPDATE public.quotations SET valid_until = now() - interval '1 minute' WHERE id = v_q_guard_id;
  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.accept_quotation(v_q_guard_id);
  EXCEPTION WHEN OTHERS THEN v_acc_exp_blk := SQLERRM LIKE 'INVALID_STATE_TRANSITION:%'; END;
  RESET ROLE;
  UPDATE public.quotations SET valid_until = now() + interval '7 days' WHERE id = v_q_guard_id;

  -- 10c: Suspended vendor (is_active = false)
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);
  UPDATE public.profiles SET is_active = false WHERE id = v_vend_basic_uid;
  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.accept_quotation(v_q_guard_id);
  EXCEPTION WHEN OTHERS THEN v_acc_susp_blk := SQLERRM LIKE 'VERIFICATION_REQUIRED:%'; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);
  UPDATE public.profiles SET is_active = true WHERE id = v_vend_basic_uid;

  -- 10d: Blocked date on vendor_availability
  INSERT INTO public.vendor_availability (vendor_id, available_date, status, note)
  VALUES (v_vend_basic_id, v_svc_date_conf, 'blocked', 'Blocked after RFQ sent');
  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.accept_quotation(v_q_guard_id);
  EXCEPTION WHEN OTHERS THEN v_acc_blocked_blk := SQLERRM LIKE 'DATE_UNAVAILABLE:%'; END;
  RESET ROLE;
  DELETE FROM public.vendor_availability WHERE vendor_id = v_vend_basic_id AND available_date = v_svc_date_conf;

  -- 10e: Conflicting confirmed booking on same vendor & date
  INSERT INTO public.bookings (booking_reference, event_id, company_id, vendor_id, rfq_id, quotation_id, service_date, agreed_amount, commission_rate_pct, delivery_address, status, confirmed_at)
  VALUES ('BK-CONF-TEST', v_evt_awarded_id, v_comp_win_id, v_vend_basic_id, v_rfq_can_id, v_q_can_id, v_svc_date_conf, 50000, 3.00, 'Other hall', 'confirmed', now())
  RETURNING id INTO v_bkg_conf_id;
  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.accept_quotation(v_q_guard_id);
  EXCEPTION WHEN OTHERS THEN v_acc_confirmed_blk := SQLERRM LIKE 'DATE_UNAVAILABLE:%'; END;
  RESET ROLE;

  -- 10f: pending_advance booking of another company on same date does NOT block!
  UPDATE public.bookings SET status = 'pending_advance', confirmed_at = NULL WHERE id = v_bkg_conf_id;
  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_bkg_pend_id := (public.accept_quotation(v_q_guard_id) ->> 'booking_id')::uuid;
  v_acc_pend_adv_ok := v_bkg_pend_id IS NOT NULL;
  RESET ROLE;

  INSERT INTO pg_temp.s7_verify_results VALUES (
    10,
    CASE WHEN v_acc_nonowner_blk AND v_acc_exp_blk AND v_acc_susp_blk AND v_acc_blocked_blk AND v_acc_confirmed_blk AND v_acc_pend_adv_ok
         THEN 'PASS' ELSE 'FAIL' END,
    'accept_quotation guards (non-owner, expired, suspended, blocked, confirmed conflict vs pending_advance ok)',
    format('non=%s exp=%s susp=%s blk=%s confBlk=%s pendOk=%s',
      v_acc_nonowner_blk, v_acc_exp_blk, v_acc_susp_blk, v_acc_blocked_blk, v_acc_confirmed_blk, v_acc_pend_adv_ok)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 11: Host & cross-party RLS isolation (bookings, rfqs, quotations, Track 2 milestones)
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_host_rfqs_cnt FROM public.rfqs WHERE event_id = v_evt_awarded_id;
  SELECT count(*) INTO v_host_q_cnt FROM public.quotations WHERE rfq_id = v_rfq_main_id;
  SELECT count(*) INTO v_host_bkg_cnt FROM public.bookings WHERE event_id = v_evt_awarded_id;
  SELECT count(*) INTO v_host_t2_mil_cnt FROM public.escrow_milestones WHERE event_id = v_evt_awarded_id AND track = 'company_to_vendor';
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_comp_other_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_other_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_other_t2_mil_cnt FROM public.escrow_milestones WHERE booking_id = v_bkg_free_id;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_payer_t2_mil_cnt FROM public.escrow_milestones WHERE booking_id = v_bkg_free_id;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_vend_free_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_free_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_payee_t2_mil_cnt FROM public.escrow_milestones WHERE booking_id = v_bkg_free_id;
  RESET ROLE;

  INSERT INTO pg_temp.s7_verify_results VALUES (
    11,
    CASE WHEN v_host_rfqs_cnt = 0 AND v_host_q_cnt = 0 AND v_host_bkg_cnt = 0 AND v_host_t2_mil_cnt = 0
          AND v_other_t2_mil_cnt = 0 AND v_payer_t2_mil_cnt = 3 AND v_payee_t2_mil_cnt = 3
         THEN 'PASS' ELSE 'FAIL' END,
    'D2 Host margin isolation & Track 2 milestone RLS',
    format('host(rfq=%s q=%s bkg=%s t2=%s) otherT2=%s payer=%s payee=%s',
      v_host_rfqs_cnt, v_host_q_cnt, v_host_bkg_cnt, v_host_t2_mil_cnt, v_other_t2_mil_cnt, v_payer_t2_mil_cnt, v_payee_t2_mil_cnt)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 12: D9 company_awarded_events & event_attachments access
  -- --------------------------------------------------------------------------
  SELECT
    NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'company_awarded_events'
        AND column_name IN ('host_id', 'budget_min', 'budget_max', 'cancellation_reason', 'phone')
    )
  INTO v_cae_cols_safe;

  PERFORM set_config('request.jwt.claim.sub', v_comp_win_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_win_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_cae_win_cnt FROM public.company_awarded_events WHERE id IN (v_evt_awarded_id, v_evt_inprog_id);
  SELECT count(*) INTO v_att_win_cnt FROM public.event_attachments WHERE id = v_att_id;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_comp_other_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_other_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_cae_other_cnt FROM public.company_awarded_events WHERE id IN (v_evt_awarded_id, v_evt_inprog_id);
  SELECT count(*) INTO v_att_other_cnt FROM public.event_attachments WHERE id = v_att_id;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_cae_host_cnt FROM public.company_awarded_events WHERE id IN (v_evt_awarded_id, v_evt_inprog_id);
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_vend_free_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_free_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_cae_vend_cnt FROM public.company_awarded_events WHERE id IN (v_evt_awarded_id, v_evt_inprog_id);
  RESET ROLE;

  SET LOCAL ROLE anon;
  BEGIN
    SELECT count(*) INTO v_cae_anon_cnt FROM public.company_awarded_events WHERE id IN (v_evt_awarded_id, v_evt_inprog_id);
  EXCEPTION WHEN insufficient_privilege THEN
    v_cae_anon_cnt := 0;
  END;
  RESET ROLE;

  INSERT INTO pg_temp.s7_verify_results VALUES (
    12,
    CASE WHEN v_cae_cols_safe AND v_cae_win_cnt = 2 AND v_att_win_cnt = 1
          AND v_cae_other_cnt = 0 AND v_att_other_cnt = 0
          AND v_cae_host_cnt = 0 AND v_cae_vend_cnt = 0 AND v_cae_anon_cnt = 0
         THEN 'PASS' ELSE 'FAIL' END,
    'D9 company_awarded_events view & event_attachments awarded-company isolation',
    format('colsSafe=%s win=%s attWin=%s oth=%s attOth=%s host=%s vend=%s anon=%s',
      v_cae_cols_safe, v_cae_win_cnt, v_att_win_cnt, v_cae_other_cnt, v_att_other_cnt, v_cae_host_cnt, v_cae_vend_cnt, v_cae_anon_cnt)
  );

  -- Clean up all synthetic test data in FK-safe order
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);

  DELETE FROM public.escrow_milestones
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s7-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s7-verify.plankori.local');
  DELETE FROM public.bookings
  WHERE company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s7-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s7-verify.plankori.local');
  DELETE FROM public.rfqs
  WHERE company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s7-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s7-verify.plankori.local');
  DELETE FROM public.events
  WHERE host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s7-verify.plankori.local');
  DELETE FROM auth.users WHERE email LIKE '%@s7-verify.plankori.local';

  FOR v_rec IN SELECT * FROM pg_temp.s7_verify_results ORDER BY check_no LOOP
    RAISE NOTICE '[%] Check % — % (%)', v_rec.status, v_rec.check_no, v_rec.check_name, v_rec.details;
  END LOOP;
END;
$$;

SELECT check_no, status, check_name, details
FROM pg_temp.s7_verify_results
ORDER BY check_no;
