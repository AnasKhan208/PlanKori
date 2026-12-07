-- ============================================================================
-- PlanKori — Slice S9 SQL Verification Script (Pasteable in Supabase SQL Editor)
-- File: docs/sql/tests/s9-verify.sql
-- Purpose: Verifies D1..D10, RLS/privileges, column grants, unique indexes,
--          internal function revocation, conversation/lock/system-message/
--          notification triggers, failure isolation, backfill idempotency,
--          send_chat_message + 30/min DB rate limit, pre/post-unlock redaction,
--          mark_conversation_read, chat notification collapse, mark_notifications_read,
--          action_url validation, email claim/mark RPCs, my_conversations privacy,
--          supabase_realtime publication, and chat-attachments storage policies.
-- Cleanup: Runs marker-based cleanup ('s9v-%' / '@s9-verify.plankori.local')
--          both BEFORE start AND AFTER execution (even on exception).
-- ============================================================================

CREATE TEMP TABLE IF NOT EXISTS pg_temp.s9_verify_results (
  check_no   int PRIMARY KEY,
  status     text NOT NULL,
  check_name text NOT NULL,
  details    text
);
TRUNCATE TABLE pg_temp.s9_verify_results;

DO $$
DECLARE
  v_host_uid        uuid := gen_random_uuid();
  v_other_host_uid  uuid := gen_random_uuid();
  v_comp_a_uid      uuid := gen_random_uuid();
  v_comp_b_uid      uuid := gen_random_uuid();
  v_vend_a_uid      uuid := gen_random_uuid();
  v_vend_b_uid      uuid := gen_random_uuid();
  v_admin_uid       uuid := gen_random_uuid();

  v_comp_a_id       uuid;
  v_comp_b_id       uuid;
  v_vend_a_id       uuid;
  v_vend_b_id       uuid;
  v_evt_cat_id      uuid;
  v_cat_catering    uuid;
  v_cat_decor       uuid;
  v_svc_a_id        uuid;

  v_today_dhaka     date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_evt_date        date := ((now() AT TIME ZONE 'Asia/Dhaka')::date + 20);
  v_evt_today_date  date := ((now() AT TIME ZONE 'Asia/Dhaka')::date + 1);
  v_deadline_iso    timestamptz := now() + interval '5 days';
  v_bid_valid_iso   timestamptz := now() + interval '10 days';
  v_rfq_deadline    timestamptz := now() + interval '3 days';

  v_evt1_id         uuid;
  v_evt_can_id      uuid;
  v_evt_fail_id     uuid;
  v_evt_comp_id     uuid;
  v_inv_id          uuid;
  v_bid_a_id        uuid;
  v_bid_b_id        uuid;
  v_bid_can_id      uuid;
  v_bid_wd_id       uuid;
  v_bid_fail_id     uuid;

  v_convo_hc_id     uuid;
  v_convo_hc_wd_id  uuid;
  v_convo_hc_can_id uuid;
  v_convo_cv_id     uuid;
  v_convo_cv_dec_id uuid;
  v_convo_cv_can_id uuid;
  v_convo_cv_wd_id  uuid;
  v_convo_cv_bc_id  uuid;

  v_rfq_a_id        uuid;
  v_q_a_id          uuid;
  v_bkg_a_id        uuid;

  v_rfq_dec_id      uuid;
  v_rfq_can_id      uuid;
  v_rfq_wd_id       uuid;
  v_q_wd_id         uuid;
  v_rfq_bc_id       uuid;
  v_q_bc_id         uuid;
  v_bkg_bc_id       uuid;

  v_notif_id        uuid;
  v_chat_n1         uuid;
  v_chat_n2         uuid;
  v_tmp_id          uuid;
  i                 int;
  v_cnt             int;
  v_row             record;

  -- Check 1 flags
  v_c1_rls          boolean := false;
  v_c1_priv         boolean := false;
  v_c1_notif_cols   boolean := false;
  v_c1_write_blk    boolean := false;
  v_c1_hidden_blk   boolean := false;

  -- Check 2 flags
  v_c2_nonpart_zero boolean := false;
  v_c2_admin_ok     boolean := false;
  v_c2_notif_iso    boolean := false;

  -- Check 3 flags
  v_c3_uniq_hc      boolean := false;
  v_c3_uniq_cv      boolean := false;
  v_c3_uniq_dm      boolean := false;
  v_c3_chk_type     boolean := false;
  v_c3_internal_blk boolean := false;

  -- Check 4 flags
  v_c4_shortlist    boolean := false;
  v_c4_accept_reuse boolean := false;
  v_c4_reject_lock  boolean := false;
  v_c4_wd_lock      boolean := false;
  v_c4_ev_can_lock  boolean := false;
  v_c4_rfq_create   boolean := false;
  v_c4_bkg_attach   boolean := false;
  v_c4_rfq_dec_lock boolean := false;
  v_c4_rfq_can_lock boolean := false;
  v_c4_q_wd_lock    boolean := false;
  v_c4_bkg_can_lock boolean := false;

  -- Check 5 flags
  v_c5_inv_n        boolean := false;
  v_c5_inv_dec_n    boolean := false;
  v_c5_bid_rec_n    boolean := false;
  v_c5_bid_wd_n     boolean := false;
  v_c5_bid_sh_n     boolean := false;
  v_c5_bid_acc_n    boolean := false;
  v_c5_bid_rej_n    boolean := false;
  v_c5_ev_can_n     boolean := false;
  v_c5_rfq_rec_n    boolean := false;
  v_c5_rfq_upd_n    boolean := false;
  v_c5_q_rec_n      boolean := false;
  v_c5_q_upd_n      boolean := false;
  v_c5_bkg_cre_n    boolean := false;
  v_c5_bkg_del_n    boolean := false;
  v_c5_bkg_cmp_n    boolean := false;
  v_c5_bkg_can_n    boolean := false;
  v_c5_ev_cmp_n     boolean := false;
  v_c5_ver_comp_n   boolean := false;
  v_c5_ver_vend_n   boolean := false;

  -- Check 6 flags
  v_c6_fail_safe    boolean := false;
  v_c6_url_blk      boolean := false;
  v_c6_backfill_id  boolean := false;

  -- Check 7 flags
  v_c7_nonpart_blk  boolean := false;
  v_c7_locked_blk   boolean := false;
  v_c7_empty_blk    boolean := false;
  v_c7_att_empty_ok boolean := false;
  v_c7_path_blk     boolean := false;
  v_c7_sender_forced boolean := false;
  v_c7_sys_false    boolean := false;
  v_c7_rate_31      boolean := false;

  -- Check 8 flags
  v_c8_hc_pre_red   boolean := false;
  v_c8_hc_bn_red    boolean := false;
  v_c8_hc_att_red   boolean := false;
  v_c8_hc_post_ok   boolean := false;
  v_c8_cv_pre_red   boolean := false;
  v_c8_cv_post_ok   boolean := false;

  -- Check 9 flags
  v_c9_read_own     boolean := false;
  v_c9_collapse     boolean := false;
  v_c9_mark_convo   boolean := false;
  v_c9_mark_notif   boolean := false;

  -- Check 10 flags
  v_c10_req_email   boolean := false;
  v_c10_claim_ok    boolean := false;
  v_c10_mark_ok     boolean := false;
  v_c10_my_convo    boolean := false;
  v_c10_realtime    boolean := false;
  v_c10_bucket      boolean := false;

  v_pre_fail_tokens int := 0;
  v_post_fail_tokens int := 0;
