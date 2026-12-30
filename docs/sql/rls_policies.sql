-- ============================================================================
-- PlanKori — Row Level Security (RLS), Privilege Guards & Storage Policies
-- Version: 1.0.0 (MVP Baseline)
-- Prerequisite: Execute docs/sql/schema.sql first.
-- Coverage: All 29 canonical public tables + 6 Supabase Storage buckets.
-- ============================================================================

-- ============================================================================
-- 1. SECURITY DEFINER HELPER FUNCTIONS (Prevent RLS Recursion)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS public.user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid() AND deleted_at IS NULL;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin' AND is_active = true AND deleted_at IS NULL
  );
$$;

CREATE OR REPLACE FUNCTION public.current_company_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM public.companies WHERE owner_id = auth.uid() AND deleted_at IS NULL LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_vendor_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM public.vendors WHERE owner_id = auth.uid() AND deleted_at IS NULL LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_conversation_participant(p_conversation_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.conversation_participants
    WHERE conversation_id = p_conversation_id AND profile_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.is_company_invited_to_event(p_event_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.event_invitations ei
    WHERE ei.event_id = p_event_id
      AND ei.company_id = public.current_company_id()
      AND ei.status <> 'declined'
  );
$$;

-- ============================================================================
-- 2. PRIVILEGE-ESCALATION COLUMN GUARD TRIGGERS
-- ============================================================================

CREATE OR REPLACE FUNCTION public.protect_profile_sensitive_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') AND NOT public.is_admin() THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Only admin may change profile role';
    END IF;
    IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION 'Only admin may change is_active';
    END IF;
    IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
      RAISE EXCEPTION 'Only admin may change deleted_at directly';
    END IF;
    IF NEW.email IS DISTINCT FROM OLD.email THEN
      RAISE EXCEPTION 'Only admin may change profile email directly';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_profile_sensitive_columns() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_protect_profiles_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_sensitive_columns();

CREATE OR REPLACE FUNCTION public.protect_company_sensitive_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') AND NOT public.is_admin() THEN
    IF NEW.owner_id IS DISTINCT FROM OLD.owner_id
       OR NEW.verification_status IS DISTINCT FROM OLD.verification_status
       OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
       OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
       OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
       OR NEW.is_featured IS DISTINCT FROM OLD.is_featured
       OR NEW.avg_rating IS DISTINCT FROM OLD.avg_rating
       OR NEW.review_count IS DISTINCT FROM OLD.review_count
       OR NEW.completed_events_count IS DISTINCT FROM OLD.completed_events_count
       OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
      RAISE EXCEPTION 'Protected company columns cannot be modified by non-admin';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_company_sensitive_columns() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_protect_companies_columns
  BEFORE UPDATE ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.protect_company_sensitive_columns();

CREATE OR REPLACE FUNCTION public.protect_vendor_sensitive_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') AND NOT public.is_admin() THEN
    IF NEW.owner_id IS DISTINCT FROM OLD.owner_id
       OR NEW.verification_status IS DISTINCT FROM OLD.verification_status
       OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
       OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
       OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
       OR NEW.is_featured IS DISTINCT FROM OLD.is_featured
       OR NEW.avg_rating IS DISTINCT FROM OLD.avg_rating
       OR NEW.review_count IS DISTINCT FROM OLD.review_count
       OR NEW.completed_bookings_count IS DISTINCT FROM OLD.completed_bookings_count
       OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
      RAISE EXCEPTION 'Protected vendor columns cannot be modified by non-admin';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_vendor_sensitive_columns() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_protect_vendors_columns
  BEFORE UPDATE ON public.vendors
  FOR EACH ROW EXECUTE FUNCTION public.protect_vendor_sensitive_columns();

-- ============================================================================
-- 3. ENABLE ROW LEVEL SECURITY ON ALL 29 TABLES
-- ============================================================================

ALTER TABLE public.event_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendor_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bids ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendor_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendor_availability ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rfqs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quotations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.escrow_milestones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.disputes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- 4. TABLE POLICIES
-- ============================================================================

-- 4.1 Category Lookups
CREATE POLICY "event_categories_select" ON public.event_categories
  FOR SELECT USING (is_active = true OR public.is_admin());
CREATE POLICY "event_categories_admin_all" ON public.event_categories
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "vendor_categories_select" ON public.vendor_categories
  FOR SELECT USING (is_active = true OR public.is_admin());
CREATE POLICY "vendor_categories_admin_all" ON public.vendor_categories
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- 4.2 Profiles (ADR-019: strictly owner or admin; public display comes from companies/vendors or safe views)
CREATE POLICY "profiles_select" ON public.profiles
  FOR SELECT USING (
    id = auth.uid()
    OR public.is_admin()
  );
CREATE POLICY "profiles_update_own_or_admin" ON public.profiles
  FOR UPDATE USING (id = auth.uid() OR public.is_admin())
  WITH CHECK (id = auth.uid() OR public.is_admin());

-- 4.3 Companies (ADR-025: base table strictly owner or admin; public reads use public_companies view)
CREATE POLICY "companies_select" ON public.companies
  FOR SELECT USING (
    owner_id = auth.uid()
    OR public.is_admin()
  );
CREATE POLICY "companies_update" ON public.companies
  FOR UPDATE USING (owner_id = auth.uid() OR public.is_admin())
  WITH CHECK (owner_id = auth.uid() OR public.is_admin());

-- 4.4 Vendors (ADR-025: base table strictly owner or admin; public reads use public_vendors view)
CREATE POLICY "vendors_select" ON public.vendors
  FOR SELECT USING (
    owner_id = auth.uid()
    OR public.is_admin()
  );
CREATE POLICY "vendors_update" ON public.vendors
  FOR UPDATE USING (owner_id = auth.uid() OR public.is_admin())
  WITH CHECK (owner_id = auth.uid() OR public.is_admin());

-- 4.5 Verification Documents
CREATE POLICY "verification_docs_select" ON public.verification_documents
  FOR SELECT USING (owner_id = auth.uid() OR public.is_admin());
CREATE POLICY "verification_docs_insert" ON public.verification_documents
  FOR INSERT WITH CHECK (
    owner_id = auth.uid()
    AND (
      (company_id IS NOT NULL AND company_id = public.current_company_id())
      OR (vendor_id IS NOT NULL AND vendor_id = public.current_vendor_id())
    )
  );
CREATE POLICY "verification_docs_update_admin" ON public.verification_documents
  FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY "verification_docs_delete" ON public.verification_documents
  FOR DELETE USING ((owner_id = auth.uid() AND status = 'pending') OR public.is_admin());

-- 4.6 Events (ADR-034, ADR-036: S3 owner/admin SELECT; S4 adds masked company view)
CREATE POLICY "events_select" ON public.events
  FOR SELECT USING (
    public.is_admin()
    OR host_id = auth.uid()
  );
CREATE POLICY "events_insert_host" ON public.events
  FOR INSERT WITH CHECK (host_id = auth.uid() AND public.current_user_role() = 'host');
CREATE POLICY "events_update" ON public.events
  FOR UPDATE USING (host_id = auth.uid() OR public.is_admin())
  WITH CHECK (host_id = auth.uid() OR public.is_admin());

-- Native column-level privileges (ADR-034): authenticated can never write status,
-- is_invite_only, award/settlement, cancellation, or deleted_at directly, and has no DELETE.
REVOKE ALL ON TABLE public.events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.events TO authenticated;
GRANT INSERT (
  host_id, category_id, title, description, event_date, event_end_date, start_time,
  division, district, venue_name, address_line, guest_count, budget_min, budget_max, bidding_deadline
) ON TABLE public.events TO authenticated;
GRANT UPDATE (
  category_id, title, description, event_date, event_end_date, start_time,
  division, district, venue_name, address_line, guest_count, budget_min, budget_max, bidding_deadline
) ON TABLE public.events TO authenticated;

-- 4.7 Event Attachments (ADR-034, ADR-036, ADR-041)
CREATE POLICY "event_attachments_select" ON public.event_attachments
  FOR SELECT USING (
    public.is_admin()
    OR EXISTS (SELECT 1 FROM public.events e WHERE e.id = event_attachments.event_id AND e.host_id = auth.uid())
  );
CREATE POLICY "event_attachments_select_company" ON public.event_attachments
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.company_open_events coe WHERE coe.id = event_attachments.event_id)
    OR EXISTS (SELECT 1 FROM public.company_awarded_events cae WHERE cae.id = event_attachments.event_id)
  );
