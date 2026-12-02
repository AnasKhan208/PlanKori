-- ============================================================================
-- PlanKori — Slice S3 SQL Integration Verification Script (Hosted Supabase)
-- File: docs/sql/tests/s3-verify.sql
-- Usage: Paste into the Supabase SQL Editor after applying
--        supabase/migrations/0003_s03_events.sql and click Run.
-- Expected Output: Every check row prints status = 'PASS' (0 'FAIL' rows).
-- Cleanup: All synthetic @s3-verify.plankori.local accounts and rows are removed.
-- ============================================================================

CREATE TEMP TABLE IF NOT EXISTS pg_temp.s3_verify_results (
  check_no int PRIMARY KEY,
  status text NOT NULL,
  check_name text NOT NULL,
  details text NOT NULL
);
GRANT ALL ON TABLE pg_temp.s3_verify_results TO authenticated, anon;
TRUNCATE TABLE pg_temp.s3_verify_results;

DO $$
DECLARE
  v_host_a_uid uuid := '00000000-0000-4000-8000-000000000301';
  v_host_b_uid uuid := '00000000-0000-4000-8000-000000000302';
  v_comp_uid uuid := '00000000-0000-4000-8000-000000000303';
  v_admin_uid uuid := '00000000-0000-4000-8000-000000000304';

  v_cat_id uuid;
  v_comp_id uuid;
  v_rls_count int;
  v_cat_count int;
  v_bucket_count int;

  v_event_a1_id uuid;
  v_event_a2_id uuid;
  v_event_a3_id uuid;
  v_event_awarded_id uuid;
  v_extra_draft_id uuid;
  v_dhaka_today date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_event_date date := ((now() AT TIME ZONE 'Asia/Dhaka')::date + 60);
  v_deadline timestamptz := now() + interval '30 days';

  -- Check variables
  v_host_b_sees_a int;
  v_host_b_updated_a int := 0;
  v_host_b_update_denied boolean := false;
  v_comp_sees_events int;
  v_direct_status_blocked boolean := false;
  v_direct_invite_blocked boolean := false;
  v_direct_award_blocked boolean := false;
  v_direct_deleted_blocked boolean := false;
  v_direct_delete_blocked boolean := false;
  v_direct_insert_pub_blocked boolean := false;

  v_pub_1 public.event_status;
  v_pub_2 public.event_status;
  v_pub_3_quota_blocked boolean := false;
  v_usage_count int;
  v_pub_title_ok boolean := false;
  v_pub_budget_blocked boolean := false;
  v_pub_date_blocked boolean := false;
  v_free_invite_blocked boolean := false;

  v_draft_21_blocked boolean := false;
  v_att_bad_path_blocked boolean := false;
  v_att_6_blocked boolean := false;
  v_att_count int;

  v_quota_anon_exec boolean;
  v_quota_auth_exec boolean;
  v_quota_call_blocked boolean := false;

  v_cancel_draft_status public.event_status;
  v_cancel_pub_status public.event_status;
  v_cancel_awarded_blocked boolean := false;
  v_cancel_short_reason_blocked boolean := false;

  v_priv_ok boolean := false;
  v_events_auth_delete boolean;
  v_events_auth_insert_status boolean;
  v_events_auth_update_status boolean;
  v_usage_auth_insert boolean;
  v_cat_anon_insert boolean;

  rec record;