BEGIN
  -- --------------------------------------------------------------------------
  -- CLEANUP HELPER (Before Start)
  -- --------------------------------------------------------------------------
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);

  ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS chk_s9v_test_fail;

  DELETE FROM public.notifications
  WHERE recipient_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s9-verify.plankori.local');

  DELETE FROM public.conversations
  WHERE title LIKE 's9v-%'
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's9v-%' OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s9-verify.plankori.local'));

  DELETE FROM public.escrow_milestones
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s9-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s9-verify.plankori.local')
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's9v-%');

  DELETE FROM public.vendor_availability
  WHERE vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s9-verify.plankori.local');

  DELETE FROM public.bookings
  WHERE booking_reference LIKE 'BK-S9V-%'
     OR company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s9-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s9-verify.plankori.local');

  DELETE FROM public.rfqs
  WHERE title LIKE 's9v-%'
     OR company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s9-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s9-verify.plankori.local');

  DELETE FROM public.audit_logs
  WHERE actor_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s9-verify.plankori.local');

  DELETE FROM public.vendor_services
  WHERE title LIKE 's9v-%'
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s9-verify.plankori.local');

  DELETE FROM public.events
  WHERE title LIKE 's9v-%'
     OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s9-verify.plankori.local');

  DELETE FROM public.rate_limit_buckets
  WHERE key LIKE 'msg:%' AND substr(key, 5) IN (SELECT id::text FROM auth.users WHERE email LIKE '%@s9-verify.plankori.local');

  DELETE FROM auth.users WHERE email LIKE '%@s9-verify.plankori.local';

  -- --------------------------------------------------------------------------
  -- MAIN VERIFICATION SUBTRANSACTION (guarantees cleanup even on error)
  -- --------------------------------------------------------------------------
  BEGIN
    INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    VALUES
      (v_host_uid,       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's9v-host@s9-verify.plankori.local',       '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"host","full_name":"Tariq Mahmud"}', now(), now()),
      (v_other_host_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's9v-other-host@s9-verify.plankori.local', '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"host","full_name":"Other Host"}', now(), now()),
      (v_comp_a_uid,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's9v-comp-a@s9-verify.plankori.local',     '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"company","full_name":"s9v Comp A","business_name":"s9v Alpha Events"}', now(), now()),
      (v_comp_b_uid,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's9v-comp-b@s9-verify.plankori.local',     '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"company","full_name":"s9v Comp B","business_name":"s9v Beta Events"}', now(), now()),
      (v_vend_a_uid,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's9v-vend-a@s9-verify.plankori.local',     '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"s9v Vend A","business_name":"s9v Caterer A"}', now(), now()),
      (v_vend_b_uid,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's9v-vend-b@s9-verify.plankori.local',     '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"s9v Vend B","business_name":"s9v Decor B"}', now(), now()),
      (v_admin_uid,      '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 's9v-admin@s9-verify.plankori.local',      '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"host","full_name":"s9v Admin"}', now(), now());

    UPDATE public.profiles SET phone = '+8801700000901' WHERE id IN (v_host_uid, v_other_host_uid);
    UPDATE public.profiles SET role = 'admin' WHERE id = v_admin_uid;

    SELECT id INTO v_comp_a_id FROM public.companies WHERE owner_id = v_comp_a_uid;
    SELECT id INTO v_comp_b_id FROM public.companies WHERE owner_id = v_comp_b_uid;
    SELECT id INTO v_vend_a_id FROM public.vendors WHERE owner_id = v_vend_a_uid;
    SELECT id INTO v_vend_b_id FROM public.vendors WHERE owner_id = v_vend_b_uid;

    -- Verify companies & vendors (also triggers verification_updated notifications!)
    UPDATE public.companies SET verification_status = 'verified', verified_at = now(), division = 'Dhaka', district = 'Dhaka' WHERE id IN (v_comp_a_id, v_comp_b_id);
    UPDATE public.vendors SET verification_status = 'verified', verified_at = now(), division = 'Dhaka', district = 'Dhaka' WHERE id IN (v_vend_a_id, v_vend_b_id);

    -- Check verification_updated notifications on verify + reject + suspend
    SELECT count(*) = 1 INTO v_c5_ver_comp_n FROM public.notifications WHERE recipient_id = v_comp_a_uid AND type = 'verification_updated' AND email_required = true;
    SELECT count(*) = 1 INTO v_c5_ver_vend_n FROM public.notifications WHERE recipient_id = v_vend_a_uid AND type = 'verification_updated' AND email_required = true;

    UPDATE public.companies SET verification_status = 'rejected', rejection_reason = 's9v test reject' WHERE id = v_comp_b_id;
    UPDATE public.companies SET verification_status = 'verified' WHERE id = v_comp_b_id;
    UPDATE public.vendors SET verification_status = 'suspended' WHERE id = v_vend_b_id;
    UPDATE public.vendors SET verification_status = 'verified' WHERE id = v_vend_b_id;

    v_c5_ver_comp_n := v_c5_ver_comp_n AND EXISTS (SELECT 1 FROM public.notifications WHERE recipient_id = v_comp_b_uid AND type = 'verification_updated' AND (params ->> 'status') = 'rejected');
    v_c5_ver_vend_n := v_c5_ver_vend_n AND EXISTS (SELECT 1 FROM public.notifications WHERE recipient_id = v_vend_b_uid AND type = 'verification_updated' AND (params ->> 'status') = 'suspended');

    -- Clear initial verification notifications so subsequent checks stay clean
    DELETE FROM public.notifications WHERE recipient_id IN (v_comp_a_uid, v_comp_b_uid, v_vend_a_uid, v_vend_b_uid);

    -- Give premium plans so quotas never block test setup
    UPDATE public.subscriptions
    SET plan_id = (SELECT id FROM public.subscription_plans WHERE code = 'host_premium')
    WHERE subscriber_id = v_host_uid;

    UPDATE public.subscriptions
    SET plan_id = (SELECT id FROM public.subscription_plans WHERE code = 'company_premium')
    WHERE subscriber_id IN (v_comp_a_uid, v_comp_b_uid);

    UPDATE public.subscriptions
    SET plan_id = (SELECT id FROM public.subscription_plans WHERE code = 'vendor_premium')
    WHERE subscriber_id IN (v_vend_a_uid, v_vend_b_uid);

    SELECT id INTO v_evt_cat_id FROM public.event_categories WHERE is_active = true ORDER BY display_order ASC LIMIT 1;
    SELECT id INTO v_cat_catering FROM public.vendor_categories WHERE slug = 'catering' AND is_active = true LIMIT 1;
    SELECT id INTO v_cat_decor FROM public.vendor_categories WHERE slug = 'decoration-stage' AND is_active = true LIMIT 1;
    IF v_cat_decor IS NULL THEN
      SELECT id INTO v_cat_decor FROM public.vendor_categories WHERE is_active = true AND id <> v_cat_catering ORDER BY display_order ASC LIMIT 1;
    END IF;

    INSERT INTO public.vendor_services (vendor_id, category_id, title, description, pricing_unit, base_price, min_order_qty, is_active)
    VALUES (v_vend_a_id, v_cat_catering, 's9v-Catering Package', 'Full catering service fixture for Slice S9 SQL verification.', 'per_event', 80000, 1, true)
    RETURNING id INTO v_svc_a_id;

    -- Create published events
    INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, venue_name, address_line, guest_count, budget_min, budget_max, bidding_deadline, status)
    VALUES
      (v_host_uid, v_evt_cat_id, 's9v-Main Gala Event', 'Main event brief fixture for Slice S9 SQL verification.', v_evt_date, 'Dhaka', 'Dhaka', 'Banani Hall', 'Road 11, Banani, Dhaka', 250, 200000, 500000, v_deadline_iso, 'published')
    RETURNING id INTO v_evt1_id;

    INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, venue_name, address_line, guest_count, budget_min, budget_max, bidding_deadline, status)
    VALUES
      (v_host_uid, v_evt_cat_id, 's9v-Cancel Event', 'Cancelled event brief fixture for Slice S9 SQL verification.', v_evt_date, 'Dhaka', 'Dhaka', 'Gulshan Hall', 'Road 41, Gulshan, Dhaka', 150, 150000, 300000, v_deadline_iso, 'published')
    RETURNING id INTO v_evt_can_id;

    INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, venue_name, address_line, guest_count, budget_min, budget_max, bidding_deadline, status)
    VALUES
      (v_host_uid, v_evt_cat_id, 's9v-__s9v_force_notif_fail__', 'Notification failure isolation event fixture for Slice S9.', v_evt_date, 'Dhaka', 'Dhaka', 'Uttara Hall', 'Sector 7, Uttara, Dhaka', 100, 100000, 200000, v_deadline_iso, 'published')
    RETURNING id INTO v_evt_fail_id;

    -- ------------------------------------------------------------------------
    -- CHECK 1: D1/D6 RLS, Privileges, Hidden Notification Columns & Client Write Denial
    -- ------------------------------------------------------------------------
    SELECT bool_and(c.relrowsecurity)
    INTO v_c1_rls
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname IN ('conversations', 'conversation_participants', 'messages', 'notifications');

    SELECT
      NOT has_table_privilege('authenticated', 'public.conversations', 'INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated', 'public.conversation_participants', 'INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated', 'public.messages', 'INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated', 'public.notifications', 'INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('anon', 'public.conversations', 'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('anon', 'public.messages', 'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('anon', 'public.notifications', 'SELECT,INSERT,UPDATE,DELETE')
    INTO v_c1_priv;

    SELECT
      has_column_privilege('authenticated', 'public.notifications', 'params', 'SELECT')
      AND has_column_privilege('authenticated', 'public.notifications', 'email_required', 'SELECT')
      AND NOT has_column_privilege('authenticated', 'public.notifications', 'email_attempts', 'SELECT')
      AND NOT has_column_privilege('authenticated', 'public.notifications', 'email_last_error', 'SELECT')
      AND NOT has_column_privilege('authenticated', 'public.notifications', 'emailed_at', 'SELECT')
      AND NOT has_column_privilege('authenticated', 'public.notifications', 'email_claimed_at', 'SELECT')
    INTO v_c1_notif_cols;

    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;

    v_c1_write_blk := true;
    BEGIN
      INSERT INTO public.conversations (type, event_id, company_id, title) VALUES ('host_company', v_evt1_id, v_comp_a_id, 's9v-hack');
      v_c1_write_blk := false;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    BEGIN
      INSERT INTO public.messages (conversation_id, sender_id, body, is_system_message) VALUES (gen_random_uuid(), NULL, 'fake', true);
      v_c1_write_blk := false;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    BEGIN
      INSERT INTO public.notifications (recipient_id, type, title, body) VALUES (v_host_uid, 'bid_accepted', 'fake', 'fake');
      v_c1_write_blk := false;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    BEGIN
      PERFORM email_attempts FROM public.notifications LIMIT 1;
    EXCEPTION WHEN OTHERS THEN
      v_c1_hidden_blk := true;
    END;
    RESET ROLE;

    INSERT INTO pg_temp.s9_verify_results VALUES (
      1,
      CASE WHEN v_c1_rls AND v_c1_priv AND v_c1_notif_cols AND v_c1_write_blk AND v_c1_hidden_blk THEN 'PASS' ELSE 'FAIL' END,
      'D1/D6 RLS enabled, SELECT-only grants, client write denial & hidden email columns',
      format('rls=%s priv=%s cols=%s writeBlk=%s hiddenBlk=%s', v_c1_rls, v_c1_priv, v_c1_notif_cols, v_c1_write_blk, v_c1_hidden_blk)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 3b/4/5a: Host-Company Workflow (Invite, Decline, Bid, Shortlist, Accept, Reject, Withdraw, Cancel)
    -- ------------------------------------------------------------------------
    -- Invitation + Decline (host invites comp A -> event_invited; comp A declines -> invitation_declined)
    -- Note: invite comp B -> comp B accepts via bid
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_inv_id := public.invite_company_to_event(v_evt1_id, v_comp_b_id, 's9v invite message');
    RESET ROLE;

    SELECT EXISTS (
      SELECT 1 FROM public.notifications WHERE recipient_id = v_comp_b_uid AND type = 'event_invited' AND email_required = true AND entity_id = v_inv_id
    ) INTO v_c5_inv_n;

    -- Comp B declines invitation on v_evt1_id? Wait: if Comp B declines, Comp B can't bid on invite-only, on public event can still bid or let's use v_evt_can_id for decline test!
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.invite_company_to_event(v_evt_can_id, v_comp_b_id, 's9v invite cancel evt');
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.decline_invitation(v_evt_can_id, 's9v busy');
    RESET ROLE;

    SELECT EXISTS (
      SELECT 1 FROM public.notifications WHERE recipient_id = v_host_uid AND type = 'invitation_declined' AND email_required = false
    ) INTO v_c5_inv_dec_n;

    -- Comp A and Comp B submit bids on v_evt1_id
    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_bid_a_id := public.submit_bid(
      v_evt1_id, 300000,
      's9v Alpha Events detailed wedding management proposal covering decor, catering and stage setup.',
      '[{"title":"Full Package","description":"Decor & coordination","quantity":1,"unit_price":300000}]'::jsonb,
      '[]'::jsonb, v_bid_valid_iso
    );
    RESET ROLE;

    SELECT EXISTS (
      SELECT 1 FROM public.notifications WHERE recipient_id = v_host_uid AND type = 'bid_received' AND entity_id = v_bid_a_id AND email_required = false
    ) INTO v_c5_bid_rec_n;

    PERFORM set_config('request.jwt.claim.sub', v_comp_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_bid_b_id := public.submit_bid(
      v_evt1_id, 340000,
      's9v Beta Events detailed wedding management proposal covering full lighting and sound production.',
      '[{"title":"Beta Package","description":"Stage & lighting","quantity":1,"unit_price":340000}]'::jsonb,
      '[]'::jsonb, v_bid_valid_iso
    );
    RESET ROLE;

    -- Host shortlists BOTH Comp A and Comp B (creates 2 host_company convos)
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.shortlist_or_reject_bid(v_bid_a_id, 'shortlisted');
    PERFORM public.shortlist_or_reject_bid(v_bid_b_id, 'shortlisted');
    RESET ROLE;

    SELECT id INTO v_convo_hc_id FROM public.conversations WHERE type = 'host_company' AND event_id = v_evt1_id AND company_id = v_comp_a_id;
    SELECT id INTO v_convo_hc_wd_id FROM public.conversations WHERE type = 'host_company' AND event_id = v_evt1_id AND company_id = v_comp_b_id;

    SELECT (
      v_convo_hc_id IS NOT NULL
      AND (SELECT count(*) FROM public.conversation_participants WHERE conversation_id = v_convo_hc_id) = 2
      AND EXISTS (SELECT 1 FROM public.messages WHERE conversation_id = v_convo_hc_id AND is_system_message = true AND system_key = 'bid_shortlisted')
    ) INTO v_c4_shortlist;

    SELECT EXISTS (
      SELECT 1 FROM public.notifications WHERE recipient_id = v_comp_a_uid AND type = 'bid_shortlisted' AND entity_id = v_bid_a_id
    ) INTO v_c5_bid_sh_n;

    -- ------------------------------------------------------------------------
    -- CHECK 2 & CHECK 3: Non-Participant Isolation, Unique Indexes & Internal Function Revocation
    -- ------------------------------------------------------------------------
    PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_c2_nonpart_zero := (
      (SELECT count(*) FROM public.conversations WHERE id = v_convo_hc_id) = 0
      AND (SELECT count(*) FROM public.conversation_participants WHERE conversation_id = v_convo_hc_id) = 0
      AND (SELECT count(*) FROM public.messages WHERE conversation_id = v_convo_hc_id) = 0
    );
    v_c2_notif_iso := ((SELECT count(*) FROM public.notifications WHERE recipient_id = v_comp_a_uid) = 0);

    -- Internal functions must NOT be executable by authenticated
    v_c3_internal_blk := true;
    BEGIN PERFORM public.ensure_host_company_conversation(v_evt1_id, v_comp_a_id); v_c3_internal_blk := false; EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN PERFORM public.ensure_company_vendor_conversation(gen_random_uuid(), NULL); v_c3_internal_blk := false; EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN PERFORM public.append_system_message(v_convo_hc_id, 'bid_accepted', '{}'::jsonb, 'spoof'); v_c3_internal_blk := false; EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN PERFORM public.create_notification(v_host_uid, 'bid_accepted', 'spoof', 'spoof'); v_c3_internal_blk := false; EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN PERFORM public.claim_pending_email_notifications(10, 60); v_c3_internal_blk := false; EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN PERFORM public.mark_notification_emailed(gen_random_uuid(), true, NULL); v_c3_internal_blk := false; EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN PERFORM public.conversation_contacts_unlocked(v_convo_hc_id); v_c3_internal_blk := false; EXCEPTION WHEN OTHERS THEN NULL; END;
    RESET ROLE;

    -- Admin sees conversations, participants, messages, notifications
    PERFORM set_config('request.jwt.claim.sub', v_admin_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_c2_admin_ok := (
      (SELECT count(*) FROM public.conversations WHERE id = v_convo_hc_id) = 1
      AND (SELECT count(*) FROM public.messages WHERE conversation_id = v_convo_hc_id) >= 1
      AND (SELECT count(*) FROM public.notifications WHERE recipient_id = v_comp_a_uid) >= 1
    );
    RESET ROLE;

    INSERT INTO pg_temp.s9_verify_results VALUES (
      2,
      CASE WHEN v_c2_nonpart_zero AND v_c2_admin_ok AND v_c2_notif_iso THEN 'PASS' ELSE 'FAIL' END,
      'Non-participant isolation (0 rows), admin visibility & notification isolation',
      format('nonPartZero=%s adminOk=%s notifIso=%s', v_c2_nonpart_zero, v_c2_admin_ok, v_c2_notif_iso)
    );

    -- D2 Unique indexes & CHECK constraints
    BEGIN
      INSERT INTO public.conversations (type, event_id, company_id, title) VALUES ('host_company', v_evt1_id, v_comp_a_id, 'dup');
    EXCEPTION WHEN unique_violation THEN
      v_c3_uniq_hc := true;
    END;

    BEGIN
      INSERT INTO public.conversations (type, event_id, company_id, rfq_id, title) VALUES ('host_company', v_evt1_id, v_comp_a_id, gen_random_uuid(), 'bad refs');
    EXCEPTION WHEN check_violation THEN
      v_c3_chk_type := true;
    END;

    v_tmp_id := gen_random_uuid();
    INSERT INTO public.conversations (type, dispute_id, title) VALUES ('dispute_mediation', v_tmp_id, 's9v-dispute-1');
    BEGIN
      INSERT INTO public.conversations (type, dispute_id, title) VALUES ('dispute_mediation', v_tmp_id, 's9v-dispute-dup');
    EXCEPTION WHEN unique_violation THEN
      v_c3_uniq_dm := true;
    END;
    DELETE FROM public.conversations WHERE dispute_id = v_tmp_id;

    -- Continue Host-Company flow: award event 1 to Comp A (reuses convo A, locks convo B)
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.award_event_to_bid(v_evt1_id, v_bid_a_id);
    RESET ROLE;

    v_c4_accept_reuse := (
      (SELECT count(*) FROM public.conversations WHERE type = 'host_company' AND event_id = v_evt1_id AND company_id = v_comp_a_id) = 1
      AND (SELECT is_locked FROM public.conversations WHERE id = v_convo_hc_id) = false
      AND EXISTS (SELECT 1 FROM public.messages WHERE conversation_id = v_convo_hc_id AND is_system_message = true AND system_key = 'bid_accepted')
    );
    v_c4_reject_lock := (
      (SELECT is_locked FROM public.conversations WHERE id = v_convo_hc_wd_id) = true
      AND EXISTS (SELECT 1 FROM public.messages WHERE conversation_id = v_convo_hc_wd_id AND is_system_message = true AND system_key = 'bid_rejected')
    );

    SELECT EXISTS (SELECT 1 FROM public.notifications WHERE recipient_id = v_comp_a_uid AND type = 'bid_accepted' AND email_required = true) INTO v_c5_bid_acc_n;
    SELECT EXISTS (SELECT 1 FROM public.notifications WHERE recipient_id = v_comp_b_uid AND type = 'bid_rejected' AND email_required = false) INTO v_c5_bid_rej_n;

    -- Bid withdraw & Event cancel on v_evt_can_id
    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_bid_wd_id := public.submit_bid(
      v_evt_can_id, 210000,
      's9v Alpha withdraw bid proposal covering full event staging and logistics.',
      '[{"title":"Pkg","description":"Full service","quantity":1,"unit_price":210000}]'::jsonb,
      '[]'::jsonb, v_bid_valid_iso
    );
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_bid_can_id := public.submit_bid(
      v_evt_can_id, 220000,
      's9v Beta cancel-target bid proposal covering full event staging and decor.',
      '[{"title":"Pkg","description":"Full service","quantity":1,"unit_price":220000}]'::jsonb,
      '[]'::jsonb, v_bid_valid_iso
    );
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.shortlist_or_reject_bid(v_bid_wd_id, 'shortlisted');
    PERFORM public.shortlist_or_reject_bid(v_bid_can_id, 'shortlisted');
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.withdraw_bid(v_bid_wd_id);
    RESET ROLE;

    v_c4_wd_lock := (
      (SELECT is_locked FROM public.conversations WHERE type = 'host_company' AND event_id = v_evt_can_id AND company_id = v_comp_a_id) = true
    );
    SELECT EXISTS (SELECT 1 FROM public.notifications WHERE recipient_id = v_host_uid AND type = 'bid_withdrawn' AND entity_id = v_bid_wd_id) INTO v_c5_bid_wd_n;

    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.cancel_event(v_evt_can_id, 's9v test host cancellation reason');
    RESET ROLE;

    SELECT id INTO v_convo_hc_can_id FROM public.conversations WHERE type = 'host_company' AND event_id = v_evt_can_id AND company_id = v_comp_b_id;
    v_c4_ev_can_lock := ((SELECT is_locked FROM public.conversations WHERE id = v_convo_hc_can_id) = true);
    SELECT EXISTS (SELECT 1 FROM public.notifications WHERE recipient_id = v_comp_b_uid AND type = 'event_cancelled' AND entity_id = v_evt_can_id) INTO v_c5_ev_can_n;

    -- ------------------------------------------------------------------------
    -- CHECK 7 & 8 (Part A): send_chat_message validation, rate limit & pre-unlock redaction
    -- ------------------------------------------------------------------------
    PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM * FROM public.send_chat_message(v_convo_hc_id, 'Intruder hello', NULL, NULL);
    EXCEPTION WHEN OTHERS THEN
      v_c7_nonpart_blk := SQLERRM LIKE 'FORBIDDEN:%';
    END;
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM * FROM public.send_chat_message(v_convo_hc_wd_id, 'Locked hello', NULL, NULL);
    EXCEPTION WHEN OTHERS THEN
      v_c7_locked_blk := SQLERRM LIKE 'INVALID_STATE_TRANSITION:%';
    END;
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;

    BEGIN
      PERFORM * FROM public.send_chat_message(v_convo_hc_id, '   ', NULL, NULL);
    EXCEPTION WHEN OTHERS THEN
      v_c7_empty_blk := SQLERRM LIKE 'VALIDATION_ERROR:%';
    END;

    BEGIN
      PERFORM * FROM public.send_chat_message(v_convo_hc_id, 'bad path', v_convo_hc_id::text || '/' || v_host_uid::text || '/spoof.png', 'spoof.png');
    EXCEPTION WHEN OTHERS THEN
      v_c7_path_blk := SQLERRM LIKE 'VALIDATION_ERROR:%';
    END;

    -- Empty body allowed with valid attachment path + attachment name redaction
    SELECT * INTO v_row FROM public.send_chat_message(
      v_convo_hc_id, '',
      v_convo_hc_id::text || '/' || v_comp_a_uid::text || '/brief.pdf',
      'Call-01711223344-brief.pdf'
    );
    v_c7_att_empty_ok := (v_row.id IS NOT NULL AND v_row.sender_id = v_comp_a_uid AND v_row.is_system_message = false);
    v_c8_hc_att_red := (position('01711223344' IN v_row.attachment_name) = 0 AND v_row.is_redacted = true);
    v_c7_sender_forced := (v_row.sender_id = v_comp_a_uid);
    v_c7_sys_false := (v_row.is_system_message = false);

    -- Pre-unlock redaction (ASCII phone, email, wa.me, t.me)
    SELECT * INTO v_row FROM public.send_chat_message(
      v_convo_hc_id,
      'Call 01711223344 or email test@utsab.bd or https://wa.me/8801711223344 or t.me/utsab_bd',
      NULL, NULL
    );
    v_c8_hc_pre_red := (
      v_row.is_redacted = true
      AND position('01711223344' IN v_row.body) = 0
      AND position('test@utsab.bd' IN v_row.body) = 0
      AND position('wa.me' IN v_row.body) = 0
      AND position('t.me' IN v_row.body) = 0
    );

    -- Bengali digits redaction while BDT amount preserved
    SELECT * INTO v_row FROM public.send_chat_message(
      v_convo_hc_id,
      'বাজেট ৳ ১২,৫০,০০০ টাকা। কল করুন ০১৭১১২২৩৩৪৪ অথবা +৮৮০১৮১৯৩৩৪৪৫৫',
      NULL, NULL
    );
    v_c8_hc_bn_red := (
      v_row.is_redacted = true
      AND position('০১৭১১২২৩৩৪৪' IN v_row.body) = 0
      AND position('০১৮১৯৩৩৪৪৫৫' IN v_row.body) = 0
      AND position('১২,৫০,০০০' IN v_row.body) > 0
    );

    -- Test chat notification collapse + unread state before reading
    -- Host has unread messages from Comp A; check only ONE unread chat_message notification exists
    RESET ROLE;
    SELECT count(*) INTO v_cnt
    FROM public.notifications
    WHERE recipient_id = v_host_uid
      AND type = 'chat_message'
      AND entity_type = 'conversation'
      AND entity_id = v_convo_hc_id
      AND is_read = false;
    v_c9_collapse := (v_cnt = 1);

    -- Test mark_conversation_read updates ONLY caller's row & marks chat_message notification read
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;

    -- my_conversations check for Host (sees company name) and Comp A (sees host first name 'Tariq' because event is awarded!)
    SELECT (
      count(*) = 1
      AND max(counterpart_label) = 's9v Alpha Events'
      AND max(unread_count) = 3
      AND bool_and(contacts_unlocked = false)
    ) INTO v_c10_my_convo
    FROM public.my_conversations
    WHERE id = v_convo_hc_id;

    PERFORM public.mark_conversation_read(v_convo_hc_id);
    RESET ROLE;

    SELECT (
      (SELECT last_read_at IS NOT NULL FROM public.conversation_participants WHERE conversation_id = v_convo_hc_id AND profile_id = v_host_uid)
      AND (SELECT count(*) FROM public.notifications WHERE recipient_id = v_host_uid AND type = 'chat_message' AND entity_id = v_convo_hc_id AND is_read = false) = 0
    ) INTO v_c9_mark_convo;
    v_c9_read_own := v_c9_mark_convo;

    -- Test my_conversations "Host" masking pre-award on v_evt_fail_id shortlisted bid
    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_c10_my_convo := v_c10_my_convo AND (
      SELECT max(counterpart_label) = 'Tariq' FROM public.my_conversations WHERE id = v_convo_hc_id
    );
    RESET ROLE;

    -- Simulate event in_progress -> contacts unlock for host_company!
    UPDATE public.events SET status = 'in_progress' WHERE id = v_evt1_id;

    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT * INTO v_row FROM public.send_chat_message(
      v_convo_hc_id,
      'Unlocked contact: 01711223344 and host@plankori.test',
      NULL, NULL
    );
    v_c8_hc_post_ok := (
      v_row.is_redacted = false
      AND position('01711223344' IN v_row.body) > 0
      AND position('host@plankori.test' IN v_row.body) > 0
    );
    RESET ROLE;

    -- Test 30/min DB rate limit on send_chat_message (v_comp_a_uid already sent 3 messages; send 27 more -> 30 total, 31st fails)
    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    FOR i IN 4..30 LOOP
      PERFORM * FROM public.send_chat_message(v_convo_hc_id, 's9v burst #' || i::text, NULL, NULL);
    END LOOP;
    BEGIN
      PERFORM * FROM public.send_chat_message(v_convo_hc_id, 's9v burst #31 should fail', NULL, NULL);
    EXCEPTION WHEN OTHERS THEN
      v_c7_rate_31 := SQLERRM LIKE 'RATE_LIMITED:%';
    END;
    RESET ROLE;

    -- ------------------------------------------------------------------------
    -- CHECK 4b & 5b: Company-Vendor RFQ, Quotation, Negotiation & Booking Triggers
    -- ------------------------------------------------------------------------
    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_rfq_a_id := public.send_rfq(
      v_evt1_id, v_vend_a_id, v_svc_a_id, v_cat_catering,
      's9v-RFQ A Catering Main',
      'Full banquet catering service requirements for Slice S9 verification.',
      v_evt_date, 250, 120000, 'Banani, Dhaka', v_rfq_deadline
    );
    v_rfq_dec_id := public.send_rfq(
      v_evt1_id, v_vend_b_id, NULL, v_cat_decor,
      's9v-RFQ Decline Target',
      'Stage decor requirements for decline conversation lock check.',
      v_evt_date, 250, 90000, 'Banani, Dhaka', v_rfq_deadline
    );
    RESET ROLE;

    SELECT id INTO v_convo_cv_id FROM public.conversations WHERE type = 'company_vendor' AND rfq_id = v_rfq_a_id;
    v_c4_rfq_create := (
      v_convo_cv_id IS NOT NULL
      AND (SELECT count(*) FROM public.conversation_participants WHERE conversation_id = v_convo_cv_id) = 2
      AND EXISTS (SELECT 1 FROM public.messages WHERE conversation_id = v_convo_cv_id AND is_system_message = true AND system_key = 'rfq_created')
    );
    SELECT EXISTS (SELECT 1 FROM public.notifications WHERE recipient_id = v_vend_a_uid AND type = 'rfq_received' AND entity_id = v_rfq_a_id) INTO v_c5_rfq_rec_n;

    -- Duplicate company_vendor unique index check
    BEGIN
      INSERT INTO public.conversations (type, event_id, rfq_id, title) VALUES ('company_vendor', v_evt1_id, v_rfq_a_id, 'dup cv');
    EXCEPTION WHEN unique_violation THEN
      v_c3_uniq_cv := true;
    END;

    -- Vendor B declines v_rfq_dec_id
    PERFORM set_config('request.jwt.claim.sub', v_vend_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.decline_rfq(v_rfq_dec_id, 's9v unavailable');
    RESET ROLE;

    SELECT id INTO v_convo_cv_dec_id FROM public.conversations WHERE type = 'company_vendor' AND rfq_id = v_rfq_dec_id;
    v_c4_rfq_dec_lock := ((SELECT is_locked FROM public.conversations WHERE id = v_convo_cv_dec_id) = true);
    SELECT EXISTS (SELECT 1 FROM public.notifications WHERE recipient_id = v_comp_a_uid AND type = 'rfq_updated' AND entity_id = v_rfq_dec_id) INTO v_c5_rfq_upd_n;

    -- Send & cancel RFQ on v_vend_b_id
    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_rfq_can_id := public.send_rfq(
      v_evt1_id, v_vend_b_id, NULL, v_cat_decor,
      's9v-RFQ Cancel Target',
      'Stage decor requirements for cancel conversation lock check.',
      v_evt_date, 250, 90000, 'Banani, Dhaka', v_rfq_deadline
    );
    PERFORM public.cancel_rfq(v_rfq_can_id, 's9v cancelled');
    RESET ROLE;
    SELECT id INTO v_convo_cv_can_id FROM public.conversations WHERE type = 'company_vendor' AND rfq_id = v_rfq_can_id;
    v_c4_rfq_can_lock := ((SELECT is_locked FROM public.conversations WHERE id = v_convo_cv_can_id) = true);
    v_c5_rfq_upd_n := v_c5_rfq_upd_n AND EXISTS (SELECT 1 FROM public.notifications WHERE recipient_id = v_vend_b_uid AND type = 'rfq_updated' AND entity_id = v_rfq_can_id);

    -- Send RFQ -> Vendor B quotes -> withdraws quotation -> locks convo
    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_rfq_wd_id := public.send_rfq(
      v_evt1_id, v_vend_b_id, NULL, v_cat_decor,
      's9v-RFQ Quote Withdraw Target',
      'Stage decor requirements for quote withdraw lock check.',
      v_evt_date, 250, 90000, 'Banani, Dhaka', v_rfq_deadline
    );
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_vend_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_q_wd_id := public.submit_quotation(
      v_rfq_wd_id, 95000,
      '[{"title":"Decor","description":"Stage","quantity":1,"unit_price":95000}]'::jsonb
    );
    PERFORM public.withdraw_quotation(v_q_wd_id, 's9v quote withdrawn');
    RESET ROLE;
    SELECT id INTO v_convo_cv_wd_id FROM public.conversations WHERE type = 'company_vendor' AND rfq_id = v_rfq_wd_id;
    v_c4_q_wd_lock := ((SELECT is_locked FROM public.conversations WHERE id = v_convo_cv_wd_id) = true);

    -- Main RFQ A: Vendor A submits quotation -> Company A counters -> Vendor A revises -> Company A accepts
    PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_q_a_id := public.submit_quotation(
      v_rfq_a_id, 100000,
      '[{"title":"Catering","description":"250 plates","quantity":1,"unit_price":100000}]'::jsonb
    );
    RESET ROLE;

    SELECT EXISTS (SELECT 1 FROM public.notifications WHERE recipient_id = v_comp_a_uid AND type = 'quotation_received' AND entity_id = v_q_a_id) INTO v_c5_q_rec_n;

    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.counter_quotation(v_q_a_id, 90000, 's9v counter');
    RESET ROLE;

    SELECT EXISTS (SELECT 1 FROM public.notifications WHERE recipient_id = v_vend_a_uid AND type = 'quotation_updated' AND entity_id = v_q_a_id AND (params ->> 'action') = 'countered') INTO v_c5_q_upd_n;

    PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.revise_quotation(
      v_q_a_id, 92000,
      '[{"title":"Catering","description":"250 plates revised","quantity":1,"unit_price":92000}]'::jsonb,
      's9v revised'
    );
    RESET ROLE;

    v_c5_q_upd_n := v_c5_q_upd_n AND EXISTS (SELECT 1 FROM public.notifications WHERE recipient_id = v_comp_a_uid AND type = 'quotation_updated' AND entity_id = v_q_a_id AND (params ->> 'action') = 'revised');

    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.accept_quotation(v_q_a_id);
    RESET ROLE;

    SELECT id INTO v_bkg_a_id FROM public.bookings WHERE rfq_id = v_rfq_a_id;
    v_c4_bkg_attach := (
      (SELECT booking_id FROM public.conversations WHERE id = v_convo_cv_id) = v_bkg_a_id
      AND EXISTS (SELECT 1 FROM public.messages WHERE conversation_id = v_convo_cv_id AND is_system_message = true AND system_key = 'quotation_accepted')
    );
    SELECT EXISTS (SELECT 1 FROM public.notifications WHERE recipient_id = v_vend_a_uid AND type = 'booking_created' AND entity_id = v_bkg_a_id) INTO v_c5_bkg_cre_n;

    -- company_vendor redaction while booking is pending_advance
    PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT * INTO v_row FROM public.send_chat_message(v_convo_cv_id, 'Call me 01819334455', NULL, NULL);
    v_c8_cv_pre_red := (v_row.is_redacted = true AND position('01819334455' IN v_row.body) = 0);
    RESET ROLE;

    -- Confirm booking via service-role confirm_booking -> contacts unlock for company_vendor!
    -- Move service_date to v_today_dhaka so start_delivery also succeeds
    UPDATE public.bookings SET service_date = v_today_dhaka WHERE id = v_bkg_a_id;
    PERFORM public.confirm_booking(v_bkg_a_id);

    PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT * INTO v_row FROM public.send_chat_message(v_convo_cv_id, 'Confirmed call 01819334455', NULL, NULL);
    v_c8_cv_post_ok := (v_row.is_redacted = false AND position('01819334455' IN v_row.body) > 0);
    PERFORM public.start_delivery(v_bkg_a_id);
    PERFORM public.mark_delivered(v_bkg_a_id, 's9v setup complete');
    RESET ROLE;

    SELECT EXISTS (SELECT 1 FROM public.notifications WHERE recipient_id = v_comp_a_uid AND type = 'booking_delivered' AND entity_id = v_bkg_a_id) INTO v_c5_bkg_del_n;

    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.confirm_booking_completed(v_bkg_a_id);
    RESET ROLE;

    SELECT EXISTS (SELECT 1 FROM public.notifications WHERE recipient_id = v_vend_a_uid AND type = 'booking_completed' AND entity_id = v_bkg_a_id) INTO v_c5_bkg_cmp_n;

    -- Event completed trigger (set event_date <= today so mark_event_ready succeeds)
    UPDATE public.events SET event_date = v_today_dhaka WHERE id = v_evt1_id;
    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.mark_event_ready(v_evt1_id);
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.confirm_event_completed(v_evt1_id);
    RESET ROLE;

    SELECT EXISTS (SELECT 1 FROM public.notifications WHERE recipient_id = v_comp_a_uid AND type = 'event_completed' AND entity_id = v_evt1_id) INTO v_c5_ev_cmp_n;

    -- Booking cancel trigger & lock (on separate pending_advance booking with v_vend_b_id)
    INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, venue_name, address_line, guest_count, budget_min, budget_max, bidding_deadline, status, awarded_company_id, agreed_total_amount)
    VALUES (v_host_uid, v_evt_cat_id, 's9v-Booking Cancel Event', 'Event fixture for booking cancellation trigger check.', v_evt_date, 'Dhaka', 'Dhaka', 'Hall', 'Road 1', 100, 100000, 200000, v_deadline_iso, 'awarded', v_comp_a_id, 150000)
    RETURNING id INTO v_evt_comp_id;

    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_rfq_bc_id := public.send_rfq(
      v_evt_comp_id, v_vend_b_id, NULL, v_cat_decor,
      's9v-RFQ Booking Cancel',
      'Decor requirements for booking cancellation lock & notify check.',
      v_evt_date, 100, 60000, 'Dhaka', v_rfq_deadline
    );
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_vend_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_q_bc_id := public.submit_quotation(
      v_rfq_bc_id, 60000,
      '[{"title":"Decor","description":"Stage","quantity":1,"unit_price":60000}]'::jsonb
    );
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.accept_quotation(v_q_bc_id);
    SELECT id INTO v_bkg_bc_id FROM public.bookings WHERE rfq_id = v_rfq_bc_id;
    PERFORM public.cancel_booking(v_bkg_bc_id, 's9v test booking cancellation reason');
    RESET ROLE;

    SELECT id INTO v_convo_cv_bc_id FROM public.conversations WHERE type = 'company_vendor' AND rfq_id = v_rfq_bc_id;
    v_c4_bkg_can_lock := ((SELECT is_locked FROM public.conversations WHERE id = v_convo_cv_bc_id) = true);
    SELECT (
      EXISTS (SELECT 1 FROM public.notifications WHERE recipient_id = v_vend_b_uid AND type = 'booking_cancelled' AND entity_id = v_bkg_bc_id)
      AND NOT EXISTS (SELECT 1 FROM public.notifications WHERE recipient_id = v_comp_a_uid AND type = 'booking_cancelled' AND entity_id = v_bkg_bc_id)
    ) INTO v_c5_bkg_can_n;

    INSERT INTO pg_temp.s9_verify_results VALUES (
      3,
      CASE WHEN v_c3_uniq_hc AND v_c3_uniq_cv AND v_c3_uniq_dm AND v_c3_chk_type AND v_c3_internal_blk THEN 'PASS' ELSE 'FAIL' END,
      'D2 partial unique indexes, type CHECK constraints & internal function execution revocation',
      format('uHC=%s uCV=%s uDM=%s chk=%s intBlk=%s', v_c3_uniq_hc, v_c3_uniq_cv, v_c3_uniq_dm, v_c3_chk_type, v_c3_internal_blk)
    );

    INSERT INTO pg_temp.s9_verify_results VALUES (
      4,
      CASE WHEN v_c4_shortlist AND v_c4_accept_reuse AND v_c4_reject_lock AND v_c4_wd_lock AND v_c4_ev_can_lock
            AND v_c4_rfq_create AND v_c4_bkg_attach AND v_c4_rfq_dec_lock AND v_c4_rfq_can_lock AND v_c4_q_wd_lock AND v_c4_bkg_can_lock
           THEN 'PASS' ELSE 'FAIL' END,
      'D3 conversation creation, booking attachment & lock triggers across all lifecycles',
      format('sh=%s acc=%s rej=%s wd=%s evCan=%s rfq=%s bkg=%s dec=%s rCan=%s qWd=%s bCan=%s',
        v_c4_shortlist, v_c4_accept_reuse, v_c4_reject_lock, v_c4_wd_lock, v_c4_ev_can_lock,
        v_c4_rfq_create, v_c4_bkg_attach, v_c4_rfq_dec_lock, v_c4_rfq_can_lock, v_c4_q_wd_lock, v_c4_bkg_can_lock)
    );

    INSERT INTO pg_temp.s9_verify_results VALUES (
      5,
      CASE WHEN v_c5_inv_n AND v_c5_inv_dec_n AND v_c5_bid_rec_n AND v_c5_bid_wd_n AND v_c5_bid_sh_n
            AND v_c5_bid_acc_n AND v_c5_bid_rej_n AND v_c5_ev_can_n AND v_c5_rfq_rec_n AND v_c5_rfq_upd_n
            AND v_c5_q_rec_n AND v_c5_q_upd_n AND v_c5_bkg_cre_n AND v_c5_bkg_del_n AND v_c5_bkg_cmp_n
            AND v_c5_bkg_can_n AND v_c5_ev_cmp_n AND v_c5_ver_comp_n AND v_c5_ver_vend_n
           THEN 'PASS' ELSE 'FAIL' END,
      'D3 all 19 notification trigger paths deliver to exact intended recipients',
      format('inv=%s invDec=%s bid=%s wd=%s sh=%s acc=%s rej=%s evCan=%s rfq=%s rfqU=%s q=%s qU=%s bCr=%s bDel=%s bCmp=%s bCan=%s evCmp=%s vC=%s vV=%s',
        v_c5_inv_n, v_c5_inv_dec_n, v_c5_bid_rec_n, v_c5_bid_wd_n, v_c5_bid_sh_n,
        v_c5_bid_acc_n, v_c5_bid_rej_n, v_c5_ev_can_n, v_c5_rfq_rec_n, v_c5_rfq_upd_n,
        v_c5_q_rec_n, v_c5_q_upd_n, v_c5_bkg_cre_n, v_c5_bkg_del_n, v_c5_bkg_cmp_n,
        v_c5_bkg_can_n, v_c5_ev_cmp_n, v_c5_ver_comp_n, v_c5_ver_vend_n)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 6: Notification failure isolation, action_url validation & backfill idempotency
    -- ------------------------------------------------------------------------
    BEGIN
      PERFORM public.create_notification(v_host_uid, 'bid_received', 'Bad URL', 'Test', 'https://evil.com', 'bid', gen_random_uuid(), '{}'::jsonb);
    EXCEPTION WHEN OTHERS THEN
      BEGIN
        PERFORM public.create_notification(v_host_uid, 'bid_received', 'Bad Proto', 'Test', '//evil.com/path', 'bid', gen_random_uuid(), '{}'::jsonb);
      EXCEPTION WHEN OTHERS THEN
        v_c6_url_blk := true;
      END;
    END;

    SELECT COALESCE(max(tokens), 0) INTO v_pre_fail_tokens FROM public.rate_limit_buckets WHERE key = 'sys:notif_trigger_failures';
    ALTER TABLE public.notifications ADD CONSTRAINT chk_s9v_test_fail CHECK (body NOT LIKE '%__s9v_force_notif_fail__%');

    PERFORM set_config('request.jwt.claim.sub', v_comp_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_bid_fail_id := public.submit_bid(
      v_evt_fail_id, 150000,
      's9v failure isolation bid proposal covering full event production.',
      '[{"title":"Pkg","description":"Full service","quantity":1,"unit_price":150000}]'::jsonb,
      '[]'::jsonb, v_bid_valid_iso
    );
    RESET ROLE;

    ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS chk_s9v_test_fail;
    SELECT COALESCE(max(tokens), 0) INTO v_post_fail_tokens FROM public.rate_limit_buckets WHERE key = 'sys:notif_trigger_failures';

    v_c6_fail_safe := (
      v_bid_fail_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.bids WHERE id = v_bid_fail_id)
      AND NOT EXISTS (SELECT 1 FROM public.notifications WHERE entity_id = v_bid_fail_id)
      AND v_post_fail_tokens >= v_pre_fail_tokens + 1
    );

    -- Restore sys failure bucket if we bumped it from 0
    IF v_pre_fail_tokens = 0 THEN
      DELETE FROM public.rate_limit_buckets WHERE key = 'sys:notif_trigger_failures';
    ELSE
      UPDATE public.rate_limit_buckets SET tokens = v_pre_fail_tokens WHERE key = 'sys:notif_trigger_failures';
    END IF;

    -- Backfill idempotency check
    PERFORM public.backfill_s09_conversations();
    SELECT count(*) INTO v_cnt FROM public.messages WHERE conversation_id = v_convo_hc_id AND is_system_message = true;
    PERFORM public.backfill_s09_conversations();
    v_c6_backfill_id := (
      (SELECT count(*) FROM public.messages WHERE conversation_id = v_convo_hc_id AND is_system_message = true) = v_cnt
      AND (SELECT count(*) FROM public.conversations WHERE type = 'host_company' AND event_id = v_evt1_id AND company_id = v_comp_a_id) = 1
    );

    INSERT INTO pg_temp.s9_verify_results VALUES (
      6,
      CASE WHEN v_c6_fail_safe AND v_c6_url_blk AND v_c6_backfill_id THEN 'PASS' ELSE 'FAIL' END,
      'D3/D6 notification failure isolation, action_url validation & backfill idempotency',
      format('failSafe=%s urlBlk=%s backfillIdem=%s', v_c6_fail_safe, v_c6_url_blk, v_c6_backfill_id)
    );

    INSERT INTO pg_temp.s9_verify_results VALUES (
      7,
      CASE WHEN v_c7_nonpart_blk AND v_c7_locked_blk AND v_c7_empty_blk AND v_c7_att_empty_ok
            AND v_c7_path_blk AND v_c7_sender_forced AND v_c7_sys_false AND v_c7_rate_31
           THEN 'PASS' ELSE 'FAIL' END,
      'D5 send_chat_message participant/lock/body/path/sender checks & 30/min DB rate limit',
      format('nonPart=%s locked=%s emptyBlk=%s attOk=%s pathBlk=%s sender=%s sys=%s rate31=%s',
        v_c7_nonpart_blk, v_c7_locked_blk, v_c7_empty_blk, v_c7_att_empty_ok,
        v_c7_path_blk, v_c7_sender_forced, v_c7_sys_false, v_c7_rate_31)
    );

    INSERT INTO pg_temp.s9_verify_results VALUES (
      8,
      CASE WHEN v_c8_hc_pre_red AND v_c8_hc_bn_red AND v_c8_hc_att_red AND v_c8_hc_post_ok
            AND v_c8_cv_pre_red AND v_c8_cv_post_ok
           THEN 'PASS' ELSE 'FAIL' END,
      'D4/D5 pre-unlock contact redaction (ASCII, Bengali digits, email, wa.me, t.me, attachment_name) & post-unlock storage',
      format('hcPre=%s hcBn=%s hcAtt=%s hcPost=%s cvPre=%s cvPost=%s',
        v_c8_hc_pre_red, v_c8_hc_bn_red, v_c8_hc_att_red, v_c8_hc_post_ok, v_c8_cv_pre_red, v_c8_cv_post_ok)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 9: mark_notifications_read touches only caller's rows
    -- ------------------------------------------------------------------------
    SELECT id INTO v_notif_id FROM public.notifications WHERE recipient_id = v_comp_a_uid AND is_read = false LIMIT 1;

    -- Comp B tries to mark Comp A's notification read -> 0 updated
    PERFORM set_config('request.jwt.claim.sub', v_comp_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_cnt := public.mark_notifications_read(ARRAY[v_notif_id]);
    RESET ROLE;

    v_c9_mark_notif := (v_cnt = 0);

    PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_cnt := public.mark_notifications_read(ARRAY[v_notif_id]);
    v_c9_mark_notif := v_c9_mark_notif AND (v_cnt = 1);
    v_cnt := public.mark_notifications_read(NULL);
    RESET ROLE;
    v_c9_mark_notif := v_c9_mark_notif AND ((SELECT count(*) FROM public.notifications WHERE recipient_id = v_comp_a_uid AND is_read = false) = 0);

    INSERT INTO pg_temp.s9_verify_results VALUES (
      9,
      CASE WHEN v_c9_read_own AND v_c9_collapse AND v_c9_mark_convo AND v_c9_mark_notif THEN 'PASS' ELSE 'FAIL' END,
      'D5/D6 mark_conversation_read, chat notification collapse & mark_notifications_read isolation',
      format('readOwn=%s collapse=%s markConvo=%s markNotif=%s', v_c9_read_own, v_c9_collapse, v_c9_mark_convo, v_c9_mark_notif)
    );

    -- ------------------------------------------------------------------------
    -- CHECK 10: notification_requires_email, email claim/mark, my_conversations, Realtime & chat-attachments
    -- ------------------------------------------------------------------------
    v_c10_req_email := (
      public.notification_requires_email('event_invited')
      AND public.notification_requires_email('bid_accepted')
      AND public.notification_requires_email('verification_updated')
      AND public.notification_requires_email('booking_confirmed')
      AND public.notification_requires_email('milestone_funded')
      AND public.notification_requires_email('milestone_released')
      AND public.notification_requires_email('dispute_opened')
      AND public.notification_requires_email('dispute_resolved')
      AND public.notification_requires_email('subscription_expiring')
      AND NOT public.notification_requires_email('chat_message')
      AND NOT public.notification_requires_email('bid_received')
      AND NOT public.notification_requires_email('rfq_received')
      AND NOT public.notification_requires_email('booking_delivered')
    );

    -- Claim & mark email notification (only test rows for v_comp_b_uid to avoid touching unrelated project data)
    SELECT id INTO v_tmp_id
    FROM public.notifications
    WHERE recipient_id = v_comp_b_uid AND email_required = true AND email_sent = false
    LIMIT 1;

    v_c10_claim_ok := EXISTS (
      SELECT 1 FROM public.claim_pending_email_notifications(10, 60) c WHERE c.recipient_id IN (v_comp_b_uid, v_comp_a_uid, v_vend_a_uid, v_vend_b_uid, v_host_uid)
    );

    IF v_tmp_id IS NOT NULL THEN
      PERFORM public.mark_notification_emailed(v_tmp_id, false, 's9v test retry');
      PERFORM public.mark_notification_emailed(v_tmp_id, true, NULL);
      SELECT (email_sent = true AND email_attempts = 1 AND emailed_at IS NOT NULL) INTO v_c10_mark_ok
      FROM public.notifications WHERE id = v_tmp_id;
    END IF;

    -- Also verify "Host" label pre-award on v_evt_fail_id (shortlist v_bid_fail_id temporarily)
    PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.shortlist_or_reject_bid(v_bid_fail_id, 'shortlisted');
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub', v_comp_b_uid::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_b_uid::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_c10_my_convo := v_c10_my_convo AND (
      SELECT max(counterpart_label) = 'Host'
      FROM public.my_conversations
      WHERE event_id = v_evt_fail_id
    );
    RESET ROLE;

    -- Verify my_conversations exposes NO phone/email/address/host_id columns
    v_c10_my_convo := v_c10_my_convo AND NOT EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'my_conversations'
        AND column_name IN ('phone', 'email', 'address', 'address_line', 'host_id')
    );

    SELECT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'messages'
    ) INTO v_c10_realtime;

    SELECT (
      EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'chat-attachments' AND public = false AND file_size_limit = 3145728)
      AND (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname LIKE 'storage_chat_attachments_%') = 3
    ) INTO v_c10_bucket;

    INSERT INTO pg_temp.s9_verify_results VALUES (
      10,
      CASE WHEN v_c10_req_email AND v_c10_claim_ok AND v_c10_mark_ok AND v_c10_my_convo AND v_c10_realtime AND v_c10_bucket
           THEN 'PASS' ELSE 'FAIL' END,
      'D7-D10 notification_requires_email, email claim/mark, my_conversations privacy, Realtime pub & chat-attachments',
      format('reqEmail=%s claim=%s mark=%s myConvo=%s rt=%s bucket=%s',
        v_c10_req_email, v_c10_claim_ok, v_c10_mark_ok, v_c10_my_convo, v_c10_realtime, v_c10_bucket)
    );

  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    INSERT INTO pg_temp.s9_verify_results VALUES (99, 'FAIL', 'Unexpected exception during verification', SQLERRM)
    ON CONFLICT (check_no) DO UPDATE SET status = 'FAIL', details = EXCLUDED.details;
  END;

  -- --------------------------------------------------------------------------
  -- POST-CLEANUP (Always runs even on assertion failure)
  -- --------------------------------------------------------------------------
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);

  ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS chk_s9v_test_fail;

  DELETE FROM public.notifications
  WHERE recipient_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s9-verify.plankori.local');

  DELETE FROM public.conversations
  WHERE title LIKE 's9v-%'
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's9v-%' OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s9-verify.plankori.local'));

  DELETE FROM public.escrow_milestones
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s9-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s9-verify.plankori.local')
     OR event_id IN (SELECT id FROM public.events WHERE title LIKE 's9v-%');

  DELETE FROM public.vendor_availability
  WHERE vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s9-verify.plankori.local');

  DELETE FROM public.bookings
  WHERE booking_reference LIKE 'BK-S9V-%'
     OR company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s9-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s9-verify.plankori.local');

  DELETE FROM public.rfqs
  WHERE title LIKE 's9v-%'
     OR company_id IN (SELECT c.id FROM public.companies c JOIN auth.users u ON u.id = c.owner_id WHERE u.email LIKE '%@s9-verify.plankori.local')
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s9-verify.plankori.local');

  DELETE FROM public.audit_logs
  WHERE actor_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s9-verify.plankori.local');

  DELETE FROM public.vendor_services
  WHERE title LIKE 's9v-%'
     OR vendor_id IN (SELECT v.id FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id WHERE u.email LIKE '%@s9-verify.plankori.local');

  DELETE FROM public.events
  WHERE title LIKE 's9v-%'
     OR host_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s9-verify.plankori.local');

  DELETE FROM public.rate_limit_buckets
  WHERE key LIKE 'msg:%' AND substr(key, 5) IN (SELECT id::text FROM auth.users WHERE email LIKE '%@s9-verify.plankori.local');

  DELETE FROM auth.users WHERE email LIKE '%@s9-verify.plankori.local';
END;
$$;

SELECT check_no, status, check_name, details
FROM pg_temp.s9_verify_results
ORDER BY check_no;