CREATE POLICY "event_attachments_insert" ON public.event_attachments
  FOR INSERT WITH CHECK (
    uploaded_by = auth.uid()
    AND EXISTS (SELECT 1 FROM public.events e WHERE e.id = event_id AND e.host_id = auth.uid())
  );
CREATE POLICY "event_attachments_delete" ON public.event_attachments
  FOR DELETE USING (
    public.is_admin()
    OR (
      uploaded_by = auth.uid()
      AND EXISTS (
        SELECT 1 FROM public.events e
        WHERE e.id = event_attachments.event_id AND e.host_id = auth.uid() AND e.status IN ('draft', 'published')
      )
    )
  );

REVOKE ALL ON TABLE public.event_attachments FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON TABLE public.event_attachments TO authenticated;
GRANT INSERT (event_id, uploaded_by, file_path, file_name, mime_type, file_size_bytes) ON TABLE public.event_attachments TO authenticated;

REVOKE ALL ON TABLE public.event_categories FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.event_categories TO anon, authenticated;

REVOKE ALL ON TABLE public.subscription_usage FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.subscription_usage TO authenticated;

-- 4.8 Event Invitations (SELECT-only for clients; all writes via SECURITY DEFINER RPCs)
CREATE POLICY "event_invitations_select" ON public.event_invitations
  FOR SELECT USING (
    public.is_admin()
    OR invited_by = auth.uid()
    OR company_id = public.current_company_id()
  );

