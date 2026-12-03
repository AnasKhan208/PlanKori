-- ============================================================================
-- PlanKori — Slice S6 SQL Integration Verification Script (Hosted Supabase)
-- File: docs/sql/tests/s6-verify.sql
-- Usage: Paste into the Supabase SQL Editor after applying
--        supabase/migrations/0006_s06_vendor_services_availability.sql and click Run.
-- Expected Output: Every check row prints status = 'PASS' (0 'FAIL' rows).
-- Cleanup: All synthetic @s6-verify.plankori.local accounts and rows are removed.
-- ============================================================================

CREATE TEMP TABLE IF NOT EXISTS pg_temp.s6_verify_results (
  check_no int PRIMARY KEY,
  status text NOT NULL,
  check_name text NOT NULL,
  details text NOT NULL
);
GRANT ALL ON TABLE pg_temp.s6_verify_results TO authenticated, anon;
TRUNCATE TABLE pg_temp.s6_verify_results;

DO $$
DECLARE
  v_vend_a_uid uuid := '00000000-0000-4000-8000-000000000601'; -- verified vendor (starts vendor_free)
  v_vend_b_uid uuid := '00000000-0000-4000-8000-000000000602'; -- verified featured vendor (vendor_premium)
  v_vend_unv_uid uuid := '00000000-0000-4000-8000-000000000603'; -- unverified vendor
  v_vend_susp_uid uuid := '00000000-0000-4000-8000-000000000604'; -- suspended vendor
  v_host_uid uuid := '00000000-0000-4000-8000-000000000605';
  v_comp_uid uuid := '00000000-0000-4000-8000-000000000606';
  v_admin_uid uuid := '00000000-0000-4000-8000-000000000607';

  v_vend_a_id uuid;
  v_vend_b_id uuid;
  v_vend_unv_id uuid;
  v_vend_susp_id uuid;

  v_cat_catering uuid;
  v_cat_decor uuid;
  v_cat_photo uuid;

  v_plan_free uuid;
  v_plan_basic uuid;
  v_plan_premium uuid;

  v_dhaka_today date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_d1 date := (now() AT TIME ZONE 'Asia/Dhaka')::date + 10;
  v_d2 date := (now() AT TIME ZONE 'Asia/Dhaka')::date + 11;
  v_d_booked date := (now() AT TIME ZONE 'Asia/Dhaka')::date + 12;
  v_d_tent date := (now() AT TIME ZONE 'Asia/Dhaka')::date + 13;
  v_d_out_366 date := (now() AT TIME ZONE 'Asia/Dhaka')::date + 366;

  v_svc_ids uuid[] := '{}';
  v_svc_id uuid;
  v_svc_b_id uuid;
  v_svc_unv_id uuid;
  v_is_active_def boolean;

  -- Check 1: RLS & Grants
  v_rls_ok boolean := false;
  v_priv_ok boolean := false;

  -- Check 2: Direct column/table write blocks
  v_direct_active_upd_blk boolean := false;
  v_direct_deleted_upd_blk boolean := false;
  v_direct_vendor_upd_blk boolean := false;
  v_direct_svc_del_blk boolean := false;
  v_avail_ins_anon_blk boolean := false;
  v_avail_ins_vend_blk boolean := false;
  v_avail_upd_vend_blk boolean := false;
  v_avail_del_vend_blk boolean := false;

  -- Check 3: Service activation cap & ownership & suspension
  v_free_3rd_blk boolean := false;
  v_deact_ok boolean := false;
  v_basic_10_ok boolean := true;
  v_basic_11_blk boolean := false;
  v_prem_11_ok boolean := false;
  v_other_act_blk boolean := false;
  v_other_arch_blk boolean := false;
  v_susp_ins_blk boolean := false;

  -- Check 4: Trigger & CHECK rules + 31st service + portfolio_images + archive
  v_31_svc_blk boolean := false;
  v_title_short_blk boolean := false;
  v_desc_short_blk boolean := false;
  v_price_over_blk boolean := false;
  v_inc_21_blk boolean := false;
  v_inc_len_blk boolean := false;
  v_img_other_blk boolean := false;
  v_img_ext_blk boolean := false;
  v_img_cap4_blk boolean := false;
  v_img_cap6_blk boolean := false;
  v_img_cap10_blk boolean := false;
  v_arch_ok boolean := false;

  -- Check 5: set_vendor_availability
  v_av_booked_tgt_blk boolean := false;
  v_av_past_blk boolean := false;
  v_av_366_ahead_blk boolean := false;
  v_av_367_items_blk boolean := false;
  v_av_booked_batch_blk boolean := false;
  v_av_rollback_ok boolean := false;
  v_av_tent_cnt int := 0;
  v_av_avail_del_cnt int := 0;
  v_av_host_blk boolean := false;
  v_av_comp_blk boolean := false;
  v_av_anon_blk boolean := false;
  v_av_susp_blk boolean := false;

  -- Check 6: Availability & service SELECT isolation + safe view
  v_anon_base_av_blk boolean := false;
  v_other_vend_av_cnt int := -1;
  v_host_av_cnt int := -1;
  v_comp_av_cnt int := -1;
  v_owner_av_cnt int := 0;
  v_admin_av_cnt int := 0;
  v_view_cols_ok boolean := false;
  v_view_anon_cnt int := 0;
  v_view_unv_cnt int := 0;
  v_view_out366_cnt int := 0;
  v_pub_svc_anon_active int := 0;
  v_pub_svc_unv_or_inact int := 0;

  -- Check 7: search_public_vendors
  v_srch_anon_ok boolean := false;
  v_srch_cols_safe boolean := false;
  v_srch_past_blk boolean := false;
  v_srch_unv_excl boolean := false;
  v_srch_cat_svc_match boolean := false;
  v_srch_div_dist_match boolean := false;
  v_srch_price_unit_match boolean := false;
  v_srch_rating_match boolean := false;
  v_srch_kw_match boolean := false;
  v_srch_date_excl_booked boolean := false;
  v_srch_date_tent_flag boolean := false;
  v_srch_featured_first boolean := false;
  v_srch_total_cnt bigint := 0;
  v_srch_limit_clamped boolean := false;

  v_tmp_id uuid;
  v_cnt int;
  v_big_dates date[];
  i int;
  rec record;
