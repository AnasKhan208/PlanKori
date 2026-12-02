-- ============================================================================
-- PlanKori — Slice S4 SQL Integration Verification Script (Hosted Supabase)
-- File: docs/sql/tests/s4-verify.sql
-- Usage: Paste into the Supabase SQL Editor after applying
--        supabase/migrations/0004_s04_bids.sql and click Run.
-- Expected Output: Every check row prints status = 'PASS' (0 'FAIL' rows).
-- Cleanup: All synthetic @s4-verify.plankori.local accounts and rows are removed.
-- ============================================================================

CREATE TEMP TABLE IF NOT EXISTS pg_temp.s4_verify_results (
  check_no int PRIMARY KEY,
  status text NOT NULL,
  check_name text NOT NULL,
  details text NOT NULL
);
GRANT ALL ON TABLE pg_temp.s4_verify_results TO authenticated, anon;
TRUNCATE TABLE pg_temp.s4_verify_results;

DO $$
DECLARE
  v_host_uid uuid := '00000000-0000-4000-8000-000000000401';
  v_comp_a_uid uuid := '00000000-0000-4000-8000-000000000402';
  v_comp_b_uid uuid := '00000000-0000-4000-8000-000000000403';
  v_comp_unv_uid uuid := '00000000-0000-4000-8000-000000000404';
  v_admin_uid uuid := '00000000-0000-4000-8000-000000000405';

  v_comp_a_id uuid;
  v_comp_b_id uuid;
  v_cat_id uuid;
  v_dhaka_today date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_event_date date := ((now() AT TIME ZONE 'Asia/Dhaka')::date + 60);
  v_deadline timestamptz := now() + interval '30 days';
  v_valid_until timestamptz := now() + interval '37 days';

  v_evt_open_1 uuid;
  v_evt_open_2 uuid;
  v_evt_open_3 uuid;
  v_evt_open_4 uuid;
  v_evt_open_5 uuid;
  v_evt_draft uuid;
  v_evt_invite uuid;
  v_evt_expired uuid;
  v_evt_cancelled uuid;

  v_rls_enabled boolean;
  v_fk_exists boolean;
  v_priv_ok boolean;

  v_bid_1 uuid;
  v_bid_2 uuid;
  v_bid_3 uuid;
  v_bid_5 uuid;
  v_bid_row public.bids%ROWTYPE;

  v_comp_b_sees_a int;
  v_host_sees_a int;
  v_direct_insert_blocked boolean := false;
  v_direct_update_blocked boolean := false;
  v_direct_delete_blocked boolean := false;
  v_host_update_blocked boolean := false;
  v_host_notes_denied boolean := false;
  v_explicit_select_ok boolean := false;

  v_unv_blocked boolean := false;
  v_draft_blocked boolean := false;
  v_invite_blocked boolean := false;
  v_expired_blocked boolean := false;
  v_quota_4_blocked boolean := false;
  v_dup_blocked boolean := false;
  v_usage_after_3 int;
  v_usage_after_dup int;

  v_vectors_json jsonb;
  v_vec jsonb;
  v_vec_ok boolean := true;
  v_vec_fail_name text := '';
  v_actual_redacted text;
  v_bid_redacted_ok boolean := false;
  v_long_cover text := 'Experienced Dhaka wedding planners for your gala reception. Call +880 1711-223344 or mail ops@agency.bd or ০১৮১৯১২৩৪৫৬.';

  v_upd_shortlisted_blocked boolean := false;
  v_upd_deadline_blocked boolean := false;
  v_usage_after_upd int;
  v_withdraw_status public.bid_status;
  v_withdrawn_at timestamptz;
  v_usage_after_withdraw int;
  v_rebid_after_withdraw_blocked boolean := false;

  v_anon_open_cnt int := -1;
  v_anon_open_denied boolean := false;
  v_unv_open_cnt int := -1;
  v_host_open_cnt int := -1;
  v_comp_open_cnt int := -1;
  v_comp_base_events_cnt int := -1;
  v_view_cols_ok boolean := false;
  v_att_open_cnt int := -1;
  v_att_hidden_cnt int := -1;

  v_host_edit_locked boolean := false;
  v_cancel_status public.event_status;
  v_bid_after_cancel_status public.bid_status;
  v_pkg jsonb := '[{"title":"Stage & Floral Setup","description":"Main wedding stage","quantity":1,"unit_price":250000}]'::jsonb;
  v_tl jsonb := '[{"title":"Venue Survey","due_date":"2027-01-10","notes":"Site check"}]'::jsonb;

  rec record;