REVOKE ALL ON TABLE public.event_invitations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.event_invitations TO authenticated;

-- 4.9 Bids (Strict Competitive Isolation + Column-Scoped SELECT + RPC-Only Writes, ADR-039)
CREATE POLICY "bids_select" ON public.bids
  FOR SELECT USING (
    public.is_admin()
    OR company_id = public.current_company_id()
    OR EXISTS (SELECT 1 FROM public.events e WHERE e.id = bids.event_id AND e.host_id = auth.uid())
  );

REVOKE ALL ON TABLE public.bids FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, event_id, company_id, proposed_amount, cover_letter, package_details,
  proposed_timeline, valid_until, status, withdrawn_at, accepted_at, created_at, updated_at
) ON TABLE public.bids TO authenticated;

-- 4.10 Vendor Services (S6 D1/D2/D4: column-limited INSERT/UPDATE, no DELETE, RPC-only activation/archive)
CREATE POLICY "vendor_services_select" ON public.vendor_services
  FOR SELECT USING (
    public.is_admin()
    OR vendor_id = public.current_vendor_id()
    OR (
      is_active = true AND deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM public.public_vendors pv WHERE pv.id = vendor_services.vendor_id)
    )
  );
CREATE POLICY "vendor_services_insert" ON public.vendor_services
  FOR INSERT WITH CHECK (
    vendor_id = public.current_vendor_id()
    AND EXISTS (
      SELECT 1 FROM public.vendors v
      WHERE v.id = vendor_services.vendor_id
        AND v.owner_id = auth.uid()
        AND v.deleted_at IS NULL
        AND v.verification_status <> 'suspended'
    )
  );