BEGIN
  -- Pre-clean any leftover synthetic users
  DELETE FROM auth.users WHERE email LIKE '%@s3-verify.plankori.local';

  -- Create test users (host A on host_free, host B on host_basic, company, admin)
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  VALUES
    (v_host_a_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'host-a@s3-verify.plankori.local', 'hash', now(), '{"role":"host","full_name":"Host A Free"}'::jsonb, now(), now()),
    (v_host_b_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'host-b@s3-verify.plankori.local', 'hash', now(), '{"role":"host","full_name":"Host B Basic"}'::jsonb, now(), now()),
    (v_comp_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'comp@s3-verify.plankori.local', 'hash', now(), '{"role":"company","full_name":"Test Agency","business_name":"Test Agency BD"}'::jsonb, now(), now()),
    (v_admin_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin@s3-verify.plankori.local', 'hash', now(), '{"role":"host","full_name":"S3 Admin"}'::jsonb, now(), now());

  UPDATE public.profiles SET role = 'admin' WHERE id = v_admin_uid;
  SELECT id INTO v_comp_id FROM public.companies WHERE owner_id = v_comp_uid;
  SELECT id INTO v_cat_id FROM public.event_categories WHERE is_active = true ORDER BY display_order LIMIT 1;

  -- Upgrade Host B to host_basic so we can contrast with Host A (host_free)
  UPDATE public.subscriptions
  SET plan_id = (SELECT id FROM public.subscription_plans WHERE code = 'host_basic')
  WHERE subscriber_id = v_host_b_uid;

  -- --------------------------------------------------------------------------
  -- CHECK 1: RLS enabled on all 4 S3 tables, 7 categories & bucket exist
  -- --------------------------------------------------------------------------
  SELECT count(*) INTO v_rls_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname IN ('event_categories', 'events', 'event_attachments', 'subscription_usage')
    AND c.relrowsecurity = true;

  SELECT count(*) INTO v_cat_count FROM public.event_categories WHERE is_active = true;
  SELECT count(*) INTO v_bucket_count FROM storage.buckets WHERE id = 'event-attachments' AND public = false;

  INSERT INTO pg_temp.s3_verify_results VALUES (
    1,
    CASE WHEN v_rls_count = 4 AND v_cat_count >= 7 AND v_bucket_count = 1 THEN 'PASS' ELSE 'FAIL' END,
    'RLS enabled on all 4 S3 tables, >= 7 event categories & private bucket exist',
    format('rls=%s/4, categories=%s, bucket=%s/1', v_rls_count, v_cat_count, v_bucket_count)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 2: Native Postgres privilege grants from Decision D1 are in place
  -- --------------------------------------------------------------------------
  v_events_auth_delete := has_table_privilege('authenticated', 'public.events', 'DELETE');
  v_events_auth_insert_status := has_column_privilege('authenticated', 'public.events', 'status', 'INSERT');
  v_events_auth_update_status := has_column_privilege('authenticated', 'public.events', 'status', 'UPDATE');
  v_usage_auth_insert := has_table_privilege('authenticated', 'public.subscription_usage', 'INSERT');
  v_cat_anon_insert := has_table_privilege('anon', 'public.event_categories', 'INSERT');

  v_priv_ok := (
    has_table_privilege('authenticated', 'public.events', 'SELECT')
    AND has_column_privilege('authenticated', 'public.events', 'title', 'INSERT')
    AND has_column_privilege('authenticated', 'public.events', 'title', 'UPDATE')
    AND NOT v_events_auth_delete
    AND NOT v_events_auth_insert_status
    AND NOT v_events_auth_update_status
    AND NOT has_column_privilege('authenticated', 'public.events', 'is_invite_only', 'UPDATE')
    AND NOT has_column_privilege('authenticated', 'public.events', 'awarded_company_id', 'UPDATE')
    AND NOT has_column_privilege('authenticated', 'public.events', 'deleted_at', 'UPDATE')
    AND has_table_privilege('authenticated', 'public.event_attachments', 'DELETE')
    AND NOT has_table_privilege('authenticated', 'public.event_attachments', 'UPDATE')
    AND has_table_privilege('anon', 'public.event_categories', 'SELECT')
    AND NOT v_cat_anon_insert
    AND has_table_privilege('authenticated', 'public.subscription_usage', 'SELECT')
    AND NOT v_usage_auth_insert
  );

  INSERT INTO pg_temp.s3_verify_results VALUES (
    2,
    CASE WHEN v_priv_ok THEN 'PASS' ELSE 'FAIL' END,
    'Native Postgres column & table privileges match Decision D1',
    format('priv_ok=%s, events_del=%s, insert_status=%s, update_status=%s',
      v_priv_ok, v_events_auth_delete, v_events_auth_insert_status, v_events_auth_update_status)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 3: Host A creates drafts; Host B & Company cannot see/update; direct status/insert blocked
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_host_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  INSERT INTO public.events (
    host_id, category_id, title, description, event_date, division, district,
    guest_count, budget_min, budget_max, bidding_deadline
  ) VALUES (
    v_host_a_uid, v_cat_id, 'Dhanmondi Biye Reception 2027',
    'Full wedding reception planning with stage decor, lighting and catering for 450 guests.',
    v_event_date, 'Dhaka', 'Dhaka', 450, 800000, 1200000, v_deadline
  ) RETURNING id INTO v_event_a1_id;

  INSERT INTO public.events (
    host_id, category_id, title, description, event_date, division, district,
    guest_count, budget_min, budget_max, bidding_deadline
  ) VALUES (
    v_host_a_uid, v_cat_id, 'Banani Gaye Holud Celebration',
    'Traditional marigold Gaye Holud stage, dhol and catering arrangement in Banani.',
    v_event_date + 2, 'Dhaka', 'Dhaka', 250, 250000, 350000, v_deadline
  ) RETURNING id INTO v_event_a2_id;

  INSERT INTO public.events (
    host_id, category_id, title, description, event_date, division, district,
    guest_count, budget_min, budget_max, bidding_deadline
  ) VALUES (
    v_host_a_uid, v_cat_id, 'Third Draft Event Beyond Free Cap',
    'Third event created by host_free to test monthly publish quota enforcement.',
    v_event_date + 4, 'Dhaka', 'Dhaka', 180, 200000, 300000, v_deadline
  ) RETURNING id INTO v_event_a3_id;

  -- Direct UPDATE of protected columns must fail
  BEGIN
    UPDATE public.events SET status = 'published' WHERE id = v_event_a1_id;
  EXCEPTION WHEN OTHERS THEN
    v_direct_status_blocked := true;
  END;

  BEGIN
    UPDATE public.events SET is_invite_only = true WHERE id = v_event_a1_id;
  EXCEPTION WHEN OTHERS THEN
    v_direct_invite_blocked := true;
  END;

  BEGIN
    UPDATE public.events SET awarded_company_id = v_comp_id WHERE id = v_event_a1_id;
  EXCEPTION WHEN OTHERS THEN
    v_direct_award_blocked := true;
  END;

  BEGIN
    UPDATE public.events SET deleted_at = now() WHERE id = v_event_a1_id;
  EXCEPTION WHEN OTHERS THEN
    v_direct_deleted_blocked := true;
  END;

  BEGIN
    DELETE FROM public.events WHERE id = v_event_a1_id;
  EXCEPTION WHEN OTHERS THEN
    v_direct_delete_blocked := true;
  END;

  BEGIN
    INSERT INTO public.events (
      host_id, category_id, title, description, event_date, division, district,
      guest_count, budget_min, budget_max, bidding_deadline, status
    ) VALUES (
      v_host_a_uid, v_cat_id, 'Bypass Insert Published',
      'Attempting to insert an event directly with published status to skip quota.',
      v_event_date, 'Dhaka', 'Dhaka', 100, 100000, 200000, v_deadline, 'published'
    );
  EXCEPTION WHEN OTHERS THEN
    v_direct_insert_pub_blocked := true;
  END;

  RESET ROLE;

  -- Host B cannot see or update Host A's events
  PERFORM set_config('request.jwt.claim.sub', v_host_b_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_b_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_host_b_sees_a FROM public.events WHERE id = v_event_a1_id;
  BEGIN
    UPDATE public.events SET title = 'Hijacked Title' WHERE id = v_event_a1_id;
    GET DIAGNOSTICS v_host_b_updated_a = ROW_COUNT;
    IF v_host_b_updated_a = 0 THEN
      v_host_b_update_denied := true;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_host_b_update_denied := true;
  END;

  RESET ROLE;

  -- Company sees 0 rows in S3 (D4)
  PERFORM set_config('request.jwt.claim.sub', v_comp_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_comp_sees_events FROM public.events;
  RESET ROLE;

  INSERT INTO pg_temp.s3_verify_results VALUES (
    3,
    CASE WHEN v_direct_status_blocked
          AND v_direct_invite_blocked
          AND v_direct_award_blocked
          AND v_direct_deleted_blocked
          AND v_direct_delete_blocked
          AND v_direct_insert_pub_blocked
          AND v_host_b_sees_a = 0
          AND v_host_b_update_denied
          AND v_comp_sees_events = 0
    THEN 'PASS' ELSE 'FAIL' END,
    'D1/D4 block direct status/invite/award/deleted_at/delete/insert-published & cross-user access',
    format('blocks(st=%s,inv=%s,awd=%s,del_at=%s,del=%s,ins_pub=%s), hostB_sees=%s, comp_sees=%s',
      v_direct_status_blocked, v_direct_invite_blocked, v_direct_award_blocked,
      v_direct_deleted_blocked, v_direct_delete_blocked, v_direct_insert_pub_blocked,
      v_host_b_sees_a, v_comp_sees_events)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 4: publish_event succeeds twice on host_free, 3rd fails with QUOTA_EXCEEDED;
  --          invite-only on host_free is rejected; published edit allows title & locks budget/dates
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_host_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  v_pub_1 := public.publish_event(v_event_a1_id);
  v_pub_2 := public.publish_event(v_event_a2_id);

  BEGIN
    PERFORM public.publish_event(v_event_a3_id);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%QUOTA_EXCEEDED%' THEN
      v_pub_3_quota_blocked := true;
    END IF;
  END;

  BEGIN
    PERFORM public.set_event_invite_only(v_event_a1_id, true);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%FORBIDDEN%' THEN
      v_free_invite_blocked := true;
    END IF;
  END;

  -- Published event: title change allowed, budget and date changes rejected (D5)
  UPDATE public.events SET title = 'Dhanmondi Biye Reception Updated' WHERE id = v_event_a1_id;
  v_pub_title_ok := (SELECT title = 'Dhanmondi Biye Reception Updated' FROM public.events WHERE id = v_event_a1_id);

  BEGIN
    UPDATE public.events SET budget_max = 1500000 WHERE id = v_event_a1_id;
  EXCEPTION WHEN OTHERS THEN
    v_pub_budget_blocked := true;
  END;

  BEGIN
    UPDATE public.events SET event_date = v_event_date + 5 WHERE id = v_event_a1_id;
  EXCEPTION WHEN OTHERS THEN
    v_pub_date_blocked := true;
  END;

  SELECT events_posted_count INTO v_usage_count
  FROM public.subscription_usage
  WHERE subscriber_id = v_host_a_uid
    AND period_month = date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka')::date;

  RESET ROLE;

  INSERT INTO pg_temp.s3_verify_results VALUES (
    4,
    CASE WHEN v_pub_1 = 'published'
          AND v_pub_2 = 'published'
          AND v_pub_3_quota_blocked
          AND v_usage_count = 2
          AND v_free_invite_blocked
          AND v_pub_title_ok
          AND v_pub_budget_blocked
          AND v_pub_date_blocked
    THEN 'PASS' ELSE 'FAIL' END,
    'publish_event enforces host_free 2/mo quota, invite-only gate & published edit lock (D3/D5)',
    format('pub1=%s, pub2=%s, pub3_blocked=%s, usage=%s, inv_blocked=%s, title_ok=%s, budget_blk=%s, date_blk=%s',
      v_pub_1, v_pub_2, v_pub_3_quota_blocked, v_usage_count, v_free_invite_blocked,
      v_pub_title_ok, v_pub_budget_blocked, v_pub_date_blocked)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 5: 21st draft is rejected; 6th attachment & invalid path are rejected (D5)
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_host_b_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_b_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- Create 20 drafts for Host B
  FOR i IN 1..20 LOOP
    INSERT INTO public.events (
      host_id, category_id, title, description, event_date, division, district,
      guest_count, budget_min, budget_max, bidding_deadline
    ) VALUES (
      v_host_b_uid, v_cat_id, 'Draft Event #' || i::text,
      'Valid description with more than twenty characters for draft cap verification.',
      v_event_date + i, 'Dhaka', 'Dhaka', 100, 100000, 200000, v_deadline
    ) RETURNING id INTO v_extra_draft_id;
  END LOOP;

  -- 21st draft must fail
  BEGIN
    INSERT INTO public.events (
      host_id, category_id, title, description, event_date, division, district,
      guest_count, budget_min, budget_max, bidding_deadline
    ) VALUES (
      v_host_b_uid, v_cat_id, 'Draft Event #21',
      'Twenty-first draft should be rejected by trigger.',
      v_event_date + 25, 'Dhaka', 'Dhaka', 100, 100000, 200000, v_deadline
    );
  EXCEPTION WHEN OTHERS THEN
    v_draft_21_blocked := true;
  END;

  -- Attachment bad path must fail
  BEGIN
    INSERT INTO public.event_attachments (
      event_id, uploaded_by, file_path, file_name, mime_type, file_size_bytes
    ) VALUES (
      v_extra_draft_id, v_host_b_uid, v_host_a_uid::text || '/' || v_extra_draft_id::text || '/bad.webp',
      'bad.webp', 'image/webp', 12345
    );
  EXCEPTION WHEN OTHERS THEN
    v_att_bad_path_blocked := true;
  END;

  -- 5 valid attachments succeed
  FOR i IN 1..5 LOOP
    INSERT INTO public.event_attachments (
      event_id, uploaded_by, file_path, file_name, mime_type, file_size_bytes
    ) VALUES (
      v_extra_draft_id, v_host_b_uid,
      v_host_b_uid::text || '/' || v_extra_draft_id::text || '/file-' || i::text || '.webp',
      'file-' || i::text || '.webp', 'image/webp', 50000
    );
  END LOOP;

  -- 6th attachment must fail
  BEGIN
    INSERT INTO public.event_attachments (
      event_id, uploaded_by, file_path, file_name, mime_type, file_size_bytes
    ) VALUES (
      v_extra_draft_id, v_host_b_uid,
      v_host_b_uid::text || '/' || v_extra_draft_id::text || '/file-6.webp',
      'file-6.webp', 'image/webp', 50000
    );
  EXCEPTION WHEN OTHERS THEN
    v_att_6_blocked := true;
  END;

  SELECT count(*) INTO v_att_count FROM public.event_attachments WHERE event_id = v_extra_draft_id;
  RESET ROLE;

  INSERT INTO pg_temp.s3_verify_results VALUES (
    5,
    CASE WHEN v_draft_21_blocked
          AND v_att_bad_path_blocked
          AND v_att_6_blocked
          AND v_att_count = 5
    THEN 'PASS' ELSE 'FAIL' END,
    '21st draft, invalid attachment path & 6th attachment are rejected (D5)',
    format('draft21_blk=%s, bad_path_blk=%s, att6_blk=%s, att_count=%s',
      v_draft_21_blocked, v_att_bad_path_blocked, v_att_6_blocked, v_att_count)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 6: consume_monthly_quota is revoked from anon & authenticated (D2)
  -- --------------------------------------------------------------------------
  v_quota_anon_exec := has_function_privilege('anon', 'public.consume_monthly_quota(uuid, text)', 'EXECUTE');
  v_quota_auth_exec := has_function_privilege('authenticated', 'public.consume_monthly_quota(uuid, text)', 'EXECUTE');

  PERFORM set_config('request.jwt.claim.sub', v_host_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM public.consume_monthly_quota(v_host_b_uid, 'event');
  EXCEPTION WHEN OTHERS THEN
    v_quota_call_blocked := true;
  END;

  RESET ROLE;

  INSERT INTO pg_temp.s3_verify_results VALUES (
    6,
    CASE WHEN (NOT v_quota_anon_exec) AND (NOT v_quota_auth_exec) AND v_quota_call_blocked
    THEN 'PASS' ELSE 'FAIL' END,
    'consume_monthly_quota EXECUTE revoked from anon & authenticated (D2)',
    format('anon_exec=%s, auth_exec=%s, direct_call_blocked=%s',
      v_quota_anon_exec, v_quota_auth_exec, v_quota_call_blocked)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 7: cancel_event works from draft/published, requires 10+ chars & rejects awarded (D3)
  -- --------------------------------------------------------------------------
  -- Insert an awarded event via service/migration role to verify awarded cancel block
  INSERT INTO public.events (
    host_id, category_id, title, description, event_date, division, district,
    guest_count, budget_min, budget_max, bidding_deadline, status
  ) VALUES (
    v_host_a_uid, v_cat_id, 'Awarded Event Test',
    'Awarded event to verify cancel_event rejects post-award cancellation in S3.',
    v_event_date + 10, 'Dhaka', 'Dhaka', 200, 300000, 400000, v_deadline, 'awarded'
  ) RETURNING id INTO v_event_awarded_id;

  PERFORM set_config('request.jwt.claim.sub', v_host_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM public.cancel_event(v_event_a3_id, 'short');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%VALIDATION_ERROR%' THEN
      v_cancel_short_reason_blocked := true;
    END IF;
  END;

  v_cancel_draft_status := public.cancel_event(v_event_a3_id, 'Family schedule postponed to next year');
  v_cancel_pub_status := public.cancel_event(v_event_a2_id, 'Venue booking unavailable on chosen date');

  BEGIN
    PERFORM public.cancel_event(v_event_awarded_id, 'Attempting cancel after award');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%INVALID_STATE_TRANSITION%' THEN
      v_cancel_awarded_blocked := true;
    END IF;
  END;

  RESET ROLE;

  INSERT INTO pg_temp.s3_verify_results VALUES (
    7,
    CASE WHEN v_cancel_short_reason_blocked
          AND v_cancel_draft_status = 'cancelled'
          AND v_cancel_pub_status = 'cancelled'
          AND v_cancel_awarded_blocked
    THEN 'PASS' ELSE 'FAIL' END,
    'cancel_event works from draft/published, enforces reason >= 10 chars & rejects awarded (D3)',
    format('short_blk=%s, draft=%s, pub=%s, awarded_blk=%s',
      v_cancel_short_reason_blocked, v_cancel_draft_status, v_cancel_pub_status, v_cancel_awarded_blocked)
  );

  -- Clean up synthetic test data
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  DELETE FROM auth.users WHERE email LIKE '%@s3-verify.plankori.local';

  FOR rec IN SELECT * FROM pg_temp.s3_verify_results ORDER BY check_no LOOP
    RAISE NOTICE '[%] Check % — % (%)', rec.status, rec.check_no, rec.check_name, rec.details;
  END LOOP;
END;
$$;

SELECT check_no, status, check_name, details
FROM pg_temp.s3_verify_results
ORDER BY check_no;