BEGIN
  -- Clean leftover synthetic rows if previous run aborted
  DELETE FROM auth.users WHERE email LIKE '%@s6-verify.plankori.local';

  SELECT id INTO v_cat_catering FROM public.vendor_categories WHERE slug = 'catering' LIMIT 1;
  SELECT id INTO v_cat_decor FROM public.vendor_categories WHERE slug = 'decoration-stage' LIMIT 1;
  SELECT id INTO v_cat_photo FROM public.vendor_categories WHERE slug = 'photography-cinema' LIMIT 1;

  SELECT id INTO v_plan_free FROM public.subscription_plans WHERE code = 'vendor_free' LIMIT 1;
  SELECT id INTO v_plan_basic FROM public.subscription_plans WHERE code = 'vendor_basic' LIMIT 1;
  SELECT id INTO v_plan_premium FROM public.subscription_plans WHERE code = 'vendor_premium' LIMIT 1;

  -- Provision synthetic users (handle_new_auth_user creates profiles, vendors, free subs)
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  VALUES
    (v_vend_a_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'vend_a@s6-verify.plankori.local', 'x', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"S6 Vendor A","business_name":"S6 Alpha Catering"}', now(), now()),
    (v_vend_b_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'vend_b@s6-verify.plankori.local', 'x', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"S6 Vendor B","business_name":"S6 Beta Cinema"}', now(), now()),
    (v_vend_unv_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'vend_unv@s6-verify.plankori.local', 'x', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"S6 Vendor Unv","business_name":"S6 Unverified Co"}', now(), now()),
    (v_vend_susp_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'vend_susp@s6-verify.plankori.local', 'x', now(), '{"provider":"email","providers":["email"]}', '{"role":"vendor","full_name":"S6 Vendor Susp","business_name":"S6 Suspended Co"}', now(), now()),
    (v_host_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'host@s6-verify.plankori.local', 'x', now(), '{"provider":"email","providers":["email"]}', '{"role":"host","full_name":"S6 Host"}', now(), now()),
    (v_comp_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'comp@s6-verify.plankori.local', 'x', now(), '{"provider":"email","providers":["email"]}', '{"role":"company","full_name":"S6 Comp","business_name":"S6 Comp Agency"}', now(), now()),
    (v_admin_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin@s6-verify.plankori.local', 'x', now(), '{"provider":"email","providers":["email"]}', '{"role":"host","full_name":"S6 Admin"}', now(), now());

  UPDATE public.profiles SET role = 'admin', is_active = true WHERE id = v_admin_uid;

  UPDATE public.vendors
  SET
    primary_category_id = v_cat_catering,
    division = 'Dhaka',
    district = 'Gazipur',
    service_areas = ARRAY['Dhaka'],
    avg_rating = 4.20,
    review_count = 5,
    completed_bookings_count = 3,
    is_featured = false,
    verification_status = 'verified',
    verified_at = now()
  WHERE owner_id = v_vend_a_uid
  RETURNING id INTO v_vend_a_id;

  UPDATE public.vendors
  SET
    primary_category_id = v_cat_photo,
    division = 'Chattogram',
    district = 'Chattogram',
    service_areas = ARRAY['Chattogram', 'Dhaka'],
    avg_rating = 4.90,
    review_count = 14,
    completed_bookings_count = 12,
    is_featured = true,
    verification_status = 'verified',
    verified_at = now()
  WHERE owner_id = v_vend_b_uid
  RETURNING id INTO v_vend_b_id;

  UPDATE public.subscriptions SET plan_id = v_plan_premium WHERE subscriber_id = v_vend_b_uid;

  SELECT id INTO v_vend_unv_id FROM public.vendors WHERE owner_id = v_vend_unv_uid LIMIT 1;
  UPDATE public.vendors
  SET primary_category_id = v_cat_catering, division = 'Dhaka', district = 'Dhaka', verification_status = 'pending'
  WHERE id = v_vend_unv_id;

  SELECT id INTO v_vend_susp_id FROM public.vendors WHERE owner_id = v_vend_susp_uid LIMIT 1;
  UPDATE public.vendors
  SET primary_category_id = v_cat_catering, division = 'Dhaka', district = 'Dhaka', verification_status = 'suspended'
  WHERE id = v_vend_susp_id;

  -- --------------------------------------------------------------------------
  -- CHECK 1: RLS enabled & D1/D3/D4 privilege grants
  -- --------------------------------------------------------------------------
  SELECT bool_and(c.relrowsecurity)
  INTO v_rls_ok
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname IN ('vendor_services', 'vendor_availability');

  SELECT
    has_table_privilege('anon', 'public.vendor_services', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.vendor_services', 'INSERT')
    AND NOT has_table_privilege('anon', 'public.vendor_services', 'UPDATE')
    AND NOT has_table_privilege('anon', 'public.vendor_services', 'DELETE')
    AND has_table_privilege('authenticated', 'public.vendor_services', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'public.vendor_services', 'DELETE')
    AND has_column_privilege('authenticated', 'public.vendor_services', 'title', 'INSERT')
    AND has_column_privilege('authenticated', 'public.vendor_services', 'title', 'UPDATE')
    AND NOT has_column_privilege('authenticated', 'public.vendor_services', 'is_active', 'INSERT')
    AND NOT has_column_privilege('authenticated', 'public.vendor_services', 'is_active', 'UPDATE')
    AND NOT has_column_privilege('authenticated', 'public.vendor_services', 'deleted_at', 'INSERT')
    AND NOT has_column_privilege('authenticated', 'public.vendor_services', 'deleted_at', 'UPDATE')
    AND NOT has_column_privilege('authenticated', 'public.vendor_services', 'vendor_id', 'UPDATE')
    AND NOT has_table_privilege('anon', 'public.vendor_availability', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'public.vendor_availability', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'public.vendor_availability', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.vendor_availability', 'DELETE')
    AND has_table_privilege('anon', 'public.public_vendor_availability', 'SELECT')
  INTO v_priv_ok;

  INSERT INTO pg_temp.s6_verify_results VALUES (
    1,
    CASE WHEN v_rls_ok AND v_priv_ok THEN 'PASS' ELSE 'FAIL' END,
    'RLS enabled & D1/D3/D4 native privileges enforced',
    format('rls=%s, priv=%s', v_rls_ok, v_priv_ok)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 2: Direct REST/SQL privilege & default is_active=false blocks
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  INSERT INTO public.vendor_services (vendor_id, category_id, title, description, pricing_unit, base_price, min_order_qty)
  VALUES (v_vend_a_id, v_cat_catering, 'S6 Alpha Kacchi Feast', 'Authentic Dhaka kacchi feast prepared fresh for weddings and corporate banquets.', 'per_plate', 750, 100)
  RETURNING id, is_active INTO v_svc_id, v_is_active_def;
  v_svc_ids := array_append(v_svc_ids, v_svc_id);

  BEGIN
    UPDATE public.vendor_services SET is_active = true WHERE id = v_svc_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_direct_active_upd_blk := true;
  END;
  BEGIN
    UPDATE public.vendor_services SET deleted_at = now() WHERE id = v_svc_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_direct_deleted_upd_blk := true;
  END;
  BEGIN
    UPDATE public.vendor_services SET vendor_id = v_vend_b_id WHERE id = v_svc_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_direct_vendor_upd_blk := true;
  END;
  BEGIN
    DELETE FROM public.vendor_services WHERE id = v_svc_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_direct_svc_del_blk := true;
  END;

  BEGIN
    INSERT INTO public.vendor_availability (vendor_id, available_date, status) VALUES (v_vend_a_id, v_d1, 'booked');
  EXCEPTION WHEN insufficient_privilege THEN
    v_avail_ins_vend_blk := true;
  END;
  BEGIN
    UPDATE public.vendor_availability SET status = 'available' WHERE vendor_id = v_vend_a_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_avail_upd_vend_blk := true;
  END;
  BEGIN
    DELETE FROM public.vendor_availability WHERE vendor_id = v_vend_a_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_avail_del_vend_blk := true;
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', '{}', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  SET LOCAL ROLE anon;
  BEGIN
    INSERT INTO public.vendor_availability (vendor_id, available_date, status) VALUES (v_vend_a_id, v_d1, 'blocked');
  EXCEPTION WHEN insufficient_privilege THEN
    v_avail_ins_anon_blk := true;
  END;
  RESET ROLE;

  INSERT INTO pg_temp.s6_verify_results VALUES (
    2,
    CASE WHEN v_is_active_def = false
          AND v_direct_active_upd_blk AND v_direct_deleted_upd_blk AND v_direct_vendor_upd_blk AND v_direct_svc_del_blk
          AND v_avail_ins_vend_blk AND v_avail_upd_vend_blk AND v_avail_del_vend_blk AND v_avail_ins_anon_blk
    THEN 'PASS' ELSE 'FAIL' END,
    'New services default inactive; direct protected/availability writes blocked',
    format('def=%s, svcBlk=(%s/%s/%s/%s), avBlk=(%s/%s/%s/%s)',
      v_is_active_def, v_direct_active_upd_blk, v_direct_deleted_upd_blk, v_direct_vendor_upd_blk, v_direct_svc_del_blk,
      v_avail_ins_vend_blk, v_avail_upd_vend_blk, v_avail_del_vend_blk, v_avail_ins_anon_blk)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 3: set_vendor_service_active plan caps (2/10/unlimited), ownership & suspension
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- Create 10 more services (total 11 so far for vend_a)
  FOR i IN 2..11 LOOP
    INSERT INTO public.vendor_services (vendor_id, category_id, title, description, pricing_unit, base_price, min_order_qty)
    VALUES (
      v_vend_a_id,
      CASE WHEN i = 2 THEN v_cat_decor ELSE v_cat_catering END,
      'S6 Alpha Service #' || i,
      'Detailed Bangladeshi wedding service package #' || i || ' with full crew and setup.',
      'per_event',
      10000 + i * 500,
      1
    )
    RETURNING id INTO v_tmp_id;
    v_svc_ids := array_append(v_svc_ids, v_tmp_id);
  END LOOP;

  -- Activate 1 & 2 on vendor_free -> ok; 3rd -> SERVICE_LIMIT_REACHED
  PERFORM public.set_vendor_service_active(v_svc_ids[1], true);
  PERFORM public.set_vendor_service_active(v_svc_ids[2], true);
  BEGIN
    PERFORM public.set_vendor_service_active(v_svc_ids[3], true);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%SERVICE_LIMIT_REACHED%' THEN
      v_free_3rd_blk := true;
    END IF;
  END;

  -- Deactivating always works
  PERFORM public.set_vendor_service_active(v_svc_ids[2], false);
  SELECT NOT is_active INTO v_deact_ok FROM public.vendor_services WHERE id = v_svc_ids[2];
  PERFORM public.set_vendor_service_active(v_svc_ids[2], true);
  RESET ROLE;

  -- Switch vend_a to vendor_basic (cap 10)
  UPDATE public.subscriptions SET plan_id = v_plan_basic WHERE subscriber_id = v_vend_a_uid;

  PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  FOR i IN 3..10 LOOP
    BEGIN
      PERFORM public.set_vendor_service_active(v_svc_ids[i], true);
    EXCEPTION WHEN OTHERS THEN
      v_basic_10_ok := false;
    END;
  END LOOP;

  BEGIN
    PERFORM public.set_vendor_service_active(v_svc_ids[11], true);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%SERVICE_LIMIT_REACHED%' THEN
      v_basic_11_blk := true;
    END IF;
  END;
  RESET ROLE;

  -- Switch vend_a to vendor_premium (unlimited = NULL)
  UPDATE public.subscriptions SET plan_id = v_plan_premium WHERE subscriber_id = v_vend_a_uid;

  PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.set_vendor_service_active(v_svc_ids[11], true);
  SELECT is_active INTO v_prem_11_ok FROM public.vendor_services WHERE id = v_svc_ids[11];
  RESET ROLE;

  -- Restore vend_a to vendor_free and keep only services 1 & 2 active for later search checks
  UPDATE public.vendor_services SET is_active = false WHERE vendor_id = v_vend_a_id AND id NOT IN (v_svc_ids[1], v_svc_ids[2]);
  UPDATE public.subscriptions SET plan_id = v_plan_free WHERE subscriber_id = v_vend_a_uid;

  -- Vendor B cannot activate/archive Vendor A's service
  PERFORM set_config('request.jwt.claim.sub', v_vend_b_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_b_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.set_vendor_service_active(v_svc_ids[3], true);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%FORBIDDEN%' THEN v_other_act_blk := true; END IF;
  END;
  BEGIN
    PERFORM public.archive_vendor_service(v_svc_ids[3]);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%FORBIDDEN%' THEN v_other_arch_blk := true; END IF;
  END;
  RESET ROLE;

  -- Suspended vendor cannot insert
  PERFORM set_config('request.jwt.claim.sub', v_vend_susp_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_susp_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    INSERT INTO public.vendor_services (vendor_id, category_id, title, description, pricing_unit, base_price, min_order_qty)
    VALUES (v_vend_susp_id, v_cat_catering, 'Suspended Service', 'Attempting to create service while suspended must fail cleanly.', 'per_event', 5000, 1);
  EXCEPTION WHEN insufficient_privilege OR OTHERS THEN
    v_susp_ins_blk := true;
  END;
  RESET ROLE;

  INSERT INTO pg_temp.s6_verify_results VALUES (
    3,
    CASE WHEN v_free_3rd_blk AND v_deact_ok AND v_basic_10_ok AND v_basic_11_blk AND v_prem_11_ok
          AND v_other_act_blk AND v_other_arch_blk AND v_susp_ins_blk
    THEN 'PASS' ELSE 'FAIL' END,
    'set_vendor_service_active enforces 2/10/unlimited caps, ownership & suspension',
    format('free3=%s, deact=%s, bas10=%s, bas11=%s, prem11=%s, oth=(%s/%s), susp=%s',
      v_free_3rd_blk, v_deact_ok, v_basic_10_ok, v_basic_11_blk, v_prem_11_ok,
      v_other_act_blk, v_other_arch_blk, v_susp_ins_blk)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 4: Trigger & CHECK rules, 31st service, portfolio_images, archive
  -- --------------------------------------------------------------------------
  -- Seed services 12..30 as postgres for vend_a, then test 31st as authenticated
  FOR i IN 12..30 LOOP
    INSERT INTO public.vendor_services (vendor_id, category_id, title, description, pricing_unit, base_price, min_order_qty)
    VALUES (v_vend_a_id, v_cat_catering, 'S6 Cap Service #' || i, 'Padding service #' || i || ' to test the 30 non-deleted services limit.', 'per_event', 5000, 1);
  END LOOP;

  PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    INSERT INTO public.vendor_services (vendor_id, category_id, title, description, pricing_unit, base_price, min_order_qty)
    VALUES (v_vend_a_id, v_cat_catering, 'S6 31st Service', 'This 31st non-deleted service must be rejected by trigger.', 'per_event', 5000, 1);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%30 non-deleted%' THEN v_31_svc_blk := true; END IF;
  END;

  BEGIN
    UPDATE public.vendor_services SET title = 'ab' WHERE id = v_svc_ids[3];
  EXCEPTION WHEN OTHERS THEN
    v_title_short_blk := true;
  END;
  BEGIN
    UPDATE public.vendor_services SET description = 'short' WHERE id = v_svc_ids[3];
  EXCEPTION WHEN OTHERS THEN
    v_desc_short_blk := true;
  END;
  BEGIN
    UPDATE public.vendor_services SET base_price = 100000000.00 WHERE id = v_svc_ids[3];
  EXCEPTION WHEN OTHERS THEN
    v_price_over_blk := true;
  END;
  BEGIN
    UPDATE public.vendor_services SET inclusions = array_fill('Valid inclusion'::text, ARRAY[21]) WHERE id = v_svc_ids[3];
  EXCEPTION WHEN OTHERS THEN
    v_inc_21_blk := true;
  END;
  BEGIN
    UPDATE public.vendor_services SET inclusions = ARRAY[repeat('x', 201)] WHERE id = v_svc_ids[3];
  EXCEPTION WHEN OTHERS THEN
    v_inc_len_blk := true;
  END;

  -- portfolio_images: other user's folder & external URL rejected
  BEGIN
    UPDATE public.vendor_services
    SET portfolio_images = ARRAY['https://proj.supabase.co/storage/v1/object/public/portfolio-media/' || v_vend_b_uid::text || '/a.webp']
    WHERE id = v_svc_ids[3];
  EXCEPTION WHEN OTHERS THEN
    v_img_other_blk := true;
  END;
  BEGIN
    UPDATE public.vendor_services
    SET portfolio_images = ARRAY['https://evil.com/portfolio-media/' || v_vend_a_uid::text || '/a.webp']
    WHERE id = v_svc_ids[3];
  EXCEPTION WHEN OTHERS THEN
    v_img_ext_blk := true;
  END;

  -- vendor_free: 5th image rejected
  BEGIN
    UPDATE public.vendor_services
    SET portfolio_images = ARRAY[
      '/portfolio-media/' || v_vend_a_uid::text || '/1.webp',
      '/portfolio-media/' || v_vend_a_uid::text || '/2.webp',
      '/portfolio-media/' || v_vend_a_uid::text || '/3.webp',
      '/portfolio-media/' || v_vend_a_uid::text || '/4.webp',
      '/portfolio-media/' || v_vend_a_uid::text || '/5.webp'
    ]
    WHERE id = v_svc_ids[3];
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%QUOTA_EXCEEDED%' THEN v_img_cap4_blk := true; END IF;
  END;
  RESET ROLE;

  -- vendor_basic: 6 ok, 7 rejected
  UPDATE public.subscriptions SET plan_id = v_plan_basic WHERE subscriber_id = v_vend_a_uid;
  PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.vendor_services
  SET portfolio_images = ARRAY[
    '/portfolio-media/' || v_vend_a_uid::text || '/1.webp',
    '/portfolio-media/' || v_vend_a_uid::text || '/2.webp',
    '/portfolio-media/' || v_vend_a_uid::text || '/3.webp',
    '/portfolio-media/' || v_vend_a_uid::text || '/4.webp',
    '/portfolio-media/' || v_vend_a_uid::text || '/5.webp',
    '/portfolio-media/' || v_vend_a_uid::text || '/6.webp'
  ]
  WHERE id = v_svc_ids[3];
  BEGIN
    UPDATE public.vendor_services
    SET portfolio_images = portfolio_images || ARRAY['/portfolio-media/' || v_vend_a_uid::text || '/7.webp']
    WHERE id = v_svc_ids[3];
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%QUOTA_EXCEEDED%' THEN v_img_cap6_blk := true; END IF;
  END;
  RESET ROLE;

  -- vendor_premium: 10 ok, 11 rejected
  UPDATE public.subscriptions SET plan_id = v_plan_premium WHERE subscriber_id = v_vend_a_uid;
  PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.vendor_services
  SET portfolio_images = ARRAY[
    '/portfolio-media/' || v_vend_a_uid::text || '/1.webp',
    '/portfolio-media/' || v_vend_a_uid::text || '/2.webp',
    '/portfolio-media/' || v_vend_a_uid::text || '/3.webp',
    '/portfolio-media/' || v_vend_a_uid::text || '/4.webp',
    '/portfolio-media/' || v_vend_a_uid::text || '/5.webp',
    '/portfolio-media/' || v_vend_a_uid::text || '/6.webp',
    '/portfolio-media/' || v_vend_a_uid::text || '/7.webp',
    '/portfolio-media/' || v_vend_a_uid::text || '/8.webp',
    '/portfolio-media/' || v_vend_a_uid::text || '/9.webp',
    '/portfolio-media/' || v_vend_a_uid::text || '/10.webp'
  ]
  WHERE id = v_svc_ids[3];
  BEGIN
    UPDATE public.vendor_services
    SET portfolio_images = portfolio_images || ARRAY['/portfolio-media/' || v_vend_a_uid::text || '/11.webp']
    WHERE id = v_svc_ids[3];
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%QUOTA_EXCEEDED%' THEN v_img_cap10_blk := true; END IF;
  END;

  -- Archive service 3 (must succeed even after switching back to free plan, testing D7 too!)
  RESET ROLE;
  UPDATE public.subscriptions SET plan_id = v_plan_free WHERE subscriber_id = v_vend_a_uid;
  PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.archive_vendor_service(v_svc_ids[3]);
  SELECT (deleted_at IS NOT NULL AND is_active = false) INTO v_arch_ok FROM public.vendor_services WHERE id = v_svc_ids[3];
  RESET ROLE;

  INSERT INTO pg_temp.s6_verify_results VALUES (
    4,
    CASE WHEN v_31_svc_blk AND v_title_short_blk AND v_desc_short_blk AND v_price_over_blk
          AND v_inc_21_blk AND v_inc_len_blk
          AND v_img_other_blk AND v_img_ext_blk AND v_img_cap4_blk AND v_img_cap6_blk AND v_img_cap10_blk
          AND v_arch_ok
    THEN 'PASS' ELSE 'FAIL' END,
    'D2 triggers/checks (30 cap, text, price, inclusions, images 4/6/10) & archive_vendor_service',
    format('cap31=%s, txt=(%s/%s/%s), inc=(%s/%s), img=(%s/%s/4=%s/6=%s/10=%s), arch=%s',
      v_31_svc_blk, v_title_short_blk, v_desc_short_blk, v_price_over_blk,
      v_inc_21_blk, v_inc_len_blk, v_img_other_blk, v_img_ext_blk, v_img_cap4_blk, v_img_cap6_blk, v_img_cap10_blk, v_arch_ok)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 5: set_vendor_availability RPC rules & booked rollback safety
  -- --------------------------------------------------------------------------
  -- Seed a booked row + an out-of-window row (> 365 days) as postgres
  INSERT INTO public.vendor_availability (vendor_id, available_date, status, note)
  VALUES
    (v_vend_a_id, v_d_booked, 'booked', 'INTERNAL_BOOKING_NOTE_S6'),
    (v_vend_a_id, v_d_out_366, 'blocked', 'OUT_OF_365_WINDOW'),
    (v_vend_unv_id, v_d1, 'blocked', 'UNVERIFIED_VENDOR_NOTE');

  v_big_dates := ARRAY(SELECT v_dhaka_today + g FROM generate_series(0, 366) AS g);

  PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM public.set_vendor_availability(ARRAY[v_d1], 'booked', NULL);
  EXCEPTION WHEN OTHERS THEN
    v_av_booked_tgt_blk := true;
  END;
  BEGIN
    PERFORM public.set_vendor_availability(ARRAY[v_dhaka_today - 1], 'blocked', NULL);
  EXCEPTION WHEN OTHERS THEN
    v_av_past_blk := true;
  END;
  BEGIN
    PERFORM public.set_vendor_availability(ARRAY[v_d_out_366], 'blocked', NULL);
  EXCEPTION WHEN OTHERS THEN
    v_av_366_ahead_blk := true;
  END;
  BEGIN
    PERFORM public.set_vendor_availability(v_big_dates, 'blocked', NULL);
  EXCEPTION WHEN OTHERS THEN
    v_av_367_items_blk := true;
  END;

  -- Upsert tentative & blocked with private note
  v_av_tent_cnt := public.set_vendor_availability(ARRAY[v_d1, v_d2, v_d_tent], 'tentative', 'SECRET_INTERNAL_NOTE_ALPHA');

  -- Batch containing v_d1 AND v_d_booked must fail atomically with DATE_UNAVAILABLE and NOT modify v_d1
  BEGIN
    PERFORM public.set_vendor_availability(ARRAY[v_d1, v_d_booked], 'blocked', 'Should not apply');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%DATE_UNAVAILABLE%' THEN v_av_booked_batch_blk := true; END IF;
  END;

  SELECT (status = 'tentative' AND note = 'SECRET_INTERNAL_NOTE_ALPHA')
  INTO v_av_rollback_ok
  FROM public.vendor_availability
  WHERE vendor_id = v_vend_a_id AND available_date = v_d1;

  -- Change v_d1 to blocked, v_d2 back to available (deletes row)
  PERFORM public.set_vendor_availability(ARRAY[v_d1], 'blocked', 'SECRET_BLOCKED_NOTE');
  v_av_avail_del_cnt := public.set_vendor_availability(ARRAY[v_d2], 'available', NULL);
  RESET ROLE;

  -- Reject non-vendors (host, company, anon) and suspended vendor
  PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.set_vendor_availability(ARRAY[v_d1], 'blocked', NULL);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%FORBIDDEN%' THEN v_av_host_blk := true; END IF;
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_comp_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.set_vendor_availability(ARRAY[v_d1], 'blocked', NULL);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%FORBIDDEN%' THEN v_av_comp_blk := true; END IF;
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_vend_susp_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_susp_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.set_vendor_availability(ARRAY[v_d1], 'blocked', NULL);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%FORBIDDEN%' THEN v_av_susp_blk := true; END IF;
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', '{}', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM public.set_vendor_availability(ARRAY[v_d1], 'blocked', NULL);
  EXCEPTION WHEN insufficient_privilege THEN
    v_av_anon_blk := true;
  END;
  RESET ROLE;

  INSERT INTO pg_temp.s6_verify_results VALUES (
    5,
    CASE WHEN v_av_booked_tgt_blk AND v_av_past_blk AND v_av_366_ahead_blk AND v_av_367_items_blk
          AND v_av_booked_batch_blk AND v_av_rollback_ok
          AND v_av_tent_cnt = 3 AND v_av_avail_del_cnt = 1
          AND v_av_host_blk AND v_av_comp_blk AND v_av_anon_blk AND v_av_susp_blk
    THEN 'PASS' ELSE 'FAIL' END,
    'set_vendor_availability protects booked dates atomically and enforces window/roles',
    format('tgt=%s, past=%s, 366=%s, 367=%s, batchBlk=%s, rb=%s, cnt=(%s/%s), roles=(%s/%s/%s/%s)',
      v_av_booked_tgt_blk, v_av_past_blk, v_av_366_ahead_blk, v_av_367_items_blk,
      v_av_booked_batch_blk, v_av_rollback_ok, v_av_tent_cnt, v_av_avail_del_cnt,
      v_av_host_blk, v_av_comp_blk, v_av_anon_blk, v_av_susp_blk)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 6: Base vendor_availability isolation, public_vendor_availability & vendor_services SELECT
  -- --------------------------------------------------------------------------
  SELECT count(*) = 3
     AND bool_and(column_name IN ('vendor_id', 'available_date', 'status'))
  INTO v_view_cols_ok
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'public_vendor_availability';

  -- Seed active service for vend_b & unverified vend_unv (to verify public select excludes unverified)
  INSERT INTO public.vendor_services (vendor_id, category_id, title, description, pricing_unit, base_price, min_order_qty, is_active)
  VALUES (v_vend_b_id, v_cat_photo, 'S6 Beta Drone Cinema', 'Full 4K wedding drone and cinema film coverage across Dhaka and Chattogram.', 'per_event', 110000, 1, true)
  RETURNING id INTO v_svc_b_id;

  INSERT INTO public.vendor_services (vendor_id, category_id, title, description, pricing_unit, base_price, min_order_qty, is_active)
  VALUES (v_vend_unv_id, v_cat_catering, 'S6 Hidden Unverified Service', 'This unverified vendor service must never appear in public select.', 'per_plate', 500, 50, true)
  RETURNING id INTO v_svc_unv_id;

  -- Anon checks
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM count(*) FROM public.vendor_availability;
  EXCEPTION WHEN insufficient_privilege THEN
    v_anon_base_av_blk := true;
  END;

  SELECT count(*)::int INTO v_view_anon_cnt FROM public.public_vendor_availability WHERE vendor_id = v_vend_a_id;
  SELECT count(*)::int INTO v_view_unv_cnt FROM public.public_vendor_availability WHERE vendor_id = v_vend_unv_id;
  SELECT count(*)::int INTO v_view_out366_cnt FROM public.public_vendor_availability WHERE available_date = v_d_out_366;
  SELECT count(*)::int INTO v_pub_svc_anon_active FROM public.vendor_services WHERE vendor_id IN (v_vend_a_id, v_vend_b_id) AND is_active = true;
  SELECT count(*)::int INTO v_pub_svc_unv_or_inact FROM public.vendor_services WHERE vendor_id = v_vend_unv_id OR (vendor_id = v_vend_a_id AND is_active = false);
  RESET ROLE;

  -- Cross-role checks on base vendor_availability
  PERFORM set_config('request.jwt.claim.sub', v_vend_b_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_b_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*)::int INTO v_other_vend_av_cnt FROM public.vendor_availability WHERE vendor_id = v_vend_a_id;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_host_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*)::int INTO v_host_av_cnt FROM public.vendor_availability WHERE vendor_id = v_vend_a_id;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_comp_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*)::int INTO v_comp_av_cnt FROM public.vendor_availability WHERE vendor_id = v_vend_a_id;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*)::int INTO v_owner_av_cnt FROM public.vendor_availability WHERE vendor_id = v_vend_a_id;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_admin_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*)::int INTO v_admin_av_cnt FROM public.vendor_availability WHERE vendor_id = v_vend_a_id;
  RESET ROLE;

  INSERT INTO pg_temp.s6_verify_results VALUES (
    6,
    CASE WHEN v_anon_base_av_blk AND v_other_vend_av_cnt = 0 AND v_host_av_cnt = 0 AND v_comp_av_cnt = 0
          AND v_owner_av_cnt = 4 AND v_admin_av_cnt = 4
          AND v_view_cols_ok AND v_view_anon_cnt = 3 AND v_view_unv_cnt = 0 AND v_view_out366_cnt = 0
          AND v_pub_svc_anon_active = 3 AND v_pub_svc_unv_or_inact = 0
    THEN 'PASS' ELSE 'FAIL' END,
    'D4 base availability private; public_vendor_availability & vendor_services safe for anon',
    format('baseBlk=%s, oth=%s, h=%s, c=%s, own=%s, adm=%s, viewCols=%s, viewCnt=(%s/%s/%s), pubSvc=(%s/%s)',
      v_anon_base_av_blk, v_other_vend_av_cnt, v_host_av_cnt, v_comp_av_cnt,
      v_owner_av_cnt, v_admin_av_cnt, v_view_cols_ok, v_view_anon_cnt, v_view_unv_cnt, v_view_out366_cnt,
      v_pub_svc_anon_active, v_pub_svc_unv_or_inact)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 7: search_public_vendors() RPC filters, date exclusion, sort, clamp & safe columns
  -- --------------------------------------------------------------------------
  SELECT count(*) >= 1
     AND bool_and(
       pg_get_function_result(p.oid) NOT LIKE '%owner_id%'
       AND pg_get_function_result(p.oid) NOT LIKE '%address%'
       AND pg_get_function_result(p.oid) NOT LIKE '%nid_or_trade_license_no%'
       AND pg_get_function_result(p.oid) NOT LIKE '%tin_no%'
     )
  INTO v_srch_cols_safe
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'search_public_vendors';

  PERFORM set_config('request.jwt.claims', '{}', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  SET LOCAL ROLE anon;

  -- Executable by anon + excludes unverified/suspended
  SELECT count(*) = 0 INTO v_srch_unv_excl
  FROM public.search_public_vendors(p_q => 'S6', p_limit => 50) r
  WHERE r.id IN (v_vend_unv_id, v_vend_susp_id);

  -- Past date rejected with VALIDATION_ERROR
  BEGIN
    PERFORM * FROM public.search_public_vendors(p_date => (v_dhaka_today - 1));
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%VALIDATION_ERROR%' THEN v_srch_past_blk := true; END IF;
  END;

  -- Category filter matches secondary active service category (vend_a has decor service #2)
  SELECT EXISTS (
    SELECT 1 FROM public.search_public_vendors(p_category_slug => 'decoration-stage') r WHERE r.id = v_vend_a_id
  ) INTO v_srch_cat_svc_match;

  -- Division + district filter
  SELECT EXISTS (
    SELECT 1 FROM public.search_public_vendors(p_division => 'Dhaka', p_district => 'Gazipur') r WHERE r.id = v_vend_a_id
  ) AND NOT EXISTS (
    SELECT 1 FROM public.search_public_vendors(p_division => 'Dhaka', p_district => 'Gazipur') r WHERE r.id = v_vend_b_id
  ) INTO v_srch_div_dist_match;

  -- Price + pricing unit filter
  SELECT EXISTS (
    SELECT 1 FROM public.search_public_vendors(p_price_min => 700, p_price_max => 800, p_pricing_unit => 'per_plate') r WHERE r.id = v_vend_a_id
  ) AND NOT EXISTS (
    SELECT 1 FROM public.search_public_vendors(p_price_min => 700, p_price_max => 800, p_pricing_unit => 'per_plate') r WHERE r.id = v_vend_b_id
  ) INTO v_srch_price_unit_match;

  -- Min rating filter
  SELECT EXISTS (
    SELECT 1 FROM public.search_public_vendors(p_min_rating => 4.5) r WHERE r.id = v_vend_b_id
  ) AND NOT EXISTS (
    SELECT 1 FROM public.search_public_vendors(p_min_rating => 4.5) r WHERE r.id = v_vend_a_id
  ) INTO v_srch_rating_match;

  -- Keyword matches service title (Drone)
  SELECT EXISTS (
    SELECT 1 FROM public.search_public_vendors(p_q => 'Drone') r WHERE r.id = v_vend_b_id
  ) INTO v_srch_kw_match;

  -- Date filter: blocked (v_d1) & booked (v_d_booked) exclude vend_a; tentative (v_d_tent) includes vend_a with tentative_on_date=true
  SELECT NOT EXISTS (
    SELECT 1 FROM public.search_public_vendors(p_date => v_d1) r WHERE r.id = v_vend_a_id
  ) AND NOT EXISTS (
    SELECT 1 FROM public.search_public_vendors(p_date => v_d_booked) r WHERE r.id = v_vend_a_id
  ) INTO v_srch_date_excl_booked;

  SELECT EXISTS (
    SELECT 1 FROM public.search_public_vendors(p_date => v_d_tent) r WHERE r.id = v_vend_a_id AND r.tentative_on_date = true
  ) INTO v_srch_date_tent_flag;

  -- Featured-first sort + total_count + limit clamp
  SELECT (array_agg(r.id ORDER BY row_num))[1] = v_vend_b_id, max(r.total_count)
  INTO v_srch_featured_first, v_srch_total_cnt
  FROM (
    SELECT r.id, r.total_count, row_number() OVER () AS row_num
    FROM public.search_public_vendors(p_q => 'S6', p_sort => 'relevance', p_limit => 999) r
  ) r;

  SELECT count(*) <= 50 INTO v_srch_limit_clamped
  FROM public.search_public_vendors(p_limit => 999);

  v_srch_anon_ok := true;
  RESET ROLE;

  INSERT INTO pg_temp.s6_verify_results VALUES (
    7,
    CASE WHEN v_srch_anon_ok AND v_srch_cols_safe AND v_srch_past_blk AND v_srch_unv_excl
          AND v_srch_cat_svc_match AND v_srch_div_dist_match AND v_srch_price_unit_match
          AND v_srch_rating_match AND v_srch_kw_match
          AND v_srch_date_excl_booked AND v_srch_date_tent_flag
          AND v_srch_featured_first AND v_srch_total_cnt >= 2 AND v_srch_limit_clamped
    THEN 'PASS' ELSE 'FAIL' END,
    'search_public_vendors filters, excludes booked/blocked, flags tentative, sorts featured & protects PII',
    format('safe=%s, past=%s, unvExcl=%s, cat=%s, div=%s, price=%s, rat=%s, kw=%s, dtExcl=%s, tent=%s, feat=%s, tot=%s, clamp=%s',
      v_srch_cols_safe, v_srch_past_blk, v_srch_unv_excl, v_srch_cat_svc_match, v_srch_div_dist_match,
      v_srch_price_unit_match, v_srch_rating_match, v_srch_kw_match, v_srch_date_excl_booked,
      v_srch_date_tent_flag, v_srch_featured_first, v_srch_total_cnt, v_srch_limit_clamped)
  );

  -- Clean up synthetic test data
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  DELETE FROM auth.users WHERE email LIKE '%@s6-verify.plankori.local';

  FOR rec IN SELECT * FROM pg_temp.s6_verify_results ORDER BY check_no LOOP
    RAISE NOTICE '[%] Check % — % (%)', rec.status, rec.check_no, rec.check_name, rec.details;
  END LOOP;
END;
$$;

SELECT check_no, status, check_name, details
FROM pg_temp.s6_verify_results
ORDER BY check_no;