CREATE POLICY "vendor_services_update" ON public.vendor_services
  FOR UPDATE USING (
    public.is_admin()
    OR (
      vendor_id = public.current_vendor_id()
      AND deleted_at IS NULL
      AND EXISTS (
        SELECT 1 FROM public.vendors v
        WHERE v.id = vendor_services.vendor_id
          AND v.owner_id = auth.uid()
          AND v.deleted_at IS NULL
          AND v.verification_status <> 'suspended'
      )
    )
  )
  WITH CHECK (
    public.is_admin()
    OR (
      vendor_id = public.current_vendor_id()
      AND deleted_at IS NULL
      AND EXISTS (
        SELECT 1 FROM public.vendors v
        WHERE v.id = vendor_services.vendor_id
          AND v.owner_id = auth.uid()
          AND v.deleted_at IS NULL
          AND v.verification_status <> 'suspended'
      )
    )
  );

REVOKE ALL ON TABLE public.vendor_services FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.vendor_services TO anon, authenticated;
GRANT INSERT (
  vendor_id, category_id, title, description, pricing_unit, base_price,
  min_order_qty, max_capacity, inclusions, portfolio_images
) ON TABLE public.vendor_services TO authenticated;
GRANT UPDATE (
  category_id, title, description, pricing_unit, base_price,
  min_order_qty, max_capacity, inclusions, portfolio_images
) ON TABLE public.vendor_services TO authenticated;

-- 4.11 Vendor Availability (S6 D3/D4: base table owner/admin SELECT only; RPC-only writes; public reads via public_vendor_availability)
CREATE POLICY "vendor_availability_select" ON public.vendor_availability
  FOR SELECT USING (
    public.is_admin()
    OR vendor_id = public.current_vendor_id()
  );

REVOKE ALL ON TABLE public.vendor_availability FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.vendor_availability TO authenticated;

-- 4.12 RFQs & Quotations (SELECT-only for clients; all writes via SECURITY DEFINER RPCs per ADR-051)
CREATE POLICY "rfqs_select" ON public.rfqs
  FOR SELECT USING (
    public.is_admin()
    OR company_id = public.current_company_id()
    OR vendor_id = public.current_vendor_id()
  );

REVOKE ALL ON TABLE public.rfqs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.rfqs TO authenticated;

CREATE POLICY "quotations_select" ON public.quotations
  FOR SELECT USING (
    public.is_admin()
    OR vendor_id = public.current_vendor_id()
    OR EXISTS (SELECT 1 FROM public.rfqs r WHERE r.id = quotations.rfq_id AND r.company_id = public.current_company_id())
  );

REVOKE ALL ON TABLE public.quotations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.quotations TO authenticated;

-- 4.13 Bookings (SELECT-only, NO Host access per ADR-052) & Event Tasks (SELECT-only, NO Host access per ADR-056)
CREATE POLICY "bookings_select" ON public.bookings
  FOR SELECT USING (
    public.is_admin()
    OR company_id = public.current_company_id()
    OR vendor_id = public.current_vendor_id()
  );

REVOKE ALL ON TABLE public.bookings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.bookings TO authenticated;

-- S8 D1/D2: No host branch on base event_tasks table; zero client INSERT/UPDATE/DELETE privileges.
-- Hosts read strictly through owner-rights masked views public.host_event_tasks & public.host_event_booking_status.
CREATE POLICY "event_tasks_select" ON public.event_tasks
  FOR SELECT USING (
    public.is_admin()
    OR company_id = public.current_company_id()
    OR (booking_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.bookings bk WHERE bk.id = event_tasks.booking_id AND bk.vendor_id = public.current_vendor_id()))
  );

REVOKE ALL ON TABLE public.event_tasks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.event_tasks TO authenticated;

-- Owner-rights masked views for hosts (SELECT granted to authenticated + service_role; see 0008_s08_tasks_lifecycle.sql)
--   public.host_event_tasks (id, event_id, title, description, due_at, status, display_order, completed_at)
--   public.host_event_booking_status (event_id, vendor_category_id, status, service_date)

