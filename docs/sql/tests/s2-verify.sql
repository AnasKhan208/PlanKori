-- ============================================================================
-- PlanKori — Slice S2 SQL Integration Verification Script (Hosted Supabase)
-- File: docs/sql/tests/s2-verify.sql
-- Usage: Paste into the Supabase SQL Editor after applying
--        supabase/migrations/0002_s02_profiles_kyc.sql and click Run.
-- Expected Output: Every check row prints status = 'PASS' (0 'FAIL' rows).
-- Cleanup: Synthetic @s2-verify.plankori.local rows and audit_logs are removed.
-- ============================================================================

CREATE TEMP TABLE IF NOT EXISTS pg_temp.s2_verify_results (
  check_no int PRIMARY KEY,
  status text NOT NULL,
  check_name text NOT NULL,
  details text NOT NULL
);
GRANT ALL ON TABLE pg_temp.s2_verify_results TO authenticated, anon;
TRUNCATE TABLE pg_temp.s2_verify_results;

DO $$
DECLARE
  v_host_id uuid := '00000000-0000-4000-8000-000000000201';
  v_comp_a_uid uuid := '00000000-0000-4000-8000-000000000202';
  v_comp_bn_uid uuid := '00000000-0000-4000-8000-000000000203';
  v_vend_a_uid uuid := '00000000-0000-4000-8000-000000000204';
  v_admin_uid uuid := '00000000-0000-4000-8000-000000000205';

  v_comp_a_id uuid;
  v_comp_bn_id uuid;
  v_vend_a_id uuid;

  v_rls_count int;
  v_cat_count int;
  v_bucket_count int;
  v_comp_a_slug text;
  v_comp_bn_slug text;
  v_vend_a_slug text;
  v_backfill_count_1 int;
  v_backfill_count_2 int;

  v_safe_update_ok boolean := false;
  v_block_pending boolean := false;
  v_block_verified boolean := false;
  v_block_verified_at boolean := false;
  v_block_featured boolean := false;
  v_block_rating boolean := false;
  v_block_deleted boolean := false;
  v_block_reason boolean := false;
  v_vend_block_pending boolean := false;
  v_vend_block_deleted boolean := false;

  v_submit_no_docs_blocked boolean := false;
  v_submit_partial_docs_blocked boolean := false;
  v_submit_with_docs_status public.verification_status;
  v_vend_submit_no_docs_blocked boolean := false;
  v_vend_submit_ok_status public.verification_status;

  v_doc_isolation_other_count int;
  v_doc_cross_insert_blocked boolean := false;

  v_non_admin_review_blocked boolean := false;
  v_reject_empty_reason_blocked boolean := false;
  v_reject_status public.verification_status;
  v_rejected_reason text;
  v_resubmit_status public.verification_status;
  v_approve_status public.verification_status;
  v_audit_count int;
  v_non_admin_audit_visible int;

  v_anon_base_companies int;
  v_anon_base_vendors int;
  v_host_base_companies int;
  v_anon_public_comp_a int;
  v_anon_public_comp_bn int;
  v_exposed_sensitive_cols int;

  v_anon_submit_exec boolean;
  v_auth_submit_exec boolean;
  v_anon_review_exec boolean;
  v_auth_review_exec boolean;
  v_internal_exposed boolean;

  rec record;
