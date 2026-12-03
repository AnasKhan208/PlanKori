-- ============================================================================
-- PlanKori — Slice S5 SQL Integration Verification Script (Hosted Supabase)
-- File: docs/sql/tests/s5-verify.sql
-- Usage: Paste into the Supabase SQL Editor after applying
--        supabase/migrations/0005_s05_invitations_award.sql and click Run.
-- Expected Output: Every check row prints status = 'PASS' (0 'FAIL' rows).
-- Cleanup: All synthetic @s5-verify.plankori.local accounts and rows are removed.
-- ============================================================================

CREATE TEMP TABLE IF NOT EXISTS pg_temp.s5_verify_results (
  check_no int PRIMARY KEY,
  status text NOT NULL,
  check_name text NOT NULL,
  details text NOT NULL
);
GRANT ALL ON TABLE pg_temp.s5_verify_results TO authenticated, anon;
TRUNCATE TABLE pg_temp.s5_verify_results;

DO $$
DECLARE
  v_host_free_uid uuid := '00000000-0000-4000-8000-000000000501';
  v_host_basic_uid uuid := '00000000-0000-4000-8000-000000000502';
  v_comp_a_uid uuid := '00000000-0000-4000-8000-000000000503';
  v_comp_b_uid uuid := '00000000-0000-4000-8000-000000000504';
  v_comp_c_uid uuid := '00000000-0000-4000-8000-000000000505';
  v_comp_d_uid uuid := '00000000-0000-4000-8000-000000000506';
  v_comp_unv_uid uuid := '00000000-0000-4000-8000-000000000507';
  v_admin_uid uuid := '00000000-0000-4000-8000-000000000508';

  v_comp_a_id uuid;
  v_comp_b_id uuid;
  v_comp_c_id uuid;
  v_comp_d_id uuid;
  v_comp_unv_id uuid;
  v_cat_id uuid;

  v_dhaka_today date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_event_date date := ((now() AT TIME ZONE 'Asia/Dhaka')::date + 45);
  v_deadline timestamptz := now() + interval '20 days';
  v_valid_until timestamptz := now() + interval '30 days';

  v_evt_free_pub uuid;
  v_evt_invite_only uuid;
  v_evt_award_ok uuid;
  v_evt_no_phone uuid;
  v_evt_expired_win uuid;
  v_evt_today_date uuid;
  v_evt_unv_award uuid;
  v_evt_grace_fb uuid;

  v_bid_a uuid;
  v_bid_b uuid;
  v_bid_c_withdrawn uuid;
  v_bid_no_phone uuid;
  v_bid_exp_win uuid;
  v_bid_today uuid;
  v_bid_expired uuid;
  v_bid_unv uuid;
  v_bid_grace uuid;

  v_inv_id uuid;
  v_inv_msg text;
  v_inv_status public.invitation_status;
  v_dec_reason text;
  v_award_json jsonb;

  -- Check 1: D1 privileges & RLS
  v_rls_ok boolean := false;
  v_priv_ok boolean := false;
  v_inv_ins_blocked boolean := false;
  v_inv_upd_blocked boolean := false;
  v_inv_del_blocked boolean := false;
  v_mil_ins_blocked boolean := false;
  v_mil_upd_blocked boolean := false;
  v_mil_del_blocked boolean := false;
  v_host_notes_denied boolean := false;

  -- Check 2: D3b plan limits
  v_limits_ok boolean := false;
  v_limits_detail text := '';

  -- Check 3: D3 shared milestone vectors
  v_vectors_json jsonb;
  v_vec jsonb;
  v_exp jsonb;
  v_vec_ok boolean := true;
  v_vec_fail text := '';
  v_sched_row record;
  v_idx int;

  -- Check 4: D4 invitations
  v_dup_inv_blocked boolean := false;
  v_unv_inv_blocked boolean := false;
  v_cap_4_blocked boolean := false;
  v_nonowner_inv_blocked boolean := false;
  v_redacted_inv_ok boolean := false;
  v_view_status_1 public.invitation_status;
  v_view_status_2 public.invitation_status;
  v_dec_status public.invitation_status;
  v_dec_redacted_ok boolean := false;
  v_dec_after_bid_blocked boolean := false;

  -- Check 5: D5 company_open_events & submit_bid invite-only
  v_comp_a_sees_invite boolean := false;
  v_comp_b_sees_declined boolean := false;
  v_comp_d_sees_uninvited boolean := false;
  v_unv_sees_invite boolean := false;
  v_att_a_cnt int := 0;
  v_att_b_cnt int := 0;
  v_att_d_cnt int := 0;
  v_bid_uninvited_blocked boolean := false;
  v_bid_declined_blocked boolean := false;
  v_inv_after_bid_status public.invitation_status;

  -- Check 6: D6 host_notes RPC isolation
  v_notes_cnt int := 0;
  v_notes_val text := '';
  v_comp_save_notes_blk boolean := false;
  v_comp_get_notes_blk boolean := false;
  v_other_host_notes_blk boolean := false;
  v_wd_notes_blk boolean := false;

  -- Check 7: D7 shortlist_or_reject_bid
  v_sl_status public.bid_status;
  v_unsl_blocked boolean := false;
  v_sl_rej_status public.bid_status;
  v_reopen_rej_blocked boolean := false;
  v_nonowner_sl_blocked boolean := false;

  -- Check 8: D8 award_event_to_bid + snapshot + fallback + error cases
  v_phone_req_blocked boolean := false;
  v_win_exp_blocked boolean := false;
  v_today_date_blocked boolean := false;
  v_bid_exp_blocked boolean := false;
  v_unv_comp_blocked boolean := false;
  v_reaward_blocked boolean := false;
  v_evt_awarded_status public.event_status;
  v_evt_win_bid uuid;
  v_evt_awarded_comp uuid;
  v_evt_agreed numeric(12, 2);
  v_bid_a_final public.bid_status;
  v_bid_b_final public.bid_status;
  v_bid_c_final public.bid_status;
  v_mil_cnt int := 0;
  v_mil_sum numeric(12, 2) := 0;
  v_mil_rate numeric(5, 2) := -1;
  v_mil_grace_rate numeric(5, 2) := -1;

  -- Check 9: D1 select visibility on invitations & milestones
  v_comp_a_inv_cnt int := 0;
  v_comp_d_inv_cnt int := 0;
  v_comp_a_mil_cnt int := 0;
  v_comp_b_mil_cnt int := 0;
  v_admin_mil_cnt int := 0;

  rec record;