-- 4.14 Subscriptions, Plans & Platform Commission Settings (Updated in S10: zero direct client writes)
CREATE POLICY "subscription_plans_select" ON public.subscription_plans
  FOR SELECT USING (is_active = true OR public.is_admin());
REVOKE ALL ON TABLE public.subscription_plans FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.subscription_plans TO anon, authenticated;

CREATE POLICY "subscriptions_select" ON public.subscriptions
  FOR SELECT USING (subscriber_id = auth.uid() OR public.is_admin());
REVOKE ALL ON TABLE public.subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.subscriptions TO authenticated;

CREATE POLICY "subscription_usage_select" ON public.subscription_usage
  FOR SELECT USING (subscriber_id = auth.uid() OR public.is_admin());
REVOKE ALL ON TABLE public.subscription_usage FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.subscription_usage TO authenticated;

ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.platform_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.platform_settings TO service_role;

-- 4.15 Escrow Milestones & Payments (SELECT-only for clients; writes via SECURITY DEFINER RPCs / service_role)
CREATE POLICY "escrow_milestones_select" ON public.escrow_milestones
  FOR SELECT USING (
    public.is_admin()
    OR payer_id = auth.uid()
    OR payee_id = auth.uid()
    OR (
      track = 'host_to_company'
      AND EXISTS (SELECT 1 FROM public.events e WHERE e.id = escrow_milestones.event_id AND e.host_id = auth.uid())
    )
  );

REVOKE ALL ON TABLE public.escrow_milestones FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.escrow_milestones TO authenticated;

CREATE POLICY "payments_select" ON public.payments
  FOR SELECT USING (
    public.is_admin() OR payer_id = auth.uid() OR payee_id = auth.uid()
  );

-- Column-scoped SELECT only (excludes gateway_raw_payload, gateway_session_key, gateway_val_id, failure_reason)
REVOKE ALL ON TABLE public.payments FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id,
  payment_reference,
  payer_id,
  payee_id,
  purpose,
  gateway,
  subscription_id,
  milestone_id,
  amount,
  currency,
  status,
  gateway_trx_id,
  metadata,
  paid_at,
  created_at,
  updated_at
) ON TABLE public.payments TO authenticated;

-- Owner-rights security_barrier ledger helper views (S11b, ADR-080)
REVOKE ALL ON public.my_payment_ledger FROM PUBLIC, anon;
GRANT SELECT ON public.my_payment_ledger TO authenticated, service_role;

REVOKE ALL ON public.my_escrow_milestones_ledger FROM PUBLIC, anon;
GRANT SELECT ON public.my_escrow_milestones_ledger TO authenticated, service_role;

-- S11b RPC privilege summary (0012):
--   Client-callable (authenticated): get_payout_mode, request_milestone_release, approve_milestone_release, admin_log_payout (checks is_admin()), get_receipt
--   Revoked from clients (service_role / internal only): confirm_booking_completed, confirm_event_completed, complete_booking_internal, complete_event_internal, settle_milestone_release, approve_milestone_release_internal, process_auto_approvals

-- 4.16 Reviews & Disputes
CREATE POLICY "reviews_select" ON public.reviews
  FOR SELECT USING (is_public = true OR reviewer_id = auth.uid() OR public.is_admin());
CREATE POLICY "reviews_insert" ON public.reviews
  FOR INSERT WITH CHECK (reviewer_id = auth.uid());
CREATE POLICY "reviews_update" ON public.reviews
  FOR UPDATE USING (
    public.is_admin()
    OR (reviewer_id = auth.uid() AND created_at > now() - interval '48 hours')
  );
CREATE POLICY "reviews_delete" ON public.reviews
  FOR DELETE USING (
    public.is_admin()
    OR (reviewer_id = auth.uid() AND created_at > now() - interval '48 hours')
  );

CREATE POLICY "disputes_select" ON public.disputes
  FOR SELECT USING (
    public.is_admin() OR raised_by = auth.uid() OR against_profile_id = auth.uid()
  );