BEGIN
  -- Pre-clean synthetic users
  DELETE FROM auth.users WHERE email LIKE '%@s4-verify.plankori.local';

  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  VALUES
    (v_host_uid, '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'host@s4-verify.plankori.local', 'hash', now(), '{"role":"host","full_name":"S4 Verify Host"}'::jsonb, now(), now()),
    (v_comp_a_uid, '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'comp-a@s4-verify.plankori.local', 'hash', now(), '{"role":"company","full_name":"Company A Owner","business_name":"Company A BD"}'::jsonb, now(), now()),
    (v_comp_b_uid, '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'comp-b@s4-verify.plankori.local', 'hash', now(), '{"role":"company","full_name":"Company B Owner","business_name":"Company B BD"}'::jsonb, now(), now()),
    (v_comp_unv_uid, '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'comp-unv@s4-verify.plankori.local', 'hash', now(), '{"role":"company","full_name":"Unverified Owner","business_name":"Unverified BD"}'::jsonb, now(), now()),
    (v_admin_uid, '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'admin@s4-verify.plankori.local', 'hash', now(), '{"role":"host","full_name":"S4 Admin"}'::jsonb, now(), now());

  UPDATE public.profiles SET role = 'admin' WHERE id = v_admin_uid;
  UPDATE public.companies SET verification_status = 'verified', verified_at = now() WHERE owner_id IN (v_comp_a_uid, v_comp_b_uid);
  SELECT id INTO v_comp_a_id FROM public.companies WHERE owner_id = v_comp_a_uid;
  SELECT id INTO v_comp_b_id FROM public.companies WHERE owner_id = v_comp_b_uid;
  SELECT id INTO v_cat_id FROM public.event_categories WHERE is_active = true ORDER BY display_order LIMIT 1;

  -- Upgrade Company B to company_basic so Company B can still submit bids in cross-company tests
  UPDATE public.subscriptions
  SET plan_id = (SELECT id FROM public.subscription_plans WHERE code = 'company_basic')
  WHERE subscriber_id = v_comp_b_uid;

  -- Seed events directly as migration/service role (quota untouched)
  INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, venue_name, address_line, guest_count, budget_min, budget_max, bidding_deadline, is_invite_only, status)
  VALUES
    (v_host_uid, v_cat_id, 'S4 Open Event 1', 'Open published event one for S4 verification checks.', v_event_date, 'Dhaka', 'Dhaka', 'Sena Malancha', 'SECRET ROAD 99 DHANMONDI', 300, 400000, 800000, v_deadline, false, 'published') RETURNING id INTO v_evt_open_1;
  INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline, is_invite_only, status)
  VALUES
    (v_host_uid, v_cat_id, 'S4 Open Event 2', 'Open published event two for S4 verification checks.', v_event_date + 1, 'Dhaka', 'Dhaka', 200, 300000, 600000, v_deadline, false, 'published') RETURNING id INTO v_evt_open_2;
  INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline, is_invite_only, status)
  VALUES
    (v_host_uid, v_cat_id, 'S4 Open Event 3', 'Open published event three for S4 verification checks.', v_event_date + 2, 'Chattogram', 'Chattogram', 250, 300000, 600000, v_deadline, false, 'published') RETURNING id INTO v_evt_open_3;
  INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline, is_invite_only, status)
  VALUES
    (v_host_uid, v_cat_id, 'S4 Open Event 4', 'Open published event four for S4 quota cap check.', v_event_date + 3, 'Sylhet', 'Sylhet', 150, 200000, 400000, v_deadline, false, 'published') RETURNING id INTO v_evt_open_4;
  INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline, is_invite_only, status)
  VALUES
    (v_host_uid, v_cat_id, 'S4 Open Event 5', 'Open published event five for update and cancel checks.', v_event_date + 4, 'Dhaka', 'Gazipur', 400, 500000, 900000, v_deadline, false, 'published') RETURNING id INTO v_evt_open_5;
  INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline, is_invite_only, status)
  VALUES
    (v_host_uid, v_cat_id, 'S4 Draft Event', 'Draft event must remain invisible to companies.', v_event_date + 5, 'Dhaka', 'Dhaka', 100, 100000, 200000, v_deadline, false, 'draft') RETURNING id INTO v_evt_draft;
  INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline, is_invite_only, status)
  VALUES
    (v_host_uid, v_cat_id, 'S4 Invite-Only Event', 'Invite-only event must remain invisible in S4.', v_event_date + 6, 'Dhaka', 'Dhaka', 100, 100000, 200000, v_deadline, true, 'published') RETURNING id INTO v_evt_invite;
  INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline, is_invite_only, status)
  VALUES
    (v_host_uid, v_cat_id, 'S4 Expired Deadline Event', 'Published event whose bidding deadline has already passed.', v_event_date + 7, 'Dhaka', 'Dhaka', 100, 100000, 200000, now() - interval '1 hour', false, 'published') RETURNING id INTO v_evt_expired;
  INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline, is_invite_only, status, cancellation_reason, cancelled_by, cancelled_at)
  VALUES
    (v_host_uid, v_cat_id, 'S4 Cancelled Event', 'Cancelled event must remain invisible in open view.', v_event_date + 8, 'Dhaka', 'Dhaka', 100, 100000, 200000, v_deadline, false, 'cancelled', 'Cancelled for S4 SQL verification', v_host_uid, now()) RETURNING id INTO v_evt_cancelled;

  -- Attachments on open, draft, and invite-only events
  INSERT INTO public.event_attachments (event_id, uploaded_by, file_path, file_name, mime_type, file_size_bytes)
  VALUES
    (v_evt_open_1, v_host_uid, v_host_uid::text || '/' || v_evt_open_1::text || '/open-plan.webp', 'open-plan.webp', 'image/webp', 12000),
    (v_evt_draft, v_host_uid, v_host_uid::text || '/' || v_evt_draft::text || '/draft-plan.webp', 'draft-plan.webp', 'image/webp', 12000),
    (v_evt_invite, v_host_uid, v_host_uid::text || '/' || v_evt_invite::text || '/invite-plan.webp', 'invite-plan.webp', 'image/webp', 12000);

  -- --------------------------------------------------------------------------
  -- CHECK 1: RLS on bids, fk_events_winning_bid, and D1/D4 privileges
  -- --------------------------------------------------------------------------
  SELECT c.relrowsecurity INTO v_rls_enabled
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'bids';

  SELECT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_events_winning_bid'
  ) INTO v_fk_exists;

  v_priv_ok := (
    NOT has_table_privilege('anon', 'public.bids', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.bids', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'public.bids', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'public.bids', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.bids', 'DELETE')
    AND NOT has_column_privilege('authenticated', 'public.bids', 'host_notes', 'SELECT')
    AND has_column_privilege('authenticated', 'public.bids', 'proposed_amount', 'SELECT')
    AND has_column_privilege('authenticated', 'public.bids', 'cover_letter', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.company_open_events', 'SELECT')
    AND has_table_privilege('authenticated', 'public.company_open_events', 'SELECT')
  );

  INSERT INTO pg_temp.s4_verify_results VALUES (
    1,
    CASE WHEN v_rls_enabled AND v_fk_exists AND v_priv_ok THEN 'PASS' ELSE 'FAIL' END,
    'RLS enabled on bids, fk_events_winning_bid exists, and D1/D4 privileges enforced',
    format('rls=%s, fk=%s, priv_ok=%s', v_rls_enabled, v_fk_exists, v_priv_ok)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 2: Unverified company blocked; draft/invite/expired rejected; verified succeeds
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_comp_unv_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_unv_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM public.submit_bid(v_evt_open_1, 500000, v_long_cover, v_pkg, v_tl, v_valid_until);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%VERIFICATION_REQUIRED%' THEN
      v_unv_blocked := true;
    END IF;
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM public.submit_bid(v_evt_draft, 150000, v_long_cover, v_pkg, v_tl, v_valid_until);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%INVALID_STATE_TRANSITION%' THEN v_draft_blocked := true; END IF;
  END;

  BEGIN
    PERFORM public.submit_bid(v_evt_invite, 150000, v_long_cover, v_pkg, v_tl, v_valid_until);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%INVALID_STATE_TRANSITION%' THEN v_invite_blocked := true; END IF;
  END;

  BEGIN
    PERFORM public.submit_bid(v_evt_expired, 150000, v_long_cover, v_pkg, v_tl, v_valid_until);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%INVALID_STATE_TRANSITION%' THEN v_expired_blocked := true; END IF;
  END;

  v_bid_1 := public.submit_bid(v_evt_open_1, 550000, v_long_cover, v_pkg, v_tl, v_valid_until);
  RESET ROLE;

  INSERT INTO pg_temp.s4_verify_results VALUES (
    2,
    CASE WHEN v_unv_blocked AND v_draft_blocked AND v_invite_blocked AND v_expired_blocked AND v_bid_1 IS NOT NULL
    THEN 'PASS' ELSE 'FAIL' END,
    'submit_bid enforces verification gate and event state/deadline/invite-only guards',
    format('unv=%s, draft=%s, invite=%s, exp=%s, bid1=%s', v_unv_blocked, v_draft_blocked, v_invite_blocked, v_expired_blocked, v_bid_1)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 3: Competitor isolation, host visibility, host_notes column denial & direct DML denial
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_comp_b_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_b_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_comp_b_sees_a FROM public.bids WHERE id = v_bid_1;

  BEGIN
    INSERT INTO public.bids (event_id, company_id, proposed_amount, cover_letter, valid_until)
    VALUES (v_evt_open_2, v_comp_b_id, 400000, v_long_cover, v_valid_until);
  EXCEPTION WHEN OTHERS THEN
    v_direct_insert_blocked := true;
  END;

  BEGIN
    UPDATE public.bids SET status = 'accepted' WHERE id = v_bid_1;
  EXCEPTION WHEN OTHERS THEN
    v_direct_update_blocked := true;
  END;

  BEGIN
    DELETE FROM public.bids WHERE id = v_bid_1;
  EXCEPTION WHEN OTHERS THEN
    v_direct_delete_blocked := true;
  END;

  RESET ROLE;

  -- Company A can select explicit 13 columns, but selecting host_notes is denied
  PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM id, event_id, company_id, proposed_amount, cover_letter, package_details, proposed_timeline, valid_until, status, withdrawn_at, accepted_at, created_at, updated_at
    FROM public.bids WHERE id = v_bid_1;
    v_explicit_select_ok := true;
  EXCEPTION WHEN OTHERS THEN
    v_explicit_select_ok := false;
  END;

  BEGIN
    PERFORM host_notes FROM public.bids WHERE id = v_bid_1;
  EXCEPTION WHEN OTHERS THEN
    v_host_notes_denied := true;
  END;
  RESET ROLE;

  -- Parent host sees bid rows (without host_notes) and cannot direct-UPDATE
  PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_host_sees_a FROM public.bids WHERE event_id = v_evt_open_1;
  BEGIN
    UPDATE public.bids SET proposed_amount = 1 WHERE id = v_bid_1;
  EXCEPTION WHEN OTHERS THEN
    v_host_update_blocked := true;
  END;
  RESET ROLE;

  INSERT INTO pg_temp.s4_verify_results VALUES (
    3,
    CASE WHEN v_comp_b_sees_a = 0
          AND v_host_sees_a = 1
          AND v_direct_insert_blocked
          AND v_direct_update_blocked
          AND v_direct_delete_blocked
          AND v_host_update_blocked
          AND v_explicit_select_ok
          AND v_host_notes_denied
    THEN 'PASS' ELSE 'FAIL' END,
    'Competitor isolation, host read access, host_notes denial & direct DML denial (D1)',
    format('compB=%s, host=%s, ins=%s, upd=%s, del=%s, hostUpd=%s, expSel=%s, notesDen=%s',
      v_comp_b_sees_a, v_host_sees_a, v_direct_insert_blocked, v_direct_update_blocked,
      v_direct_delete_blocked, v_host_update_blocked, v_explicit_select_ok, v_host_notes_denied)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 4: company_free 3/mo quota cap & DUPLICATE_BID without burning quota (D2)
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  v_bid_2 := public.submit_bid(v_evt_open_2, 420000, v_long_cover, v_pkg, v_tl, v_valid_until);
  v_bid_3 := public.submit_bid(v_evt_open_3, 450000, v_long_cover, v_pkg, v_tl, v_valid_until);

  SELECT bids_submitted_count INTO v_usage_after_3
  FROM public.subscription_usage
  WHERE subscriber_id = v_comp_a_uid
    AND period_month = date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka')::date;

  -- Duplicate bid on event 1 -> DUPLICATE_BID, quota stays 3
  BEGIN
    PERFORM public.submit_bid(v_evt_open_1, 560000, v_long_cover, v_pkg, v_tl, v_valid_until);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%DUPLICATE_BID%' THEN
      v_dup_blocked := true;
    END IF;
  END;

  -- 4th distinct bid -> QUOTA_EXCEEDED, quota stays 3
  BEGIN
    PERFORM public.submit_bid(v_evt_open_4, 300000, v_long_cover, v_pkg, v_tl, v_valid_until);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%QUOTA_EXCEEDED%' THEN
      v_quota_4_blocked := true;
    END IF;
  END;

  SELECT bids_submitted_count INTO v_usage_after_dup
  FROM public.subscription_usage
  WHERE subscriber_id = v_comp_a_uid
    AND period_month = date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka')::date;

  RESET ROLE;

  INSERT INTO pg_temp.s4_verify_results VALUES (
    4,
    CASE WHEN v_usage_after_3 = 3 AND v_dup_blocked AND v_quota_4_blocked AND v_usage_after_dup = 3
    THEN 'PASS' ELSE 'FAIL' END,
    'company_free capped at 3 bids/month and DUPLICATE_BID burns zero quota (D2)',
    format('after3=%s, dup=%s, q4=%s, afterDup=%s', v_usage_after_3, v_dup_blocked, v_quota_4_blocked, v_usage_after_dup)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 5: Shared contact-redaction vectors pass inside DB & submit_bid (D3)
  -- --------------------------------------------------------------------------
  -- BEGIN CONTACT_REDACTION_VECTORS_JSON (must stay identical to tests/fixtures/contact-redaction-vectors.json)
  v_vectors_json := $VECTORS$[
  {
    "name": "plain_bd_mobile_017",
    "input": "Call me at 01711223344 anytime.",
    "expected": "Call me at [Contact shared automatically after booking/award] anytime.",
    "expectRedacted": true
  },
  {
    "name": "plain_bd_mobile_018_013_019",
    "input": "Primary 01819334455, backup 01312345678, office 01999887766",
    "expected": "Primary [Contact shared automatically after booking/award], backup [Contact shared automatically after booking/award], office [Contact shared automatically after booking/award]",
    "expectRedacted": true
  },
  {
    "name": "plus_880_compact",
    "input": "Direct line +8801711223344 for urgent quote.",
    "expected": "Direct line [Contact shared automatically after booking/award] for urgent quote.",
    "expectRedacted": true
  },
  {
    "name": "plus_88_spaced",
    "input": "WhatsApp +88 01711 223344",
    "expected": "WhatsApp [Contact shared automatically after booking/award]",
    "expectRedacted": true
  },
  {
    "name": "plus_880_dashed",
    "input": "Reach +880 1711-223344 or +880-1711-223344",
    "expected": "Reach [Contact shared automatically after booking/award] or [Contact shared automatically after booking/award]",
    "expectRedacted": true
  },
  {
    "name": "880_without_plus_dashed",
    "input": "Hot line:8801912-345678",
    "expected": "Hot line:[Contact shared automatically after booking/award]",
    "expectRedacted": true
  },
  {
    "name": "spaced_and_multi_dashed_local",
    "input": "Numbers 017 1122 3344 and 01711-22-33-44",
    "expected": "Numbers [Contact shared automatically after booking/award] and [Contact shared automatically after booking/award]",
    "expectRedacted": true
  },
  {
    "name": "adjacent_comma_separated",
    "input": "01711223344,01811223344",
    "expected": "[Contact shared automatically after booking/award],[Contact shared automatically after booking/award]",
    "expectRedacted": true
  },
  {
    "name": "bengali_digits_plain",
    "input": "যোগাযোগ করুন ০১৭১১২২৩৩৪৪ নম্বরে।",
    "expected": "যোগাযোগ করুন [Contact shared automatically after booking/award] নম্বরে।",
    "expectRedacted": true
  },
  {
    "name": "bengali_digits_prefixed_with_bdt_preserved",
    "input": "মোট বাজেট ৳ ১২,৫০,০০০ টাকা। যোগাযোগ: +৮৮০ ১৭১১-২২৩৩৪৪ অথবা ০১৮১৯ ৩৩৪৪৫৫",
    "expected": "মোট বাজেট ৳ ১২,৫০,০০০ টাকা। যোগাযোগ: [Contact shared automatically after booking/award] অথবা [Contact shared automatically after booking/award]",
    "expectRedacted": true
  },
  {
    "name": "email_standard_and_plus",
    "input": "Email sales@utsab-events.com.bd or info+bid@gmail.com for details.",
    "expected": "Email [Contact shared automatically after booking/award] or [Contact shared automatically after booking/award] for details.",
    "expectRedacted": true
  },
  {
    "name": "whatsapp_wa_me_links",
    "input": "Chat on https://wa.me/8801711223344 or wa.me/01711223344?text=hello",
    "expected": "Chat on [Contact shared automatically after booking/award] or [Contact shared automatically after booking/award]",
    "expectRedacted": true
  },
  {
    "name": "telegram_t_me_links_with_trailing_period",
    "input": "Reach us at https://t.me/utsab_bd. Also t.me/+8801711223344",
    "expected": "Reach us at [Contact shared automatically after booking/award]. Also [Contact shared automatically after booking/award]",
    "expectRedacted": true
  },
  {
    "name": "mixed_phone_email_bengali_cover_letter",
    "input": "Full Dhaka wedding decor package. Call +88 01711-223344, write planner@dhaka.bd, or call ০১৯১২৩৪৫৬৭৮.",
    "expected": "Full Dhaka wedding decor package. Call [Contact shared automatically after booking/award], write [Contact shared automatically after booking/award], or call [Contact shared automatically after booking/award].",
    "expectRedacted": true
  },
  {
    "name": "false_positive_bdt_formatted",
    "input": "Total package price is ৳ 12,50,000 including VAT and stage setup.",
    "expected": "Total package price is ৳ 12,50,000 including VAT and stage setup.",
    "expectRedacted": false
  },
  {
    "name": "false_positive_bdt_plain_digits",
    "input": "Estimated cost 750000 to 1250000 BDT.",
    "expected": "Estimated cost 750000 to 1250000 BDT.",
    "expectRedacted": false
  },
  {
    "name": "false_positive_bdt_bengali_digits",
    "input": "মোট প্রস্তাবিত মূল্য ৳ ১২,৫০,০০০ টাকা মাত্র।",
    "expected": "মোট প্রস্তাবিত মূল্য ৳ ১২,৫০,০০০ টাকা মাত্র।",
    "expectRedacted": false
  },
  {
    "name": "false_positive_dates_and_guests",
    "input": "Event date: 2027-01-15 for 450 guests. Setup 01-05-2027, 12 tables, 30 days.",
    "expected": "Event date: 2027-01-15 for 450 guests. Setup 01-05-2027, 12 tables, 30 days.",
    "expectRedacted": false
  },
  {
    "name": "false_positive_invalid_prefix_and_long_numbers",
    "input": "Ref #20270171, code 01211223344, serial 1017112233445, অতিথি ৪৫০ জন, তারিখ ২০২৭-০১-১৫",
    "expected": "Ref #20270171, code 01211223344, serial 1017112233445, অতিথি ৪৫০ জন, তারিখ ২০২৭-০১-১৫",
    "expectRedacted": false
  }
]$VECTORS$::jsonb;
  -- END CONTACT_REDACTION_VECTORS_JSON

  FOR v_vec IN SELECT value FROM jsonb_array_elements(v_vectors_json) LOOP
    v_actual_redacted := public.redact_contact_info(v_vec ->> 'input');
    IF v_actual_redacted IS DISTINCT FROM (v_vec ->> 'expected') THEN
      v_vec_ok := false;
      v_vec_fail_name := COALESCE(v_vec ->> 'name', 'unknown');
      EXIT;
    END IF;
  END LOOP;

  -- Also verify nested JSONB strings inside submit_bid were redacted on v_bid_1
  PERFORM set_config('request.jwt.claim.sub', v_comp_b_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_b_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  v_bid_5 := public.submit_bid(
    v_evt_open_5,
    650000,
    v_long_cover,
    '[{"title":"Decor 01711223344","description":"Write pkg@utsab.bd for layout","quantity":1,"unit_price":650000}]'::jsonb,
    '[{"title":"Kickoff ০১৭১১-২২৩৩৪৪","due_date":"2027-01-15","notes":"Join https://wa.me/8801711223344"}]'::jsonb,
    v_valid_until
  );
  RESET ROLE;

  SELECT * INTO v_bid_row FROM public.bids WHERE id = v_bid_5;
  v_bid_redacted_ok := (
    v_bid_row.cover_letter NOT LIKE '%1711%'
    AND v_bid_row.cover_letter NOT LIKE '%ops@agency.bd%'
    AND v_bid_row.cover_letter NOT LIKE '%০১৮১৯%'
    AND (v_bid_row.package_details -> 0 ->> 'title') NOT LIKE '%01711%'
    AND (v_bid_row.package_details -> 0 ->> 'description') NOT LIKE '%pkg@utsab.bd%'
    AND (v_bid_row.proposed_timeline -> 0 ->> 'title') NOT LIKE '%০১৭১১%'
    AND (v_bid_row.proposed_timeline -> 0 ->> 'notes') NOT LIKE '%wa.me%'
  );

  INSERT INTO pg_temp.s4_verify_results VALUES (
    5,
    CASE WHEN v_vec_ok AND v_bid_redacted_ok THEN 'PASS' ELSE 'FAIL' END,
    'Authoritative contact redaction matches all fixture vectors in cover_letter & nested JSONB (D3)',
    format('vectors_ok=%s (%s), bid_nested_ok=%s', v_vec_ok, v_vec_fail_name, v_bid_redacted_ok)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 6: update_bid (ok before shortlist/deadline, no quota burned; blocked after)
  --          and withdraw_bid (sets withdrawn_at, no quota refund, re-bid blocked)
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  PERFORM public.update_bid(v_bid_1, 575000, v_long_cover || ' Updated.', v_pkg, v_tl, v_valid_until);
  SELECT bids_submitted_count INTO v_usage_after_upd
  FROM public.subscription_usage
  WHERE subscriber_id = v_comp_a_uid
    AND period_month = date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka')::date;

  RESET ROLE;

  -- Simulate host shortlisting v_bid_1 (service/migration role)
  UPDATE public.bids SET status = 'shortlisted' WHERE id = v_bid_1;

  PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM public.update_bid(v_bid_1, 590000, v_long_cover, v_pkg, v_tl, v_valid_until);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%INVALID_STATE_TRANSITION%' THEN v_upd_shortlisted_blocked := true; END IF;
  END;

  -- Withdraw shortlisted v_bid_1 -> succeeds, sets withdrawn_at, quota stays 3, re-bid blocked
  v_withdraw_status := public.withdraw_bid(v_bid_1);
  SELECT withdrawn_at INTO v_withdrawn_at FROM public.bids WHERE id = v_bid_1;
  SELECT bids_submitted_count INTO v_usage_after_withdraw
  FROM public.subscription_usage
  WHERE subscriber_id = v_comp_a_uid
    AND period_month = date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka')::date;

  BEGIN
    PERFORM public.submit_bid(v_evt_open_1, 580000, v_long_cover, v_pkg, v_tl, v_valid_until);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%DUPLICATE_BID%' THEN v_rebid_after_withdraw_blocked := true; END IF;
  END;
  RESET ROLE;

  -- Simulate deadline passed on v_evt_open_2, verify update_bid on v_bid_2 fails
  UPDATE public.events SET bidding_deadline = now() - interval '5 minutes' WHERE id = v_evt_open_2;
  PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM public.update_bid(v_bid_2, 430000, v_long_cover, v_pkg, v_tl, v_valid_until);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%INVALID_STATE_TRANSITION%' THEN v_upd_deadline_blocked := true; END IF;
  END;
  RESET ROLE;

  INSERT INTO pg_temp.s4_verify_results VALUES (
    6,
    CASE WHEN v_usage_after_upd = 3
          AND v_upd_shortlisted_blocked
          AND v_upd_deadline_blocked
          AND v_withdraw_status = 'withdrawn'
          AND v_withdrawn_at IS NOT NULL
          AND v_usage_after_withdraw = 3
          AND v_rebid_after_withdraw_blocked
    THEN 'PASS' ELSE 'FAIL' END,
    'update_bid & withdraw_bid enforce state/deadline locks, zero refund, and final withdraw (D2/D5)',
    format('updQuota=%s, shortBlk=%s, deadBlk=%s, wd=%s, wdAt=%s, wdQuota=%s, rebidBlk=%s',
      v_usage_after_upd, v_upd_shortlisted_blocked, v_upd_deadline_blocked,
      v_withdraw_status, (v_withdrawn_at IS NOT NULL), v_usage_after_withdraw, v_rebid_after_withdraw_blocked)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 7: company_open_events & attachment visibility isolation (D4)
  -- --------------------------------------------------------------------------
  SELECT NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'company_open_events'
      AND column_name IN ('host_id', 'address_line', 'winning_bid_id', 'awarded_company_id', 'agreed_total_amount', 'cancellation_reason', 'cancelled_by', 'cancelled_at')
  ) INTO v_view_cols_ok;

  SET LOCAL ROLE anon;
  BEGIN
    SELECT count(*) INTO v_anon_open_cnt FROM public.company_open_events;
  EXCEPTION WHEN OTHERS THEN
    v_anon_open_denied := true;
    v_anon_open_cnt := 0;
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_comp_unv_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_unv_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_unv_open_cnt FROM public.company_open_events;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_host_open_cnt FROM public.company_open_events;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_comp_open_cnt
  FROM public.company_open_events
  WHERE id IN (v_evt_open_1, v_evt_draft, v_evt_invite, v_evt_expired, v_evt_cancelled);
  SELECT count(*) INTO v_comp_base_events_cnt FROM public.events WHERE host_id = v_host_uid;
  SELECT count(*) INTO v_att_open_cnt FROM public.event_attachments WHERE event_id = v_evt_open_1;
  SELECT count(*) INTO v_att_hidden_cnt FROM public.event_attachments WHERE event_id IN (v_evt_draft, v_evt_invite);
  RESET ROLE;

  INSERT INTO pg_temp.s4_verify_results VALUES (
    7,
    CASE WHEN v_view_cols_ok
          AND (v_anon_open_denied OR v_anon_open_cnt = 0)
          AND v_unv_open_cnt = 0
          AND v_host_open_cnt = 0
          AND v_comp_open_cnt = 1
          AND v_comp_base_events_cnt = 0
          AND v_att_open_cnt = 1
          AND v_att_hidden_cnt = 0
    THEN 'PASS' ELSE 'FAIL' END,
    'company_open_events & event_attachments mask host PII/address and hide draft/invite/expired (D4)',
    format('cols=%s, anonDen=%s, unv=%s, host=%s, openVisible=%s/1, baseEvents=%s, attOpen=%s, attHid=%s',
      v_view_cols_ok, v_anon_open_denied, v_unv_open_cnt, v_host_open_cnt, v_comp_open_cnt,
      v_comp_base_events_cnt, v_att_open_cnt, v_att_hidden_cnt)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 8: Host edit lock when active bid exists & cancel_event expires bids (D6)
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- v_evt_open_5 has active submitted bid v_bid_5 -> editing title must fail
  BEGIN
    UPDATE public.events SET title = 'Host Attempts Edit With Active Bid' WHERE id = v_evt_open_5;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%INVALID_STATE_TRANSITION%' THEN
      v_host_edit_locked := true;
    END IF;
  END;

  v_cancel_status := public.cancel_event(v_evt_open_5, 'Host cancelling event after bids arrived');
  RESET ROLE;

  SELECT status INTO v_bid_after_cancel_status FROM public.bids WHERE id = v_bid_5;

  INSERT INTO pg_temp.s4_verify_results VALUES (
    8,
    CASE WHEN v_host_edit_locked AND v_cancel_status = 'cancelled' AND v_bid_after_cancel_status = 'expired'
    THEN 'PASS' ELSE 'FAIL' END,
    'Published event edits locked while active bids exist; cancel_event expires active bids (D6)',
    format('editLocked=%s, cancelStatus=%s, bidAfterCancel=%s',
      v_host_edit_locked, v_cancel_status, v_bid_after_cancel_status)
  );

  -- Clean up synthetic test data
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  DELETE FROM auth.users WHERE email LIKE '%@s4-verify.plankori.local';

  FOR rec IN SELECT * FROM pg_temp.s4_verify_results ORDER BY check_no LOOP
    RAISE NOTICE '[%] Check % — % (%)', rec.status, rec.check_no, rec.check_name, rec.details;
  END LOOP;
END;
$$;

SELECT check_no, status, check_name, details
FROM pg_temp.s4_verify_results
ORDER BY check_no;