BEGIN
  -- Clean leftover synthetic @s5-verify.plankori.local data if previous run aborted
  DELETE FROM public.escrow_milestones
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s5-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s5-verify.plankori.local');
  DELETE FROM auth.users WHERE email LIKE '%@s5-verify.plankori.local';

  -- Insert synthetic auth.users
  INSERT INTO auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, aud, role)
  VALUES
    (v_host_free_uid,  '00000000-0000-0000-0000-000000000000', 'host-free@s5-verify.plankori.local',  '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"host","full_name":"S5 Verify Host Free"}', now(), now(), 'authenticated', 'authenticated'),
    (v_host_basic_uid, '00000000-0000-0000-0000-000000000000', 'host-basic@s5-verify.plankori.local', '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"host","full_name":"S5 Verify Host Basic"}', now(), now(), 'authenticated', 'authenticated'),
    (v_comp_a_uid,     '00000000-0000-0000-0000-000000000000', 'comp-a@s5-verify.plankori.local',     '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"company","full_name":"S5 Verify Comp A","company_name":"S5 Verify Comp A"}', now(), now(), 'authenticated', 'authenticated'),
    (v_comp_b_uid,     '00000000-0000-0000-0000-000000000000', 'comp-b@s5-verify.plankori.local',     '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"company","full_name":"S5 Verify Comp B","company_name":"S5 Verify Comp B"}', now(), now(), 'authenticated', 'authenticated'),
    (v_comp_c_uid,     '00000000-0000-0000-0000-000000000000', 'comp-c@s5-verify.plankori.local',     '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"company","full_name":"S5 Verify Comp C","company_name":"S5 Verify Comp C"}', now(), now(), 'authenticated', 'authenticated'),
    (v_comp_d_uid,     '00000000-0000-0000-0000-000000000000', 'comp-d@s5-verify.plankori.local',     '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"company","full_name":"S5 Verify Comp D","company_name":"S5 Verify Comp D"}', now(), now(), 'authenticated', 'authenticated'),
    (v_comp_unv_uid,   '00000000-0000-0000-0000-000000000000', 'comp-unv@s5-verify.plankori.local',   '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"company","full_name":"S5 Verify Comp Unv","company_name":"S5 Verify Comp Unv"}', now(), now(), 'authenticated', 'authenticated'),
    (v_admin_uid,      '00000000-0000-0000-0000-000000000000', 'admin@s5-verify.plankori.local',      '$2a$10$VerifyOnlyPlaceholderHash00000000000000000000000000', now(), '{"provider":"email","providers":["email"]}', '{"role":"admin","full_name":"S5 Verify Admin"}', now(), now(), 'authenticated', 'authenticated');

  -- Ensure profiles & phones (v_host_free_uid starts WITHOUT phone for PHONE_REQUIRED test; v_host_basic_uid HAS phone)
  UPDATE public.profiles SET phone = NULL WHERE id = v_host_free_uid;
  UPDATE public.profiles SET phone = '+8801711000502' WHERE id = v_host_basic_uid;
  UPDATE public.profiles SET role = 'admin', is_active = true WHERE id = v_admin_uid;

  -- Ensure verified companies
  SELECT id INTO v_comp_a_id FROM public.companies WHERE owner_id = v_comp_a_uid;
  SELECT id INTO v_comp_b_id FROM public.companies WHERE owner_id = v_comp_b_uid;
  SELECT id INTO v_comp_c_id FROM public.companies WHERE owner_id = v_comp_c_uid;
  SELECT id INTO v_comp_d_id FROM public.companies WHERE owner_id = v_comp_d_uid;
  SELECT id INTO v_comp_unv_id FROM public.companies WHERE owner_id = v_comp_unv_uid;

  UPDATE public.companies SET verification_status = 'verified', division = 'Dhaka' WHERE id IN (v_comp_a_id, v_comp_b_id, v_comp_c_id, v_comp_d_id);
  UPDATE public.companies SET verification_status = 'pending', division = 'Dhaka' WHERE id = v_comp_unv_id;

  -- Assign subscriptions (handle_new_user already created initial free subscription rows):
  -- host_basic -> host_basic (10 invites)
  UPDATE public.subscriptions
  SET plan_id = (SELECT id FROM public.subscription_plans WHERE code = 'host_basic'),
      status = 'active',
      current_period_start = now() - interval '1 day',
      current_period_end = now() + interval '29 days',
      grace_period_end = NULL
  WHERE subscriber_id = v_host_basic_uid
    AND status IN ('trialing', 'active', 'past_due');

  -- comp_a -> company_basic (3.00%)
  UPDATE public.subscriptions
  SET plan_id = (SELECT id FROM public.subscription_plans WHERE code = 'company_basic'),
      status = 'active',
      current_period_start = now() - interval '1 day',
      current_period_end = now() + interval '29 days',
      grace_period_end = NULL
  WHERE subscriber_id = v_comp_a_uid
    AND status IN ('trialing', 'active', 'past_due');

  -- comp_b -> past_due company_premium (1.50%) within grace period -> must snapshot 1.50%
  UPDATE public.subscriptions
  SET plan_id = (SELECT id FROM public.subscription_plans WHERE code = 'company_premium'),
      status = 'past_due',
      current_period_start = now() - interval '25 days',
      current_period_end = now() - interval '1 day',
      grace_period_end = now() + interval '3 days'
  WHERE subscriber_id = v_comp_b_uid
    AND status IN ('trialing', 'active', 'past_due');

  SELECT id INTO v_cat_id FROM public.event_categories WHERE is_active = true ORDER BY display_order ASC LIMIT 1;

  -- --------------------------------------------------------------------------
  -- CHECK 1: D1 schema, RLS enabled, and REVOKE ALL / SELECT-only client grants
  -- --------------------------------------------------------------------------
  SELECT
    (SELECT bool_and(c.relrowsecurity)
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname IN ('event_invitations', 'escrow_milestones'))
    AND EXISTS (
      SELECT 1 FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = 'escrow_milestones'
        AND indexname = 'idx_escrow_milestones_host_to_company_unique'
    )
    AND EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'event_invitations' AND column_name = 'decline_reason'
    )
    AND EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'escrow_milestones' AND column_name = 'booking_id'
    )
  INTO v_rls_ok;

  SELECT
    NOT has_table_privilege('anon', 'public.event_invitations', 'SELECT, INSERT, UPDATE, DELETE')
    AND NOT has_table_privilege('anon', 'public.escrow_milestones', 'SELECT, INSERT, UPDATE, DELETE')
    AND has_table_privilege('authenticated', 'public.event_invitations', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'public.event_invitations', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'public.event_invitations', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.event_invitations', 'DELETE')
    AND has_table_privilege('authenticated', 'public.escrow_milestones', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'public.escrow_milestones', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'public.escrow_milestones', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.escrow_milestones', 'DELETE')
    AND NOT has_column_privilege('authenticated', 'public.bids', 'host_notes', 'SELECT')
    AND NOT has_column_privilege('authenticated', 'public.bids', 'host_notes', 'UPDATE')
  INTO v_priv_ok;

  INSERT INTO pg_temp.s5_verify_results VALUES (
    1,
    CASE WHEN v_rls_ok AND v_priv_ok THEN 'PASS' ELSE 'FAIL' END,
    'D1/D2 schema, RLS enabled, partial unique index, SELECT-only grants & host_notes column lock',
    format('rlsAndSchema=%s, privOk=%s', v_rls_ok, v_priv_ok)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 2: D3b subscription_plans.max_invites_per_event values
  -- --------------------------------------------------------------------------
  SELECT
    (SELECT string_agg(code || '=' || coalesce(max_invites_per_event::text, 'NULL'), ', ' ORDER BY code)
     FROM public.subscription_plans)
  INTO v_limits_detail;

  SELECT
    (SELECT max_invites_per_event FROM public.subscription_plans WHERE code = 'host_free') = 3
    AND (SELECT max_invites_per_event FROM public.subscription_plans WHERE code = 'host_basic') = 10
    AND (SELECT max_invites_per_event FROM public.subscription_plans WHERE code = 'host_premium') IS NULL
    AND (SELECT count(*) FROM public.subscription_plans WHERE code LIKE 'company_%' AND max_invites_per_event IS NOT NULL) = 0
    AND (SELECT count(*) FROM public.subscription_plans WHERE code LIKE 'vendor_%' AND max_invites_per_event IS NOT NULL) = 0
  INTO v_limits_ok;

  INSERT INTO pg_temp.s5_verify_results VALUES (
    2,
    CASE WHEN v_limits_ok THEN 'PASS' ELSE 'FAIL' END,
    'subscription_plans.max_invites_per_event matches D3b (3 / 10 / NULL)',
    v_limits_detail
  );

  -- --------------------------------------------------------------------------
  -- CHECK 3: D3 shared test vectors (tests/fixtures/milestone-schedule-vectors.json)
  -- --------------------------------------------------------------------------
  v_vectors_json := $VEC$
  [
    {
      "name": "docs_05_worked_example",
      "totalAmount": 500000, "commissionRatePct": 3, "awardDate": "2027-01-01", "eventDate": "2027-02-15", "eventEndDate": null,
      "expected": [
        {"sequenceOrder": 1, "milestoneType": "advance", "title": "Advance (30%)", "percentage": 30, "grossAmount": 150000, "commissionRatePct": 3, "commissionAmount": 4500, "netPayoutAmount": 145500, "dueDate": "2027-01-01"},
        {"sequenceOrder": 2, "milestoneType": "milestone", "title": "Pre-event milestone (40%)", "percentage": 40, "grossAmount": 200000, "commissionRatePct": 3, "commissionAmount": 6000, "netPayoutAmount": 194000, "dueDate": "2027-02-08"},
        {"sequenceOrder": 3, "milestoneType": "final", "title": "Final payment (30%)", "percentage": 30, "grossAmount": 150000, "commissionRatePct": 3, "commissionAmount": 4500, "netPayoutAmount": 145500, "dueDate": "2027-02-15"}
      ]
    },
    {
      "name": "rounding_100001_01_free_multiday",
      "totalAmount": 100001.01, "commissionRatePct": 5, "awardDate": "2027-03-01", "eventDate": "2027-03-20", "eventEndDate": "2027-03-22",
      "expected": [
        {"sequenceOrder": 1, "milestoneType": "advance", "title": "Advance (30%)", "percentage": 30, "grossAmount": 30000.3, "commissionRatePct": 5, "commissionAmount": 1500.02, "netPayoutAmount": 28500.28, "dueDate": "2027-03-01"},
        {"sequenceOrder": 2, "milestoneType": "milestone", "title": "Pre-event milestone (40%)", "percentage": 40, "grossAmount": 40000.4, "commissionRatePct": 5, "commissionAmount": 2000.02, "netPayoutAmount": 38000.38, "dueDate": "2027-03-13"},
        {"sequenceOrder": 3, "milestoneType": "final", "title": "Final payment (30%)", "percentage": 30, "grossAmount": 30000.31, "commissionRatePct": 5, "commissionAmount": 1500.02, "netPayoutAmount": 28500.29, "dueDate": "2027-03-22"}
      ]
    },
    {
      "name": "rounding_333333_33_premium_within_7d",
      "totalAmount": 333333.33, "commissionRatePct": 1.5, "awardDate": "2027-04-10", "eventDate": "2027-04-15", "eventEndDate": null,
      "expected": [
        {"sequenceOrder": 1, "milestoneType": "advance", "title": "Advance (30%)", "percentage": 30, "grossAmount": 100000, "commissionRatePct": 1.5, "commissionAmount": 1500, "netPayoutAmount": 98500, "dueDate": "2027-04-10"},
        {"sequenceOrder": 2, "milestoneType": "milestone", "title": "Pre-event milestone (40%)", "percentage": 40, "grossAmount": 133333.33, "commissionRatePct": 1.5, "commissionAmount": 2000, "netPayoutAmount": 131333.33, "dueDate": "2027-04-14"},
        {"sequenceOrder": 3, "milestoneType": "final", "title": "Final payment (30%)", "percentage": 30, "grossAmount": 100000, "commissionRatePct": 1.5, "commissionAmount": 1500, "netPayoutAmount": 98500, "dueDate": "2027-04-15"}
      ]
    },
    {
      "name": "large_2500000_premium_last_minute",
      "totalAmount": 2500000, "commissionRatePct": 1.5, "awardDate": "2027-05-10", "eventDate": "2027-05-11", "eventEndDate": null,
      "expected": [
        {"sequenceOrder": 1, "milestoneType": "advance", "title": "Advance (30%)", "percentage": 30, "grossAmount": 750000, "commissionRatePct": 1.5, "commissionAmount": 11250, "netPayoutAmount": 738750, "dueDate": "2027-05-10"},
        {"sequenceOrder": 2, "milestoneType": "milestone", "title": "Pre-event milestone (40%)", "percentage": 40, "grossAmount": 1000000, "commissionRatePct": 1.5, "commissionAmount": 15000, "netPayoutAmount": 985000, "dueDate": "2027-05-10"},
        {"sequenceOrder": 3, "milestoneType": "final", "title": "Final payment (30%)", "percentage": 30, "grossAmount": 750000, "commissionRatePct": 1.5, "commissionAmount": 11250, "netPayoutAmount": 738750, "dueDate": "2027-05-11"}
      ]
    },
    {
      "name": "seeded_300000_basic_exact_7d_boundary",
      "totalAmount": 300000, "commissionRatePct": 3, "awardDate": "2027-06-10", "eventDate": "2027-06-17", "eventEndDate": null,
      "expected": [
        {"sequenceOrder": 1, "milestoneType": "advance", "title": "Advance (30%)", "percentage": 30, "grossAmount": 90000, "commissionRatePct": 3, "commissionAmount": 2700, "netPayoutAmount": 87300, "dueDate": "2027-06-10"},
        {"sequenceOrder": 2, "milestoneType": "milestone", "title": "Pre-event milestone (40%)", "percentage": 40, "grossAmount": 120000, "commissionRatePct": 3, "commissionAmount": 3600, "netPayoutAmount": 116400, "dueDate": "2027-06-16"},
        {"sequenceOrder": 3, "milestoneType": "final", "title": "Final payment (30%)", "percentage": 30, "grossAmount": 90000, "commissionRatePct": 3, "commissionAmount": 2700, "netPayoutAmount": 87300, "dueDate": "2027-06-17"}
      ]
    },
    {
      "name": "rounding_half_up_333333_35_basic",
      "totalAmount": 333333.35, "commissionRatePct": 3, "awardDate": "2027-07-01", "eventDate": "2027-08-01", "eventEndDate": null,
      "expected": [
        {"sequenceOrder": 1, "milestoneType": "advance", "title": "Advance (30%)", "percentage": 30, "grossAmount": 100000.01, "commissionRatePct": 3, "commissionAmount": 3000, "netPayoutAmount": 97000.01, "dueDate": "2027-07-01"},
        {"sequenceOrder": 2, "milestoneType": "milestone", "title": "Pre-event milestone (40%)", "percentage": 40, "grossAmount": 133333.34, "commissionRatePct": 3, "commissionAmount": 4000, "netPayoutAmount": 129333.34, "dueDate": "2027-07-25"},
        {"sequenceOrder": 3, "milestoneType": "final", "title": "Final payment (30%)", "percentage": 30, "grossAmount": 100000, "commissionRatePct": 3, "commissionAmount": 3000, "netPayoutAmount": 97000, "dueDate": "2027-08-01"}
      ]
    }
  ]
  $VEC$::jsonb;

  FOR v_vec IN SELECT * FROM jsonb_array_elements(v_vectors_json) LOOP
    v_idx := 0;
    FOR v_sched_row IN
      SELECT *
      FROM public.calculate_milestone_schedule(
        (v_vec->>'totalAmount')::numeric,
        (v_vec->>'commissionRatePct')::numeric,
        (v_vec->>'eventDate')::date,
        NULLIF(v_vec->>'eventEndDate', '')::date,
        (v_vec->>'awardDate')::date
      )
      ORDER BY sequence_order ASC
    LOOP
      v_exp := v_vec->'expected'->v_idx;
      IF v_sched_row.sequence_order <> (v_exp->>'sequenceOrder')::int
         OR v_sched_row.milestone_type::text <> (v_exp->>'milestoneType')
         OR v_sched_row.title <> (v_exp->>'title')
         OR v_sched_row.percentage <> (v_exp->>'percentage')::numeric
         OR v_sched_row.gross_amount <> (v_exp->>'grossAmount')::numeric
         OR v_sched_row.commission_rate_pct <> (v_exp->>'commissionRatePct')::numeric
         OR v_sched_row.commission_amount <> (v_exp->>'commissionAmount')::numeric
         OR v_sched_row.net_payout_amount <> (v_exp->>'netPayoutAmount')::numeric
         OR v_sched_row.due_date <> (v_exp->>'dueDate')::date
      THEN
        v_vec_ok := false;
        v_vec_fail := coalesce(v_vec_fail || '; ', '') || (v_vec->>'name') || '#seq' || v_sched_row.sequence_order;
      END IF;
      v_idx := v_idx + 1;
    END LOOP;
    IF v_idx <> 3 THEN
      v_vec_ok := false;
      v_vec_fail := coalesce(v_vec_fail || '; ', '') || (v_vec->>'name') || '#len=' || v_idx;
    END IF;
  END LOOP;

  INSERT INTO pg_temp.s5_verify_results VALUES (
    3,
    CASE WHEN v_vec_ok THEN 'PASS' ELSE 'FAIL' END,
    'calculate_milestone_schedule matches all 6 shared D3 JSON test vectors',
    CASE WHEN v_vec_ok THEN 'All 6 shared vectors (18 milestones) matched exactly' ELSE 'Mismatches: ' || v_vec_fail END
  );

  -- Create synthetic events for Checks 4–9
  INSERT INTO public.events (host_id, category_id, title, description, event_date, division, district, guest_count, budget_min, budget_max, bidding_deadline, status, is_invite_only)
  VALUES
    (v_host_free_uid,  v_cat_id, 'S5 Verify Host Free Published Event',  'Synthetic published event testing invite cap of 3 for host_free', v_event_date, 'Dhaka', 'Dhaka', 200, 100000, 200000, v_deadline, 'published', false),
    (v_host_basic_uid, v_cat_id, 'S5 Verify Invite Only Retreat',        'Synthetic invite-only event testing D4/D5 visibility and bid response', v_event_date, 'Sylhet', 'Sylhet', 150, 250000, 400000, v_deadline, 'published', true),
    (v_host_basic_uid, v_cat_id, 'S5 Verify Atomic Award Event',         'Synthetic published event testing shortlist, reject, notes, and atomic award', v_event_date, 'Dhaka', 'Dhaka', 300, 300000, 500000, v_deadline, 'published', false),
    (v_host_free_uid,  v_cat_id, 'S5 Verify No Phone Award Event',       'Synthetic published event for host without phone', v_event_date, 'Dhaka', 'Dhaka', 120, 150000, 250000, v_deadline, 'published', false),
    (v_host_basic_uid, v_cat_id, 'S5 Verify Expired Award Window Event', 'Synthetic event whose 7-day award window expired', v_dhaka_today + 30, 'Dhaka', 'Dhaka', 120, 150000, 250000, now() - interval '8 days', 'bidding_closed', false),
    (v_host_basic_uid, v_cat_id, 'S5 Verify Same Day Dhaka Event',       'Synthetic event whose event_date = today (Asia/Dhaka)', v_dhaka_today, 'Dhaka', 'Dhaka', 100, 100000, 200000, now() + interval '1 hour', 'published', false),
    (v_host_basic_uid, v_cat_id, 'S5 Verify Unverified Comp Award',      'Synthetic event holding bid from company whose verification drops', v_event_date, 'Dhaka', 'Dhaka', 100, 100000, 200000, v_deadline, 'published', false),
    (v_host_basic_uid, v_cat_id, 'S5 Verify Grace PastDue Rate Award',   'Synthetic event awarded to past_due company_premium', v_event_date, 'Dhaka', 'Dhaka', 200, 200000, 350000, v_deadline, 'published', false);

  SELECT id INTO v_evt_free_pub    FROM public.events WHERE host_id = v_host_free_uid  AND title = 'S5 Verify Host Free Published Event';
  SELECT id INTO v_evt_invite_only FROM public.events WHERE host_id = v_host_basic_uid AND title = 'S5 Verify Invite Only Retreat';
  SELECT id INTO v_evt_award_ok    FROM public.events WHERE host_id = v_host_basic_uid AND title = 'S5 Verify Atomic Award Event';
  SELECT id INTO v_evt_no_phone    FROM public.events WHERE host_id = v_host_free_uid  AND title = 'S5 Verify No Phone Award Event';
  SELECT id INTO v_evt_expired_win FROM public.events WHERE host_id = v_host_basic_uid AND title = 'S5 Verify Expired Award Window Event';
  SELECT id INTO v_evt_today_date  FROM public.events WHERE host_id = v_host_basic_uid AND title = 'S5 Verify Same Day Dhaka Event';
  SELECT id INTO v_evt_unv_award   FROM public.events WHERE host_id = v_host_basic_uid AND title = 'S5 Verify Unverified Comp Award';
  SELECT id INTO v_evt_grace_fb    FROM public.events WHERE host_id = v_host_basic_uid AND title = 'S5 Verify Grace PastDue Rate Award';

  -- Attach a dummy attachment on v_evt_invite_only to verify RLS inheritance
  INSERT INTO public.event_attachments (event_id, uploaded_by, file_path, file_name, mime_type, file_size_bytes)
  VALUES (v_evt_invite_only, v_host_basic_uid, v_host_basic_uid::text || '/' || v_evt_invite_only::text || '/brief.pdf', 'brief.pdf', 'application/pdf', 12345);

  -- --------------------------------------------------------------------------
  -- CHECK 4: D4 invite_company_to_event limits/redaction + mark_viewed + decline
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_host_free_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_free_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- Invites 1, 2, 3 succeed
  v_inv_id := public.invite_company_to_event(v_evt_free_pub, v_comp_a_id, 'Please call +880 1711-223344 or email host@example.com');
  SELECT message INTO v_inv_msg FROM public.event_invitations WHERE id = v_inv_id;
  v_redacted_inv_ok := (v_inv_msg LIKE '%[Contact shared automatically after booking/award]%' AND v_inv_msg NOT LIKE '%1711%' AND v_inv_msg NOT LIKE '%host@example.com%');

  -- Duplicate must fail
  BEGIN
    PERFORM public.invite_company_to_event(v_evt_free_pub, v_comp_a_id, NULL);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%VALIDATION_ERROR%' THEN v_dup_inv_blocked := true; END IF;
  END;

  -- Unverified company must fail
  BEGIN
    PERFORM public.invite_company_to_event(v_evt_free_pub, v_comp_unv_id, NULL);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%VERIFICATION_REQUIRED%' THEN v_unv_inv_blocked := true; END IF;
  END;

  PERFORM public.invite_company_to_event(v_evt_free_pub, v_comp_b_id, NULL);
  PERFORM public.invite_company_to_event(v_evt_free_pub, v_comp_c_id, NULL);

  -- 4th invite on host_free cap 3 must raise INVITE_LIMIT_REACHED
  BEGIN
    PERFORM public.invite_company_to_event(v_evt_free_pub, v_comp_d_id, NULL);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%INVITE_LIMIT_REACHED%' THEN v_cap_4_blocked := true; END IF;
  END;

  -- Non-owner cannot invite on host_basic event
  BEGIN
    PERFORM public.invite_company_to_event(v_evt_invite_only, v_comp_a_id, NULL);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%FORBIDDEN%' THEN v_nonowner_inv_blocked := true; END IF;
  END;
  RESET ROLE;

  -- Host Basic invites comp_a & comp_b to invite-only event
  PERFORM set_config('request.jwt.claim.sub', v_host_basic_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_basic_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.invite_company_to_event(v_evt_invite_only, v_comp_a_id, 'Tailored Sylhet retreat invitation');
  PERFORM public.invite_company_to_event(v_evt_invite_only, v_comp_b_id, 'Backup invitation for Sylhet');
  RESET ROLE;

  -- comp_a marks invitation viewed (idempotent)
  PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_view_status_1 := public.mark_invitation_viewed(v_evt_invite_only);
  v_view_status_2 := public.mark_invitation_viewed(v_evt_invite_only);
  RESET ROLE;

  -- comp_b declines invitation with PII in reason
  PERFORM set_config('request.jwt.claim.sub', v_comp_b_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_b_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_dec_status := public.decline_invitation(v_evt_invite_only, 'Schedule conflict; call 01811223344');
  SELECT decline_reason INTO v_dec_reason FROM public.event_invitations WHERE event_id = v_evt_invite_only AND company_id = v_comp_b_id;
  v_dec_redacted_ok := (v_dec_reason LIKE '%[Contact shared automatically after booking/award]%' AND v_dec_reason NOT LIKE '%01811223344%');
  RESET ROLE;

  INSERT INTO pg_temp.s5_verify_results VALUES (
    4,
    CASE WHEN v_redacted_inv_ok AND v_dup_inv_blocked AND v_unv_inv_blocked AND v_cap_4_blocked AND v_nonowner_inv_blocked
          AND v_view_status_1 = 'viewed' AND v_view_status_2 = 'viewed'
          AND v_dec_status = 'declined' AND v_dec_redacted_ok
    THEN 'PASS' ELSE 'FAIL' END,
    'invite_company_to_event limits/redaction + mark_invitation_viewed + decline_invitation (D4)',
    format('redactInv=%s, dupBlk=%s, unvBlk=%s, cap4Blk=%s, nonOwnBlk=%s, view=%s/%s, dec=%s, redactDec=%s',
      v_redacted_inv_ok, v_dup_inv_blocked, v_unv_inv_blocked, v_cap_4_blocked, v_nonowner_inv_blocked,
      v_view_status_1, v_view_status_2, v_dec_status, v_dec_redacted_ok)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 5: D5 company_open_events invite-only visibility, submit_bid -> responded, decline-blocks-bid
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_comp_d_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_d_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) > 0 INTO v_comp_d_sees_uninvited FROM public.company_open_events WHERE id = v_evt_invite_only;
  SELECT count(*) INTO v_att_d_cnt FROM public.event_attachments WHERE event_id = v_evt_invite_only;
  BEGIN
    PERFORM public.submit_bid(v_evt_invite_only, 310000, repeat('Experience cover letter ', 3), '[{"title":"Pkg","quantity":1,"unit_price":310000}]'::jsonb, '[]'::jsonb, v_valid_until);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%INVALID_STATE_TRANSITION%' THEN v_bid_uninvited_blocked := true; END IF;
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_comp_b_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_b_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) > 0 INTO v_comp_b_sees_declined FROM public.company_open_events WHERE id = v_evt_invite_only;
  SELECT count(*) INTO v_att_b_cnt FROM public.event_attachments WHERE event_id = v_evt_invite_only;
  BEGIN
    PERFORM public.submit_bid(v_evt_invite_only, 310000, repeat('Experience cover letter ', 3), '[{"title":"Pkg","quantity":1,"unit_price":310000}]'::jsonb, '[]'::jsonb, v_valid_until);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%INVALID_STATE_TRANSITION%' THEN v_bid_declined_blocked := true; END IF;
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_comp_unv_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_unv_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) > 0 INTO v_unv_sees_invite FROM public.company_open_events WHERE id = v_evt_invite_only;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT EXISTS (
    SELECT 1 FROM public.company_open_events
    WHERE id = v_evt_invite_only
      AND is_invite_only = true
      AND is_invited = true
      AND invitation_status = 'viewed'
      AND invitation_message = 'Tailored Sylhet retreat invitation'
  ) INTO v_comp_a_sees_invite;
  SELECT count(*) INTO v_att_a_cnt FROM public.event_attachments WHERE event_id = v_evt_invite_only;

  PERFORM public.submit_bid(v_evt_invite_only, 320000, repeat('Detailed Sylhet hospitality plan ', 3), '[{"title":"Retreat","quantity":1,"unit_price":320000}]'::jsonb, '[]'::jsonb, v_valid_until);
  SELECT status INTO v_inv_after_bid_status FROM public.event_invitations WHERE event_id = v_evt_invite_only AND company_id = v_comp_a_id;

  -- Cannot decline after bid exists
  BEGIN
    PERFORM public.decline_invitation(v_evt_invite_only, 'Too late');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%INVALID_STATE_TRANSITION%' THEN v_dec_after_bid_blocked := true; END IF;
  END;
  RESET ROLE;

  INSERT INTO pg_temp.s5_verify_results VALUES (
    5,
    CASE WHEN v_comp_a_sees_invite AND NOT v_comp_b_sees_declined AND NOT v_comp_d_sees_uninvited AND NOT v_unv_sees_invite
          AND v_att_a_cnt = 1 AND v_att_b_cnt = 0 AND v_att_d_cnt = 0
          AND v_bid_uninvited_blocked AND v_bid_declined_blocked
          AND v_inv_after_bid_status = 'responded' AND v_dec_after_bid_blocked
    THEN 'PASS' ELSE 'FAIL' END,
    'company_open_events & submit_bid enforce invite-only visibility, responded status, and attachment isolation (D5)',
    format('aSees=%s, bDecl=%s, dUninv=%s, unv=%s, att=(%s/%s/%s), bidBlk=(%s/%s), invAfter=%s, decPostBidBlk=%s',
      v_comp_a_sees_invite, v_comp_b_sees_declined, v_comp_d_sees_uninvited, v_unv_sees_invite,
      v_att_a_cnt, v_att_b_cnt, v_att_d_cnt, v_bid_uninvited_blocked, v_bid_declined_blocked,
      v_inv_after_bid_status, v_dec_after_bid_blocked)
  );

  -- Submit bids on v_evt_award_ok from comp_a (350000), comp_b (400000), comp_c (withdrawn 390000)
  PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_bid_a := public.submit_bid(v_evt_award_ok, 350000, repeat('Comp A proposal for atomic award event ', 3), '[{"title":"Stage","quantity":1,"unit_price":350000}]'::jsonb, '[]'::jsonb, v_valid_until);
  v_bid_no_phone := public.submit_bid(v_evt_no_phone, 180000, repeat('Comp A proposal for no phone host ', 3), '[{"title":"Pkg","quantity":1,"unit_price":180000}]'::jsonb, '[]'::jsonb, v_valid_until);
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_comp_b_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_b_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_bid_b := public.submit_bid(v_evt_award_ok, 400000, repeat('Comp B proposal for atomic award event ', 3), '[{"title":"Full","quantity":1,"unit_price":400000}]'::jsonb, '[]'::jsonb, v_valid_until);
  v_bid_grace := public.submit_bid(v_evt_grace_fb, 200000, repeat('Comp B proposal testing grace period snapshot ', 3), '[{"title":"Full","quantity":1,"unit_price":200000}]'::jsonb, '[]'::jsonb, v_valid_until);
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_comp_c_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_c_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_bid_c_withdrawn := public.submit_bid(v_evt_award_ok, 390000, repeat('Comp C proposal that will be withdrawn ', 3), '[{"title":"Full","quantity":1,"unit_price":390000}]'::jsonb, '[]'::jsonb, v_valid_until);
  PERFORM public.withdraw_bid(v_bid_c_withdrawn);
  RESET ROLE;

  -- Synthetic same-day event bid, expired-window, expired-valid_until, and unverified-company bids
  INSERT INTO public.bids (event_id, company_id, proposed_amount, cover_letter, package_details, proposed_timeline, valid_until, status)
  VALUES
    (v_evt_today_date,  v_comp_a_id, 150000, repeat('Comp A proposal for same day event ', 3), '[{"title":"Pkg","quantity":1,"unit_price":150000}]'::jsonb, '[]'::jsonb, v_valid_until, 'submitted'),
    (v_evt_expired_win, v_comp_a_id, 180000, repeat('Valid bid on closed window event ', 3), '[{"title":"Pkg","quantity":1,"unit_price":180000}]'::jsonb, '[]'::jsonb, v_valid_until, 'submitted'),
    (v_evt_award_ok,    v_comp_d_id, 380000, repeat('Expired valid_until bid on award event ', 3), '[{"title":"Pkg","quantity":1,"unit_price":380000}]'::jsonb, '[]'::jsonb, now() - interval '1 hour', 'submitted'),
    (v_evt_unv_award,   v_comp_a_id, 150000, repeat('Bid before company lost verification ', 3), '[{"title":"Pkg","quantity":1,"unit_price":150000}]'::jsonb, '[]'::jsonb, v_valid_until, 'submitted');

  SELECT id INTO v_bid_today   FROM public.bids WHERE event_id = v_evt_today_date AND company_id = v_comp_a_id;
  SELECT id INTO v_bid_exp_win FROM public.bids WHERE event_id = v_evt_expired_win;
  SELECT id INTO v_bid_expired FROM public.bids WHERE event_id = v_evt_award_ok AND company_id = v_comp_d_id;
  SELECT id INTO v_bid_unv     FROM public.bids WHERE event_id = v_evt_unv_award AND company_id = v_comp_a_id;

  -- --------------------------------------------------------------------------
  -- CHECK 6: D6 host_notes column denial + save_bid_host_notes / get_event_bid_notes
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM count(host_notes) FROM public.bids;
  EXCEPTION WHEN insufficient_privilege THEN
    v_host_notes_denied := true;
  END;
  BEGIN
    PERFORM public.save_bid_host_notes(v_bid_a, 'Company spoofing notes');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%NOT_FOUND%' OR SQLERRM LIKE '%FORBIDDEN%' THEN v_comp_save_notes_blk := true; END IF;
  END;
  BEGIN
    PERFORM * FROM public.get_event_bid_notes(v_evt_award_ok);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%NOT_FOUND%' OR SQLERRM LIKE '%FORBIDDEN%' THEN v_comp_get_notes_blk := true; END IF;
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_host_free_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_free_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM * FROM public.get_event_bid_notes(v_evt_award_ok);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%FORBIDDEN%' THEN v_other_host_notes_blk := true; END IF;
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_host_basic_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_basic_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.save_bid_host_notes(v_bid_a, 'Strong decor team; phone call 01711-998877 kept raw');
  SELECT count(*), max(host_notes) INTO v_notes_cnt, v_notes_val FROM public.get_event_bid_notes(v_evt_award_ok) WHERE bid_id = v_bid_a;

  -- Withdrawn bid notes must fail
  BEGIN
    PERFORM public.save_bid_host_notes(v_bid_c_withdrawn, 'Note on withdrawn bid');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%INVALID_STATE_TRANSITION%' THEN v_wd_notes_blk := true; END IF;
  END;
  RESET ROLE;

  INSERT INTO pg_temp.s5_verify_results VALUES (
    6,
    CASE WHEN v_host_notes_denied AND v_comp_save_notes_blk AND v_comp_get_notes_blk AND v_other_host_notes_blk
          AND v_notes_cnt = 1 AND v_notes_val LIKE '%01711-998877%' AND v_wd_notes_blk
    THEN 'PASS' ELSE 'FAIL' END,
    'host_notes blocked via REST & strictly isolated to parent event host via RPCs (D6)',
    format('colDenied=%s, compSaveBlk=%s, compGetBlk=%s, otherBlk=%s, readCnt=%s, wdBlk=%s',
      v_host_notes_denied, v_comp_save_notes_blk, v_comp_get_notes_blk, v_other_host_notes_blk, v_notes_cnt, v_wd_notes_blk)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 7: D7 shortlist_or_reject_bid transitions
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_host_free_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_free_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.shortlist_or_reject_bid(v_bid_a, 'shortlisted');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%FORBIDDEN%' THEN v_nonowner_sl_blocked := true; END IF;
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_host_basic_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_basic_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_sl_status := public.shortlist_or_reject_bid(v_bid_a, 'shortlisted');
  -- Cannot shortlist again / un-shortlist
  BEGIN
    PERFORM public.shortlist_or_reject_bid(v_bid_a, 'shortlisted');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%INVALID_STATE_TRANSITION%' THEN v_unsl_blocked := true; END IF;
  END;
  -- Shortlist bid_d? Reject expired bid first (submitted -> rejected) then verify cannot shortlist rejected
  v_sl_rej_status := public.shortlist_or_reject_bid(v_bid_expired, 'rejected');
  BEGIN
    PERFORM public.shortlist_or_reject_bid(v_bid_expired, 'shortlisted');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%INVALID_STATE_TRANSITION%' THEN v_reopen_rej_blocked := true; END IF;
  END;
  RESET ROLE;

  INSERT INTO pg_temp.s5_verify_results VALUES (
    7,
    CASE WHEN v_nonowner_sl_blocked AND v_sl_status = 'shortlisted' AND v_unsl_blocked
          AND v_sl_rej_status = 'rejected' AND v_reopen_rej_blocked
    THEN 'PASS' ELSE 'FAIL' END,
    'shortlist_or_reject_bid enforces owner + submitted->shortlisted->rejected rules (D7)',
    format('nonOwnBlk=%s, sl=%s, reshortBlk=%s, rej=%s, reopenBlk=%s',
      v_nonowner_sl_blocked, v_sl_status, v_unsl_blocked, v_sl_rej_status, v_reopen_rej_blocked)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 8: D8 award_event_to_bid error cases, atomicity & commission snapshot
  -- --------------------------------------------------------------------------
  -- 8a. PHONE_REQUIRED when host phone is NULL
  PERFORM set_config('request.jwt.claim.sub', v_host_free_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_free_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.award_event_to_bid(v_evt_no_phone, v_bid_no_phone);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%PHONE_REQUIRED%' THEN v_phone_req_blocked := true; END IF;
  END;
  RESET ROLE;

  -- 8b. Expired award window, same-day event_date, unverified company
  UPDATE public.companies SET verification_status = 'suspended' WHERE id = v_comp_a_id;
  PERFORM set_config('request.jwt.claim.sub', v_host_basic_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_basic_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.award_event_to_bid(v_evt_unv_award, v_bid_unv);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%VERIFICATION_REQUIRED%' THEN v_unv_comp_blocked := true; END IF;
  END;
  RESET ROLE;

  UPDATE public.companies SET verification_status = 'verified' WHERE id = v_comp_a_id;
  -- Re-mark rejected bid temporarily wouldn't apply; award expired-window & same-day event:
  PERFORM set_config('request.jwt.claim.sub', v_host_basic_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_basic_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.award_event_to_bid(v_evt_expired_win, v_bid_exp_win);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%INVALID_STATE_TRANSITION%' THEN v_win_exp_blocked := true; END IF;
  END;
  BEGIN
    PERFORM public.award_event_to_bid(v_evt_today_date, v_bid_today);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%INVALID_STATE_TRANSITION%' THEN v_today_date_blocked := true; END IF;
  END;

  -- Test award on expired bid_expired (already rejected above, also verify valid_until check via direct reset of bid_expired back to submitted? As superuser first!)
  RESET ROLE;
  UPDATE public.bids SET status = 'submitted' WHERE id = v_bid_expired;

  PERFORM set_config('request.jwt.claim.sub', v_host_basic_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_basic_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.award_event_to_bid(v_evt_award_ok, v_bid_expired);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%INVALID_STATE_TRANSITION%' THEN v_bid_exp_blocked := true; END IF;
  END;
  RESET ROLE;

  -- Expire v_bid_expired so withdrawn/expired preservation test is exact
  UPDATE public.bids SET status = 'expired' WHERE id = v_bid_expired;

  -- Valid atomic award on v_evt_award_ok -> v_bid_a (350000 BDT, comp_a company_basic 3.00%)
  PERFORM set_config('request.jwt.claim.sub', v_host_basic_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_basic_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_award_json := public.award_event_to_bid(v_evt_award_ok, v_bid_a);

  -- Double award must fail
  BEGIN
    PERFORM public.award_event_to_bid(v_evt_award_ok, v_bid_a);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%INVALID_STATE_TRANSITION%' THEN v_reaward_blocked := true; END IF;
  END;

  -- Award grace-period past_due company_premium (1.50%)
  PERFORM public.award_event_to_bid(v_evt_grace_fb, v_bid_grace);
  RESET ROLE;

  SELECT status, winning_bid_id, awarded_company_id, agreed_total_amount
  INTO v_evt_awarded_status, v_evt_win_bid, v_evt_awarded_comp, v_evt_agreed
  FROM public.events WHERE id = v_evt_award_ok;

  SELECT status INTO v_bid_a_final FROM public.bids WHERE id = v_bid_a;
  SELECT status INTO v_bid_b_final FROM public.bids WHERE id = v_bid_b;
  SELECT status INTO v_bid_c_final FROM public.bids WHERE id = v_bid_c_withdrawn;

  SELECT count(*), coalesce(sum(gross_amount), 0), max(commission_rate_pct)
  INTO v_mil_cnt, v_mil_sum, v_mil_rate
  FROM public.escrow_milestones WHERE event_id = v_evt_award_ok;

  SELECT max(commission_rate_pct) INTO v_mil_grace_rate
  FROM public.escrow_milestones WHERE event_id = v_evt_grace_fb;

  INSERT INTO pg_temp.s5_verify_results VALUES (
    8,
    CASE WHEN v_phone_req_blocked AND v_win_exp_blocked AND v_today_date_blocked AND v_bid_exp_blocked AND v_unv_comp_blocked
          AND v_reaward_blocked
          AND v_evt_awarded_status = 'awarded' AND v_evt_win_bid = v_bid_a AND v_evt_awarded_comp = v_comp_a_id AND v_evt_agreed = 350000
          AND v_bid_a_final = 'accepted' AND v_bid_b_final = 'rejected' AND v_bid_c_final = 'withdrawn'
          AND v_mil_cnt = 3 AND v_mil_sum = 350000 AND v_mil_rate = 3.00 AND v_mil_grace_rate = 1.50
          AND (v_award_json->>'event_status') = 'awarded'
          AND jsonb_array_length(v_award_json->'milestones') = 3
    THEN 'PASS' ELSE 'FAIL' END,
    'award_event_to_bid enforces gates, atomic accept/reject, snapshots rate (incl. past_due grace), & generates 3 milestones (D8)',
    format('phoneBlk=%s, winExp=%s, today=%s, bidExp=%s, unv=%s, reawardBlk=%s, evt=%s, bids=(%s/%s/%s), mil=(%s/%s), rates=(%s/%s)',
      v_phone_req_blocked, v_win_exp_blocked, v_today_date_blocked, v_bid_exp_blocked, v_unv_comp_blocked,
      v_reaward_blocked, v_evt_awarded_status, v_bid_a_final, v_bid_b_final, v_bid_c_final,
      v_mil_cnt, v_mil_sum, v_mil_rate, v_mil_grace_rate)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 9: D1 client write attempts & SELECT RLS isolation on invitations & milestones
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_comp_a_inv_cnt FROM public.event_invitations WHERE event_id = v_evt_invite_only;
  SELECT count(*) INTO v_comp_a_mil_cnt FROM public.escrow_milestones WHERE event_id = v_evt_award_ok;

  BEGIN
    INSERT INTO public.event_invitations (event_id, company_id, invited_by) VALUES (v_evt_free_pub, v_comp_d_id, v_host_free_uid);
  EXCEPTION WHEN insufficient_privilege THEN
    v_inv_ins_blocked := true;
  END;
  BEGIN
    UPDATE public.event_invitations SET status = 'declined' WHERE event_id = v_evt_invite_only;
  EXCEPTION WHEN insufficient_privilege THEN
    v_inv_upd_blocked := true;
  END;
  BEGIN
    DELETE FROM public.event_invitations WHERE event_id = v_evt_invite_only;
  EXCEPTION WHEN insufficient_privilege THEN
    v_inv_del_blocked := true;
  END;

  BEGIN
    INSERT INTO public.escrow_milestones (track, event_id, bid_id, payer_id, payee_id, milestone_type, sequence_order, title, percentage, gross_amount, commission_rate_pct, commission_amount, net_payout_amount, due_date)
    VALUES ('host_to_company', v_evt_award_ok, v_bid_b, v_host_basic_uid, v_comp_a_uid, 'advance', 9, 'Hack', 100, 1000, 0, 0, 1000, v_dhaka_today);
  EXCEPTION WHEN insufficient_privilege THEN
    v_mil_ins_blocked := true;
  END;
  BEGIN
    UPDATE public.escrow_milestones SET status = 'released', net_payout_amount = 999999 WHERE event_id = v_evt_award_ok;
  EXCEPTION WHEN insufficient_privilege THEN
    v_mil_upd_blocked := true;
  END;
  BEGIN
    DELETE FROM public.escrow_milestones WHERE event_id = v_evt_award_ok;
  EXCEPTION WHEN insufficient_privilege THEN
    v_mil_del_blocked := true;
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_comp_b_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_b_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_comp_b_mil_cnt FROM public.escrow_milestones WHERE event_id = v_evt_award_ok;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_comp_d_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_d_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_comp_d_inv_cnt FROM public.event_invitations WHERE event_id = v_evt_invite_only;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_admin_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_admin_mil_cnt FROM public.escrow_milestones WHERE event_id IN (v_evt_award_ok, v_evt_grace_fb);
  RESET ROLE;

  INSERT INTO pg_temp.s5_verify_results VALUES (
    9,
    CASE WHEN v_inv_ins_blocked AND v_inv_upd_blocked AND v_inv_del_blocked
          AND v_mil_ins_blocked AND v_mil_upd_blocked AND v_mil_del_blocked
          AND v_comp_a_inv_cnt = 1 AND v_comp_d_inv_cnt = 0
          AND v_comp_a_mil_cnt = 3 AND v_comp_b_mil_cnt = 0 AND v_admin_mil_cnt = 6
    THEN 'PASS' ELSE 'FAIL' END,
    'D1 client INSERT/UPDATE/DELETE blocked & SELECT RLS isolates invitations and milestones',
    format('invBlk=(%s/%s/%s), milBlk=(%s/%s/%s), selInv=(a=%s,d=%s), selMil=(a=%s,b=%s,adm=%s)',
      v_inv_ins_blocked, v_inv_upd_blocked, v_inv_del_blocked,
      v_mil_ins_blocked, v_mil_upd_blocked, v_mil_del_blocked,
      v_comp_a_inv_cnt, v_comp_d_inv_cnt, v_comp_a_mil_cnt, v_comp_b_mil_cnt, v_admin_mil_cnt)
  );

  -- Clean up synthetic test data (delete RESTRICT-FK escrow_milestones before auth.users!)
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  DELETE FROM public.escrow_milestones
  WHERE payer_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s5-verify.plankori.local')
     OR payee_id IN (SELECT id FROM auth.users WHERE email LIKE '%@s5-verify.plankori.local');
  DELETE FROM auth.users WHERE email LIKE '%@s5-verify.plankori.local';

  FOR rec IN SELECT * FROM pg_temp.s5_verify_results ORDER BY check_no LOOP
    RAISE NOTICE '[%] Check % — % (%)', rec.status, rec.check_no, rec.check_name, rec.details;
  END LOOP;
END;
$$;

SELECT check_no, status, check_name, details
FROM pg_temp.s5_verify_results
ORDER BY check_no;