CREATE POLICY "disputes_insert" ON public.disputes
  FOR INSERT WITH CHECK (raised_by = auth.uid());
CREATE POLICY "disputes_update" ON public.disputes
  FOR UPDATE USING (
    public.is_admin() OR raised_by = auth.uid() OR against_profile_id = auth.uid()
  );

-- 4.17 Chat (Conversations, Participants, Messages) & Notifications (S9, ADR-061)
-- Zero client INSERT / UPDATE / DELETE privileges or policies; all writes use SECURITY DEFINER RPCs/triggers.
-- SELECT on notifications is column-scoped (omits email_attempts, email_last_error, emailed_at, email_claimed_at).
CREATE POLICY "conversations_select" ON public.conversations
  FOR SELECT USING (public.is_admin() OR public.is_conversation_participant(id));

CREATE POLICY "conversation_participants_select" ON public.conversation_participants
  FOR SELECT USING (public.is_admin() OR public.is_conversation_participant(conversation_id));

CREATE POLICY "messages_select" ON public.messages
  FOR SELECT USING (public.is_admin() OR public.is_conversation_participant(conversation_id));

CREATE POLICY "notifications_select_own" ON public.notifications
  FOR SELECT USING (recipient_id = auth.uid() OR public.is_admin());

-- 4.18 Audit Logs & Rate Limit Buckets
CREATE POLICY "audit_logs_select_admin" ON public.audit_logs
  FOR SELECT USING (public.is_admin());

-- rate_limit_buckets intentionally has NO permissive client policies;
-- accessed strictly via SECURITY DEFINER RPC check_rate_limit() or service role.

-- ============================================================================
-- 5. SUPABASE STORAGE BUCKETS & POLICIES (6 Canonical Buckets)
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('avatars', 'avatars', true, 1048576, ARRAY['image/webp', 'image/jpeg', 'image/png']),
  ('portfolio-media', 'portfolio-media', true, 2097152, ARRAY['image/webp', 'image/jpeg', 'image/png']),
  ('event-attachments', 'event-attachments', false, 5242880, ARRAY['image/webp', 'image/jpeg', 'image/png', 'application/pdf']),
  ('verification-docs', 'verification-docs', false, 5242880, ARRAY['image/webp', 'image/jpeg', 'image/png', 'application/pdf']),
  ('chat-attachments', 'chat-attachments', false, 3145728, ARRAY['image/webp', 'image/jpeg', 'image/png', 'application/pdf']),
  ('dispute-evidence', 'dispute-evidence', false, 5242880, ARRAY['image/webp', 'image/jpeg', 'image/png', 'application/pdf'])
ON CONFLICT (id) DO NOTHING;

-- Public Read for avatars & portfolio-media (ADR-028)
CREATE POLICY "storage_public_read_avatars_portfolio" ON storage.objects
  FOR SELECT USING (bucket_id IN ('avatars', 'portfolio-media'));

CREATE POLICY "storage_avatars_insert" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'avatars'
    AND auth.uid() IS NOT NULL
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY "storage_portfolio_media_insert" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'portfolio-media'
    AND public.current_user_role() IN ('company', 'vendor')
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY "storage_owner_delete_avatars_portfolio" ON storage.objects
  FOR DELETE USING (
    bucket_id IN ('avatars', 'portfolio-media')
    AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin())
  );

-- Private: event-attachments (owner folder[1] + admin + verified company via company_open_events)
CREATE POLICY "storage_event_attachments_read" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'event-attachments'
    AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin())
  );

CREATE POLICY "storage_event_attachments_read_company" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'event-attachments'
    AND (storage.foldername(name))[2] IS NOT NULL
    AND (
      EXISTS (
        SELECT 1 FROM public.company_open_events coe
        WHERE coe.id::text = lower((storage.foldername(name))[2])
      )
      OR EXISTS (
        SELECT 1 FROM public.company_awarded_events cae
        WHERE cae.id::text = lower((storage.foldername(name))[2])
      )
    )
  );