BEGIN
  -- Pre-clean any leftover synthetic test rows from interrupted runs
  DELETE FROM public.audit_logs
  WHERE actor_id IN (v_host_id, v_comp_a_uid, v_comp_bn_uid, v_vend_a_uid, v_admin_uid);
  DELETE FROM auth.users WHERE email LIKE '%@s2-verify.plankori.local';

  -- --------------------------------------------------------------------------
  -- CHECK 1: RLS enabled on all 5 S2 tables + 7 categories + 3 storage buckets
  -- --------------------------------------------------------------------------
  SELECT count(*) INTO v_rls_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname IN (
      'vendor_categories',
      'companies',
      'vendors',
      'verification_documents',
      'audit_logs'
    )
    AND c.relrowsecurity = true;

  SELECT count(*) INTO v_cat_count
  FROM public.vendor_categories
  WHERE is_active = true;

  SELECT count(*) INTO v_bucket_count
  FROM storage.buckets
  WHERE id IN ('avatars', 'portfolio-media', 'verification-docs');

  INSERT INTO pg_temp.s2_verify_results VALUES (
    1,
    CASE WHEN v_rls_count = 5 AND v_cat_count >= 7 AND v_bucket_count = 3 THEN 'PASS' ELSE 'FAIL' END,
    'RLS enabled on all 5 S2 tables, 7 vendor categories & 3 storage buckets exist',
    format('rls=%s/5, categories=%s, buckets=%s/3', v_rls_count, v_cat_count, v_bucket_count)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 2: New company & vendor signups get 1:1 stubs + Bangla slug fallback (D5)
  -- --------------------------------------------------------------------------
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  VALUES
    (v_host_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'host@s2-verify.plankori.local', 'hash', now(), '{"role":"host","full_name":"Farhana Host"}'::jsonb, now(), now()),
    (v_comp_a_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'comp-a@s2-verify.plankori.local', 'hash', now(), '{"role":"company","full_name":"Karim Owner","business_name":"Utsab Test Agency"}'::jsonb, now(), now()),
    (v_comp_bn_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'comp-bn@s2-verify.plankori.local', 'hash', now(), '{"role":"company","full_name":"রহিম উদ্দিন","business_name":"উৎসব আর্কিটেক্টস"}'::jsonb, now(), now()),
    (v_vend_a_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'vend-a@s2-verify.plankori.local', 'hash', now(), '{"role":"vendor","full_name":"সালমা বেগম","business_name":"নবাব ক্যাটারিং"}'::jsonb, now(), now()),
    (v_admin_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin@s2-verify.plankori.local', 'hash', now(), '{"role":"host","full_name":"S2 Admin"}'::jsonb, now(), now());

  UPDATE public.profiles SET role = 'admin' WHERE id = v_admin_uid;

  SELECT id, slug INTO v_comp_a_id, v_comp_a_slug FROM public.companies WHERE owner_id = v_comp_a_uid;
  SELECT id, slug INTO v_comp_bn_id, v_comp_bn_slug FROM public.companies WHERE owner_id = v_comp_bn_uid;
  SELECT id, slug INTO v_vend_a_id, v_vend_a_slug FROM public.vendors WHERE owner_id = v_vend_a_uid;

  INSERT INTO pg_temp.s2_verify_results VALUES (
    2,
    CASE WHEN v_comp_a_id IS NOT NULL
          AND v_comp_bn_id IS NOT NULL
          AND v_vend_a_id IS NOT NULL
          AND v_comp_a_slug LIKE 'utsab-test-agency-%'
          AND v_comp_bn_slug LIKE 'company-%'
          AND v_comp_bn_slug NOT LIKE '-%'
          AND v_vend_a_slug LIKE 'vendor-%'
          AND v_vend_a_slug NOT LIKE '-%'
    THEN 'PASS' ELSE 'FAIL' END,
    'Signup trigger creates 1:1 company/vendor stubs with safe Bangla slug fallback (D5)',
    format('comp_en=%s, comp_bn=%s, vend_bn=%s', v_comp_a_slug, v_comp_bn_slug, v_vend_a_slug)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 3: S1 backfill SQL is idempotent (restores missing stub & no-ops on repeat)
  -- --------------------------------------------------------------------------
  DELETE FROM public.companies WHERE owner_id = v_comp_bn_uid;

  INSERT INTO public.companies (owner_id, company_name, slug)
  SELECT
    p.id,
    COALESCE(NULLIF(btrim(u.raw_user_meta_data ->> 'business_name'), ''), p.full_name),
    public.build_provider_slug(
      COALESCE(NULLIF(btrim(u.raw_user_meta_data ->> 'business_name'), ''), p.full_name),
      'company',
      p.id
    )
  FROM public.profiles p
  LEFT JOIN auth.users u ON u.id = p.id
  WHERE p.id = v_comp_bn_uid AND p.role = 'company'
    AND NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.owner_id = p.id)
  ON CONFLICT (owner_id) DO NOTHING;

  SELECT count(*) INTO v_backfill_count_1 FROM public.companies WHERE owner_id = v_comp_bn_uid;

  -- Re-run identical backfill statement to prove idempotency
  INSERT INTO public.companies (owner_id, company_name, slug)
  SELECT
    p.id,
    COALESCE(NULLIF(btrim(u.raw_user_meta_data ->> 'business_name'), ''), p.full_name),
    public.build_provider_slug(
      COALESCE(NULLIF(btrim(u.raw_user_meta_data ->> 'business_name'), ''), p.full_name),
      'company',
      p.id
    )
  FROM public.profiles p
  LEFT JOIN auth.users u ON u.id = p.id
  WHERE p.id = v_comp_bn_uid AND p.role = 'company'
    AND NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.owner_id = p.id)
  ON CONFLICT (owner_id) DO NOTHING;

  SELECT id, count(*) OVER () INTO v_comp_bn_id, v_backfill_count_2
  FROM public.companies WHERE owner_id = v_comp_bn_uid;

  INSERT INTO pg_temp.s2_verify_results VALUES (
    3,
    CASE WHEN v_backfill_count_1 = 1 AND v_backfill_count_2 = 1 AND v_comp_bn_id IS NOT NULL
    THEN 'PASS' ELSE 'FAIL' END,
    'Backfill for pre-existing S1 company/vendor profiles is idempotent (D5)',
    format('first_run=%s, second_run=%s', v_backfill_count_1, v_backfill_count_2)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 4: Column-guard triggers block ALL protected fields including direct 'pending' (D2)
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  UPDATE public.companies
  SET tagline = 'Dhaka Luxury Weddings', division = 'Dhaka', district = 'Dhaka', trade_license_no = 'TL-SECRET-999', tin_no = 'TIN-SECRET-888'
  WHERE id = v_comp_a_id;
  v_safe_update_ok := (SELECT tagline = 'Dhaka Luxury Weddings' FROM public.companies WHERE id = v_comp_a_id);

  BEGIN
    UPDATE public.companies SET verification_status = 'pending' WHERE id = v_comp_a_id;
  EXCEPTION WHEN OTHERS THEN
    v_block_pending := true;
  END;

  BEGIN
    UPDATE public.companies SET verification_status = 'verified' WHERE id = v_comp_a_id;
  EXCEPTION WHEN OTHERS THEN
    v_block_verified := true;
  END;

  BEGIN
    UPDATE public.companies SET verified_at = now() WHERE id = v_comp_a_id;
  EXCEPTION WHEN OTHERS THEN
    v_block_verified_at := true;
  END;

  BEGIN
    UPDATE public.companies SET is_featured = true WHERE id = v_comp_a_id;
  EXCEPTION WHEN OTHERS THEN
    v_block_featured := true;
  END;

  BEGIN
    UPDATE public.companies SET avg_rating = 4.95 WHERE id = v_comp_a_id;
  EXCEPTION WHEN OTHERS THEN
    v_block_rating := true;
  END;

  BEGIN
    UPDATE public.companies SET deleted_at = now() WHERE id = v_comp_a_id;
  EXCEPTION WHEN OTHERS THEN
    v_block_deleted := true;
  END;

  BEGIN
    UPDATE public.companies SET rejection_reason = 'tampered' WHERE id = v_comp_a_id;
  EXCEPTION WHEN OTHERS THEN
    v_block_reason := true;
  END;

  RESET ROLE;

  -- Also test vendor guard trigger
  PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    UPDATE public.vendors SET verification_status = 'pending' WHERE id = v_vend_a_id;
  EXCEPTION WHEN OTHERS THEN
    v_vend_block_pending := true;
  END;

  BEGIN
    UPDATE public.vendors SET deleted_at = now() WHERE id = v_vend_a_id;
  EXCEPTION WHEN OTHERS THEN
    v_vend_block_deleted := true;
  END;

  RESET ROLE;

  INSERT INTO pg_temp.s2_verify_results VALUES (
    4,
    CASE WHEN v_safe_update_ok
          AND v_block_pending
          AND v_block_verified
          AND v_block_verified_at
          AND v_block_featured
          AND v_block_rating
          AND v_block_deleted
          AND v_block_reason
          AND v_vend_block_pending
          AND v_vend_block_deleted
    THEN 'PASS' ELSE 'FAIL' END,
    'Guard triggers block direct pending/verified/featured/rating/deleted_at/reason edits (D2)',
    format('safe=%s, comp_pending_blocked=%s, vend_pending_blocked=%s, deleted_blocked=%s',
      v_safe_update_ok, v_block_pending, v_vend_block_pending, v_block_deleted)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 5: submit_verification_for_review fails without required docs & succeeds with them (D2)
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- 0 documents -> must fail
  BEGIN
    PERFORM public.submit_verification_for_review();
  EXCEPTION WHEN OTHERS THEN
    v_submit_no_docs_blocked := true;
  END;

  -- Only 2 of 3 required company docs (missing trade_license) -> must fail
  INSERT INTO public.verification_documents (owner_id, company_id, doc_type, file_path, file_name, mime_type, file_size_bytes)
  VALUES
    (v_comp_a_uid, v_comp_a_id, 'nid_front', v_comp_a_uid::text || '/nid_front-1.webp', 'nid-front.webp', 'image/webp', 120000),
    (v_comp_a_uid, v_comp_a_id, 'nid_back', v_comp_a_uid::text || '/nid_back-1.webp', 'nid-back.webp', 'image/webp', 125000);

  BEGIN
    PERFORM public.submit_verification_for_review();
  EXCEPTION WHEN OTHERS THEN
    v_submit_partial_docs_blocked := true;
  END;

  -- Upload 3rd required company doc (trade_license) -> must succeed
  INSERT INTO public.verification_documents (owner_id, company_id, doc_type, file_path, file_name, mime_type, file_size_bytes)
  VALUES
    (v_comp_a_uid, v_comp_a_id, 'trade_license', v_comp_a_uid::text || '/trade_license-1.pdf', 'trade-license.pdf', 'application/pdf', 350000);

  v_submit_with_docs_status := public.submit_verification_for_review();

  RESET ROLE;

  -- Vendor requires nid_front + nid_back
  PERFORM set_config('request.jwt.claim.sub', v_vend_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vend_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM public.submit_verification_for_review();
  EXCEPTION WHEN OTHERS THEN
    v_vend_submit_no_docs_blocked := true;
  END;

  INSERT INTO public.verification_documents (owner_id, vendor_id, doc_type, file_path, file_name, mime_type, file_size_bytes)
  VALUES
    (v_vend_a_uid, v_vend_a_id, 'nid_front', v_vend_a_uid::text || '/nid_front-1.webp', 'nid-front.webp', 'image/webp', 110000),
    (v_vend_a_uid, v_vend_a_id, 'nid_back', v_vend_a_uid::text || '/nid_back-1.webp', 'nid-back.webp', 'image/webp', 115000);

  v_vend_submit_ok_status := public.submit_verification_for_review();

  RESET ROLE;

  INSERT INTO pg_temp.s2_verify_results VALUES (
    5,
    CASE WHEN v_submit_no_docs_blocked
          AND v_submit_partial_docs_blocked
          AND v_submit_with_docs_status = 'pending'
          AND v_vend_submit_no_docs_blocked
          AND v_vend_submit_ok_status = 'pending'
    THEN 'PASS' ELSE 'FAIL' END,
    'submit_verification_for_review enforces required document types per role (D2)',
    format('comp(empty_blocked=%s, partial_blocked=%s, full=%s), vend(empty_blocked=%s, full=%s)',
      v_submit_no_docs_blocked, v_submit_partial_docs_blocked, v_submit_with_docs_status,
      v_vend_submit_no_docs_blocked, v_vend_submit_ok_status)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 6: verification_documents strict RLS isolation between users
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_comp_bn_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_bn_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_doc_isolation_other_count
  FROM public.verification_documents
  WHERE owner_id = v_comp_a_uid;

  BEGIN
    INSERT INTO public.verification_documents (owner_id, company_id, doc_type, file_path, file_name, mime_type, file_size_bytes)
    VALUES (v_comp_bn_uid, v_comp_a_id, 'nid_front', v_comp_bn_uid::text || '/spoof.webp', 'spoof.webp', 'image/webp', 1000);
  EXCEPTION WHEN OTHERS THEN
    v_doc_cross_insert_blocked := true;
  END;

  RESET ROLE;

  INSERT INTO pg_temp.s2_verify_results VALUES (
    6,
    CASE WHEN v_doc_isolation_other_count = 0 AND v_doc_cross_insert_blocked
    THEN 'PASS' ELSE 'FAIL' END,
    'verification_documents isolates reads & blocks cross-entity inserts',
    format('other_user_docs_visible=%s, cross_insert_blocked=%s',
      v_doc_isolation_other_count, v_doc_cross_insert_blocked)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 7: admin_review_verification blocks non-admins, requires reject reason,
  --          allows resubmit, approves, and writes immutable audit_logs (D3)
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_host_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_id::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM public.admin_review_verification('company', v_comp_a_id, 'verified', NULL);
  EXCEPTION WHEN OTHERS THEN
    v_non_admin_review_blocked := true;
  END;

  RESET ROLE;

  -- Switch to real admin
  PERFORM set_config('request.jwt.claim.sub', v_admin_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- Reject with empty reason must fail
  BEGIN
    PERFORM public.admin_review_verification('company', v_comp_a_id, 'rejected', '   ');
  EXCEPTION WHEN OTHERS THEN
    v_reject_empty_reason_blocked := true;
  END;

  -- Reject with valid reason must succeed
  v_reject_status := public.admin_review_verification('company', v_comp_a_id, 'rejected', 'Trade license scan is blurry');

  RESET ROLE;

  SELECT rejection_reason INTO v_rejected_reason FROM public.companies WHERE id = v_comp_a_id;

  -- Company A re-uploads trade_license and resubmits
  PERFORM set_config('request.jwt.claim.sub', v_comp_a_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_comp_a_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  INSERT INTO public.verification_documents (owner_id, company_id, doc_type, file_path, file_name, mime_type, file_size_bytes)
  VALUES
    (v_comp_a_uid, v_comp_a_id, 'trade_license', v_comp_a_uid::text || '/trade_license-2.pdf', 'trade-license-clear.pdf', 'application/pdf', 380000);

  v_resubmit_status := public.submit_verification_for_review();
  SELECT count(*) INTO v_non_admin_audit_visible FROM public.audit_logs WHERE entity_id = v_comp_a_id;

  RESET ROLE;

  -- Admin approves Company A
  PERFORM set_config('request.jwt.claim.sub', v_admin_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_uid::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  v_approve_status := public.admin_review_verification('company', v_comp_a_id, 'verified', NULL);
  SELECT count(*) INTO v_audit_count FROM public.audit_logs WHERE entity_id = v_comp_a_id AND actor_id = v_admin_uid;

  RESET ROLE;

  INSERT INTO pg_temp.s2_verify_results VALUES (
    7,
    CASE WHEN v_non_admin_review_blocked
          AND v_reject_empty_reason_blocked
          AND v_reject_status = 'rejected'
          AND v_rejected_reason = 'Trade license scan is blurry'
          AND v_resubmit_status = 'pending'
          AND v_approve_status = 'verified'
          AND v_audit_count = 2
          AND v_non_admin_audit_visible = 0
          AND (SELECT rejection_reason IS NULL AND verified_at IS NOT NULL AND verified_by = v_admin_uid FROM public.companies WHERE id = v_comp_a_id)
    THEN 'PASS' ELSE 'FAIL' END,
    'admin_review_verification enforces admin, mandatory reject reason & audit_logs (D3)',
    format('non_admin_blocked=%s, empty_reason_blocked=%s, reject->resubmit->approve=%s/%s/%s, audit_rows=%s',
      v_non_admin_review_blocked, v_reject_empty_reason_blocked,
      v_reject_status, v_resubmit_status, v_approve_status, v_audit_count)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 8: Base tables deny anon/cross-role SELECT; public views expose ONLY verified (D1)
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  SET LOCAL ROLE anon;

  SELECT count(*) INTO v_anon_base_companies FROM public.companies;
  SELECT count(*) INTO v_anon_base_vendors FROM public.vendors;
  SELECT count(*) INTO v_anon_public_comp_a FROM public.public_companies WHERE id = v_comp_a_id;
  SELECT count(*) INTO v_anon_public_comp_bn FROM public.public_companies WHERE id = v_comp_bn_id;

  RESET ROLE;

  -- Authenticated non-owner (Host) must also get 0 rows on base companies table
  PERFORM set_config('request.jwt.claim.sub', v_host_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_host_id::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_host_base_companies FROM public.companies WHERE id = v_comp_a_id;

  RESET ROLE;

  INSERT INTO pg_temp.s2_verify_results VALUES (
    8,
    CASE WHEN v_anon_base_companies = 0
          AND v_anon_base_vendors = 0
          AND v_host_base_companies = 0
          AND v_anon_public_comp_a = 1
          AND v_anon_public_comp_bn = 0
    THEN 'PASS' ELSE 'FAIL' END,
    'Base companies/vendors block anon & cross-role SELECT; public_companies shows verified only (D1)',
    format('anon_base(comp=%s, vend=%s), host_base_comp=%s, public_view(verified=%s, unsubmitted=%s)',
      v_anon_base_companies, v_anon_base_vendors, v_host_base_companies,
      v_anon_public_comp_a, v_anon_public_comp_bn)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 9: public_companies and public_vendors expose ZERO sensitive columns (D1)
  -- --------------------------------------------------------------------------
  SELECT count(*) INTO v_exposed_sensitive_cols
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name IN ('public_companies', 'public_vendors')
    AND column_name IN (
      'owner_id',
      'address',
      'trade_license_no',
      'tin_no',
      'nid_or_trade_license_no',
      'rejection_reason',
      'verified_by',
      'verification_status',
      'deleted_at'
    );

  INSERT INTO pg_temp.s2_verify_results VALUES (
    9,
    CASE WHEN v_exposed_sensitive_cols = 0 THEN 'PASS' ELSE 'FAIL' END,
    'public_companies & public_vendors omit all sensitive KYC/PII columns (D1)',
    format('sensitive_columns_exposed=%s', v_exposed_sensitive_cols)
  );

  -- --------------------------------------------------------------------------
  -- CHECK 10: Function EXECUTE privileges match D3 & internal trigger lockdown
  -- --------------------------------------------------------------------------
  v_anon_submit_exec := has_function_privilege('anon', 'public.submit_verification_for_review()', 'EXECUTE');
  v_auth_submit_exec := has_function_privilege('authenticated', 'public.submit_verification_for_review()', 'EXECUTE');
  v_anon_review_exec := has_function_privilege('anon', 'public.admin_review_verification(text, uuid, text, text)', 'EXECUTE');
  v_auth_review_exec := has_function_privilege('authenticated', 'public.admin_review_verification(text, uuid, text, text)', 'EXECUTE');
  v_internal_exposed := (
    has_function_privilege('anon', 'public.build_provider_slug(text, text, uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.build_provider_slug(text, text, uuid)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.protect_company_sensitive_columns()', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.protect_company_sensitive_columns()', 'EXECUTE')
    OR has_function_privilege('anon', 'public.protect_vendor_sensitive_columns()', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.protect_vendor_sensitive_columns()', 'EXECUTE')
  );

  INSERT INTO pg_temp.s2_verify_results VALUES (
    10,
    CASE WHEN (NOT v_anon_submit_exec)
          AND v_auth_submit_exec
          AND (NOT v_anon_review_exec)
          AND v_auth_review_exec
          AND (NOT v_internal_exposed)
    THEN 'PASS' ELSE 'FAIL' END,
    'RPC EXECUTE revoked from anon, granted to authenticated; internal functions locked down (D3)',
    format('submit(anon=%s, auth=%s), review(anon=%s, auth=%s), internal_exposed=%s',
      v_anon_submit_exec, v_auth_submit_exec, v_anon_review_exec, v_auth_review_exec, v_internal_exposed)
  );

  -- Clean up synthetic test data & audit rows
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  DELETE FROM public.audit_logs
  WHERE actor_id IN (v_host_id, v_comp_a_uid, v_comp_bn_uid, v_vend_a_uid, v_admin_uid);
  DELETE FROM auth.users WHERE email LIKE '%@s2-verify.plankori.local';

  FOR rec IN SELECT * FROM pg_temp.s2_verify_results ORDER BY check_no LOOP
    RAISE NOTICE '[%] Check % — % (%)', rec.status, rec.check_no, rec.check_name, rec.details;
  END LOOP;
END;
$$;

SELECT check_no, status, check_name, details
FROM pg_temp.s2_verify_results
ORDER BY check_no;