CREATE POLICY "storage_event_attachments_write" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'event-attachments'
    AND public.current_user_role() = 'host'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY "storage_event_attachments_delete" ON storage.objects
  FOR DELETE USING (
    bucket_id = 'event-attachments'
    AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin())
  );

-- Strictly Private: verification-docs (owner folder[1] and admin read; company/vendor insert; admin-only delete per ADR-028)
CREATE POLICY "storage_verification_docs_read" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'verification-docs'
    AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin())
  );

CREATE POLICY "storage_verification_docs_insert" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'verification-docs'
    AND public.current_user_role() IN ('company', 'vendor')
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY "storage_verification_docs_delete_admin" ON storage.objects
  FOR DELETE USING (
    bucket_id = 'verification-docs'
    AND public.is_admin()
  );

-- Strictly Private: chat-attachments (3 MB, WebP/JPEG/PNG/PDF; folder[1] = conversation_id, folder[2] = sender_id)
CREATE POLICY "storage_chat_attachments_read" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'chat-attachments'
    AND (
      public.is_admin()
      OR (
        (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND public.is_conversation_participant(((storage.foldername(name))[1])::uuid)
      )
    )
  );

CREATE POLICY "storage_chat_attachments_write" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'chat-attachments'
    AND (storage.foldername(name))[2] = auth.uid()::text
    AND (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND public.is_conversation_participant(((storage.foldername(name))[1])::uuid)
    AND EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = ((storage.foldername(name))[1])::uuid
        AND c.is_locked = false
    )
  );

CREATE POLICY "storage_chat_attachments_delete_admin" ON storage.objects
  FOR DELETE USING (
    bucket_id = 'chat-attachments'
    AND public.is_admin()
  );

-- Strictly Private: dispute-evidence (folder[1] = dispute_id, folder[2] = uploader_id)
CREATE POLICY "storage_dispute_evidence_read" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'dispute-evidence'
    AND (
      public.is_admin()
      OR EXISTS (
        SELECT 1 FROM public.disputes d
        WHERE d.id = ((storage.foldername(name))[1])::uuid
          AND (d.raised_by = auth.uid() OR d.against_profile_id = auth.uid())
      )
    )
  );

CREATE POLICY "storage_dispute_evidence_write" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'dispute-evidence'
    AND (storage.foldername(name))[2] = auth.uid()::text
    AND EXISTS (
      SELECT 1 FROM public.disputes d
      WHERE d.id = ((storage.foldername(name))[1])::uuid
        AND (d.raised_by = auth.uid() OR d.against_profile_id = auth.uid())
    )
  );

-- ============================================================================
-- 8. SLICE S11c: PROVIDER STRIKES, ADMIN STRIKE REVIEW & CANCELLATION RPCs
-- ============================================================================

-- provider_strikes: RLS enabled, ZERO client privileges (service_role only).
-- ALTER TABLE public.provider_strikes ENABLE ROW LEVEL SECURITY;
-- REVOKE ALL ON TABLE public.provider_strikes FROM PUBLIC, anon, authenticated;
-- GRANT ALL ON TABLE public.provider_strikes TO service_role;

-- admin_strike_review (security_barrier owner-rights view, WHERE public.is_admin())
-- REVOKE ALL ON public.admin_strike_review FROM PUBLIC, anon;
-- GRANT SELECT ON public.admin_strike_review TO authenticated, service_role;

-- S11c RPC execute grants summary:
--   authenticated + service_role: get_refund_mode(), cancellation_refund_pct(int, boolean, boolean)
--   authenticated only: preview_cancellation(text, uuid), cancel_event(uuid, text, text),
--     company_withdraw_from_event(uuid, text, text), cancel_booking(uuid, text, text),
--     admin_log_refund(uuid, text, text) [is_admin() enforced inside]
--   service_role only: settle_pending_refunds(int) and all internal _* helpers
