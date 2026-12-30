-- ============================================================================
-- PlanKori — Canonical PostgreSQL Database Schema (Supabase)
-- Version: 1.0.0 (MVP Baseline)
-- Target: PostgreSQL 15+ (Supabase Free Tier)
-- Notes:
--   1. Execute this file FIRST, then execute docs/sql/rls_policies.sql.
--   2. All money amounts are stored in BDT as NUMERIC(12, 2).
--   3. All timestamps are TIMESTAMPTZ (UTC stored, Asia/Dhaka displayed).
-- ============================================================================

-- Extensions
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- ============================================================================
-- 1. ENUMERATED TYPES (25 Canonical Enums)
-- ============================================================================

CREATE TYPE public.user_role AS ENUM ('host', 'company', 'vendor', 'admin');

CREATE TYPE public.verification_status AS ENUM (
  'unsubmitted',
  'pending',
  'under_review',
  'verified',
  'rejected',
  'suspended'
);

CREATE TYPE public.event_status AS ENUM (
  'draft',
  'published',
  'bidding_closed',
  'awarded',
  'in_progress',
  'completed',
  'cancelled',
  'expired',
  'disputed'
);

CREATE TYPE public.invitation_status AS ENUM (
  'pending',
  'viewed',
  'responded',
  'declined',
  'expired'
);

CREATE TYPE public.bid_status AS ENUM (
  'submitted',
  'shortlisted',
  'accepted',
  'rejected',
  'withdrawn',
  'expired'
);

CREATE TYPE public.rfq_status AS ENUM (
  'draft',
  'sent',
  'quoted',
  'negotiating',
  'accepted',
  'declined',
  'cancelled',
  'expired'
);

CREATE TYPE public.quotation_status AS ENUM (
  'submitted',
  'countered_by_company',
  'revised_by_vendor',
  'accepted',
  'rejected',
  'withdrawn',
  'expired'
);

CREATE TYPE public.booking_status AS ENUM (
  'pending_advance',
  'confirmed',
  'in_delivery',
  'delivered',
  'completed',
  'cancelled',
  'disputed'
);

CREATE TYPE public.task_status AS ENUM (
  'todo',
  'in_progress',
  'blocked',
  'done',
  'cancelled'
);

CREATE TYPE public.availability_status AS ENUM (
  'available',
  'tentative',
  'booked',
  'blocked'
);

CREATE TYPE public.pricing_unit AS ENUM (
  'per_event',
  'per_day',
  'per_plate',
  'per_hour',
  'custom'
);

CREATE TYPE public.plan_tier AS ENUM ('free', 'basic', 'premium');

CREATE TYPE public.billing_cycle AS ENUM ('monthly', 'annual');

CREATE TYPE public.subscription_status AS ENUM (
  'trialing',
  'active',
  'past_due',
  'expired',
  'cancelled'
);

CREATE TYPE public.payment_gateway AS ENUM ('sslcommerz', 'bkash', 'manual_bank');

CREATE TYPE public.payment_purpose AS ENUM (
  'subscription',
  'host_escrow',
  'vendor_escrow',
  'refund',
  'payout'
);

CREATE TYPE public.payment_status AS ENUM (
  'initiated',
  'processing',
  'succeeded',
  'failed',
  'cancelled',
  'refunded'
);

CREATE TYPE public.escrow_track AS ENUM ('host_to_company', 'company_to_vendor');

CREATE TYPE public.milestone_type AS ENUM ('advance', 'milestone', 'final');

CREATE TYPE public.milestone_status AS ENUM (
  'pending',
  'funded',
  'release_requested',
  'approved_for_release',
  'released',
  'disputed',
  'refunded',
  'cancelled'
);

CREATE TYPE public.dispute_status AS ENUM (
  'open',
  'awaiting_response',
  'under_review',
  'resolved_refund_payer',
  'resolved_release_payee',
  'resolved_split',
  'closed_cancelled'
);

CREATE TYPE public.dispute_reason AS ENUM (
  'non_delivery',
  'quality_mismatch',
  'late_delivery',
  'payment_release_delay',
  'cancellation_disagreement',
  'other'
);

CREATE TYPE public.conversation_type AS ENUM (
  'host_company',
  'company_vendor',
  'dispute_mediation'
);

CREATE TYPE public.notification_type AS ENUM (
  'event_invited',
  'invitation_declined',
  'bid_received',
  'bid_withdrawn',
  'bid_shortlisted',
  'bid_accepted',
  'bid_rejected',
  'event_cancelled',
  'event_completed',
  'rfq_received',
  'rfq_updated',
  'quotation_received',
  'quotation_updated',
  'booking_created',
  'booking_confirmed',
  'booking_delivered',
  'booking_completed',
  'booking_cancelled',
  'milestone_funded',
  'milestone_release_requested',
  'milestone_release_approved',
  'milestone_released',
  'payment_refund_pending',
  'chat_message',
  'subscription_expiring',
  'verification_updated',
  'dispute_opened',
  'dispute_resolved',
  'review_received'
);

CREATE TYPE public.document_type AS ENUM (
  'nid_front',
  'nid_back',
  'trade_license',
  'tin_certificate',
  'portfolio_proof',
  'other'
);

-- ============================================================================
-- 2. UTILITY TRIGGER FUNCTION (updated_at)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ============================================================================
-- 3. CORE TABLES (29 Canonical Tables, Topologically Ordered)
-- ============================================================================

-- 3.1 Lookup Categories (Defined first so vendors/events can reference them)
CREATE TABLE public.event_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name_en text NOT NULL,
  name_bn text NOT NULL,
  description_en text,
  icon_name text DEFAULT 'calendar',
  display_order int NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.vendor_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name_en text NOT NULL,
  name_bn text NOT NULL,
  description_en text,
  icon_name text DEFAULT 'briefcase',
  display_order int NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 3.2 Profiles (1:1 with auth.users)
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.user_role NOT NULL DEFAULT 'host',
  full_name text NOT NULL,
  email text NOT NULL,
  phone text,
  avatar_url text,
  preferred_locale text NOT NULL DEFAULT 'en' CHECK (preferred_locale IN ('en', 'bn')),
  division text,
  district text,
  is_active boolean NOT NULL DEFAULT true,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3.3 Companies (1:1 with company profiles)
CREATE TABLE public.companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  company_name text NOT NULL,
  slug text NOT NULL UNIQUE,
  tagline text,
  description text,
  logo_url text,
  cover_url text,
  established_year int CHECK (established_year IS NULL OR (established_year >= 1971 AND established_year <= 2100)),
  team_size int CHECK (team_size IS NULL OR team_size > 0),
  division text,
  district text,
  address text,
  service_areas text[] NOT NULL DEFAULT '{}',
  portfolio_images text[] NOT NULL DEFAULT '{}',
  trade_license_no text,
  tin_no text,
  verification_status public.verification_status NOT NULL DEFAULT 'unsubmitted',
  verified_at timestamptz,
  verified_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  rejection_reason text,
  is_featured boolean NOT NULL DEFAULT false,
  avg_rating numeric(3, 2) NOT NULL DEFAULT 0.00 CHECK (avg_rating >= 0 AND avg_rating <= 5),
  review_count int NOT NULL DEFAULT 0 CHECK (review_count >= 0),
  completed_events_count int NOT NULL DEFAULT 0 CHECK (completed_events_count >= 0),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3.4 Vendors (1:1 with vendor profiles)
CREATE TABLE public.vendors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  business_name text NOT NULL,
  slug text NOT NULL UNIQUE,
  primary_category_id uuid REFERENCES public.vendor_categories(id) ON DELETE SET NULL,
  tagline text,
  description text,
  logo_url text,
  cover_url text,
  division text,
  district text,
  address text,
  service_areas text[] NOT NULL DEFAULT '{}',
  nid_or_trade_license_no text,
  tin_no text,
  verification_status public.verification_status NOT NULL DEFAULT 'unsubmitted',
  verified_at timestamptz,
  verified_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  rejection_reason text,
  is_featured boolean NOT NULL DEFAULT false,
  avg_rating numeric(3, 2) NOT NULL DEFAULT 0.00 CHECK (avg_rating >= 0 AND avg_rating <= 5),
  review_count int NOT NULL DEFAULT 0 CHECK (review_count >= 0),
  completed_bookings_count int NOT NULL DEFAULT 0 CHECK (completed_bookings_count >= 0),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3.5 Verification Documents
CREATE TABLE public.verification_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE,
  vendor_id uuid REFERENCES public.vendors(id) ON DELETE CASCADE,
  doc_type public.document_type NOT NULL,
  file_path text NOT NULL,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  file_size_bytes int NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 5242880),
  status public.verification_status NOT NULL DEFAULT 'pending',
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  rejection_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_verif_doc_single_entity CHECK (
    (company_id IS NOT NULL)::int + (vendor_id IS NOT NULL)::int = 1
  )
);

-- 3.6 Events, Attachments & Direct Invitations
CREATE TABLE public.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES public.event_categories(id),
  title text NOT NULL,
  description text NOT NULL,
  event_date date NOT NULL,
  event_end_date date,
  start_time time,
  division text NOT NULL,
  district text NOT NULL,
  venue_name text,
  address_line text,
  guest_count int NOT NULL CHECK (guest_count > 0),
  budget_min numeric(12, 2) NOT NULL CHECK (budget_min >= 0),
  budget_max numeric(12, 2) NOT NULL CHECK (budget_max >= budget_min),
  bidding_deadline timestamptz NOT NULL,
  is_invite_only boolean NOT NULL DEFAULT false,
  status public.event_status NOT NULL DEFAULT 'draft',
  winning_bid_id uuid, -- Deferred FK added after bids table creation
  awarded_company_id uuid REFERENCES public.companies(id) ON DELETE SET NULL,
  agreed_total_amount numeric(12, 2) CHECK (agreed_total_amount IS NULL OR agreed_total_amount > 0),
  cancellation_reason text,
  cancelled_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  cancelled_at timestamptz,
  ready_for_completion_at timestamptz,
  completed_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_event_end_date CHECK (event_end_date IS NULL OR event_end_date >= event_date)
);

CREATE TABLE public.event_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  uploaded_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  file_path text NOT NULL,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  file_size_bytes int NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 5242880),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.event_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  invited_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  message text CHECK (message IS NULL OR char_length(message) <= 500),
  status public.invitation_status NOT NULL DEFAULT 'pending',
  decline_reason text CHECK (decline_reason IS NULL OR char_length(decline_reason) <= 300),
  responded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, company_id)
);

-- 3.7 Bids
CREATE TABLE public.bids (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  proposed_amount numeric(12, 2) NOT NULL CHECK (proposed_amount > 0),
  cover_letter text NOT NULL CHECK (char_length(cover_letter) BETWEEN 50 AND 3000),
  package_details jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    jsonb_typeof(package_details) = 'array'
    AND jsonb_array_length(package_details) BETWEEN 1 AND 30
    AND char_length(package_details::text) <= 20000
  ),
  proposed_timeline jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    jsonb_typeof(proposed_timeline) = 'array'
    AND jsonb_array_length(proposed_timeline) BETWEEN 0 AND 15
    AND char_length(proposed_timeline::text) <= 20000
  ),
  valid_until timestamptz NOT NULL,
  status public.bid_status NOT NULL DEFAULT 'submitted',
  host_notes text,
  withdrawn_at timestamptz,
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, company_id)
);

ALTER TABLE public.events
  ADD CONSTRAINT fk_events_winning_bid
  FOREIGN KEY (winning_bid_id) REFERENCES public.bids(id) ON DELETE SET NULL;

-- 3.8 Vendor Services & Availability
CREATE TABLE public.vendor_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES public.vendor_categories(id),
  title text NOT NULL,
  description text NOT NULL,
  pricing_unit public.pricing_unit NOT NULL DEFAULT 'per_event',
  base_price numeric(12, 2) NOT NULL,
  min_order_qty int NOT NULL DEFAULT 1,
  max_capacity int,
  inclusions text[] NOT NULL DEFAULT '{}',
  portfolio_images text[] NOT NULL DEFAULT '{}',
  is_active boolean NOT NULL DEFAULT false,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_vendor_services_title_len
    CHECK (char_length(btrim(title)) BETWEEN 3 AND 120),
  CONSTRAINT chk_vendor_services_desc_len
    CHECK (char_length(btrim(description)) BETWEEN 20 AND 3000),
  CONSTRAINT chk_vendor_services_base_price
    CHECK (base_price >= 0 AND base_price <= 99999999.99),
  CONSTRAINT chk_vendor_services_min_order_qty
    CHECK (min_order_qty > 0),
  CONSTRAINT chk_vendor_services_max_capacity
    CHECK (max_capacity IS NULL OR max_capacity >= min_order_qty),
  CONSTRAINT chk_vendor_services_inclusions_len
    CHECK (coalesce(array_length(inclusions, 1), 0) <= 20)
);

CREATE TABLE public.vendor_availability (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  available_date date NOT NULL,
  status public.availability_status NOT NULL DEFAULT 'available',
  booking_id uuid, -- Deferred FK added after bookings creation
  note text CHECK (note IS NULL OR char_length(note) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (vendor_id, available_date)
);

-- 3.9 RFQs, Quotations, Bookings & Tasks
CREATE SEQUENCE public.booking_ref_seq START 1;
REVOKE ALL ON SEQUENCE public.booking_ref_seq FROM PUBLIC, anon, authenticated;

CREATE TABLE public.rfqs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  vendor_service_id uuid REFERENCES public.vendor_services(id) ON DELETE SET NULL,
  category_id uuid NOT NULL REFERENCES public.vendor_categories(id),
  title text NOT NULL CHECK (char_length(title) BETWEEN 5 AND 120),
  requirements_description text NOT NULL CHECK (char_length(requirements_description) BETWEEN 20 AND 3000),
  service_date date NOT NULL,
  guest_or_unit_count int NOT NULL CHECK (guest_or_unit_count BETWEEN 1 AND 100000),
  target_budget numeric(12, 2) CHECK (target_budget IS NULL OR (target_budget > 0 AND target_budget <= 9999999999.99)),
  delivery_location text NOT NULL CHECK (char_length(delivery_location) BETWEEN 5 AND 300),
  response_deadline timestamptz NOT NULL,
  status public.rfq_status NOT NULL DEFAULT 'sent',
  decline_reason text CHECK (decline_reason IS NULL OR char_length(decline_reason) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.quotations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rfq_id uuid NOT NULL UNIQUE REFERENCES public.rfqs(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  quoted_amount numeric(12, 2) NOT NULL CHECK (quoted_amount > 0 AND quoted_amount <= 9999999999.99),
  line_items jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    jsonb_typeof(line_items) = 'array'
    AND jsonb_array_length(line_items) BETWEEN 1 AND 30
    AND char_length(line_items::text) <= 20000
  ),
  inclusions text CHECK (inclusions IS NULL OR char_length(inclusions) <= 2000),
  exclusions text CHECK (exclusions IS NULL OR char_length(exclusions) <= 2000),
  terms_and_conditions text CHECK (terms_and_conditions IS NULL OR char_length(terms_and_conditions) <= 3000),
  revision_number int NOT NULL DEFAULT 1 CHECK (revision_number >= 1 AND revision_number <= 5),
  negotiation_history jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    jsonb_typeof(negotiation_history) = 'array'
    AND jsonb_array_length(negotiation_history) <= 40
    AND char_length(negotiation_history::text) <= 20000
  ),
  valid_until timestamptz NOT NULL,
  status public.quotation_status NOT NULL DEFAULT 'submitted',
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_reference text NOT NULL UNIQUE,
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE RESTRICT,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE RESTRICT,
  rfq_id uuid NOT NULL UNIQUE REFERENCES public.rfqs(id) ON DELETE RESTRICT,
  quotation_id uuid NOT NULL UNIQUE REFERENCES public.quotations(id) ON DELETE RESTRICT,
  vendor_service_id uuid REFERENCES public.vendor_services(id) ON DELETE SET NULL,
  service_date date NOT NULL,
  service_end_date date,
  agreed_amount numeric(12, 2) NOT NULL CHECK (agreed_amount > 0),
  commission_rate_pct numeric(5, 2) NOT NULL CHECK (commission_rate_pct >= 0 AND commission_rate_pct <= 100),
  delivery_address text NOT NULL,
  special_instructions text,
  delivery_note text CHECK (delivery_note IS NULL OR char_length(delivery_note) <= 1000),
  status public.booking_status NOT NULL DEFAULT 'pending_advance',
  confirmed_at timestamptz,
  delivered_at timestamptz,
  completed_at timestamptz,
  cancellation_reason text,
  cancelled_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_booking_end_date CHECK (service_end_date IS NULL OR service_end_date >= service_date)
);

ALTER TABLE public.vendor_availability
  ADD CONSTRAINT fk_vendor_avail_booking
  FOREIGN KEY (booking_id) REFERENCES public.bookings(id) ON DELETE SET NULL;

CREATE TABLE public.event_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  booking_id uuid REFERENCES public.bookings(id) ON DELETE SET NULL,
  assigned_to_profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 150),
  description text CHECK (description IS NULL OR char_length(description) <= 1000),
  due_at timestamptz,
  status public.task_status NOT NULL DEFAULT 'todo',
  is_visible_to_host boolean NOT NULL DEFAULT true,
  display_order int NOT NULL DEFAULT 0,
  completed_at timestamptz,
  completed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3.10 Subscriptions & Monthly Quotas
CREATE TABLE public.subscription_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  target_role public.user_role NOT NULL CHECK (target_role IN ('host', 'company', 'vendor')),
  tier public.plan_tier NOT NULL,
  name_en text NOT NULL,
  name_bn text NOT NULL,
  price_monthly_bdt numeric(12, 2) NOT NULL CHECK (price_monthly_bdt >= 0),
  price_annual_bdt numeric(12, 2) NOT NULL CHECK (price_annual_bdt >= 0),
  can_transact boolean NOT NULL DEFAULT false,
  max_events_lifetime int CHECK (max_events_lifetime IS NULL OR max_events_lifetime >= 0),
  max_events_per_month int CHECK (max_events_per_month IS NULL OR max_events_per_month >= 0),
  max_invites_per_event int CHECK (max_invites_per_event IS NULL OR max_invites_per_event >= 0),
  max_bids_per_month int CHECK (max_bids_per_month IS NULL OR max_bids_per_month >= 0),
  max_rfqs_per_month int CHECK (max_rfqs_per_month IS NULL OR max_rfqs_per_month >= 0),
  max_quotations_per_month int CHECK (max_quotations_per_month IS NULL OR max_quotations_per_month >= 0),
  max_active_services int CHECK (max_active_services IS NULL OR max_active_services >= 0),
  max_portfolio_images int NOT NULL DEFAULT 4 CHECK (max_portfolio_images >= 0),
  commission_rate_pct numeric(5, 2) NOT NULL DEFAULT 0.00 CHECK (commission_rate_pct >= 0 AND commission_rate_pct <= 100), -- DEPRECATED in S10 (commission sourced from platform_settings)
  is_featured_eligible boolean NOT NULL DEFAULT false,
  has_analytics_access boolean NOT NULL DEFAULT false,
  has_priority_badge boolean NOT NULL DEFAULT false,
  features_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscriber_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL REFERENCES public.subscription_plans(id),
  billing_cycle public.billing_cycle NOT NULL DEFAULT 'monthly',
  status public.subscription_status NOT NULL DEFAULT 'active',
  current_period_start timestamptz NOT NULL DEFAULT now(),
  current_period_end timestamptz NOT NULL,
  grace_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  scheduled_downgrade_plan_id uuid REFERENCES public.subscription_plans(id),
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- At most one active/trialing/past_due subscription per user at a time
CREATE UNIQUE INDEX idx_subscriptions_one_current_per_user
  ON public.subscriptions (subscriber_id)
  WHERE status IN ('trialing', 'active', 'past_due');

CREATE TABLE public.subscription_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscriber_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  period_month date NOT NULL,
  events_posted_count int NOT NULL DEFAULT 0 CHECK (events_posted_count >= 0),
  bids_submitted_count int NOT NULL DEFAULT 0 CHECK (bids_submitted_count >= 0),
  rfqs_sent_count int NOT NULL DEFAULT 0 CHECK (rfqs_sent_count >= 0),
  quotations_submitted_count int NOT NULL DEFAULT 0 CHECK (quotations_submitted_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (subscriber_id, period_month)
);

-- 3.11 Two-Track Escrow Milestones & Payments
CREATE TABLE public.escrow_milestones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  track public.escrow_track NOT NULL,
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE RESTRICT,
  bid_id uuid REFERENCES public.bids(id) ON DELETE RESTRICT,
  booking_id uuid REFERENCES public.bookings(id) ON DELETE RESTRICT,
  payer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  payee_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  milestone_type public.milestone_type NOT NULL,
  title text NOT NULL,
  sequence_order int NOT NULL CHECK (sequence_order BETWEEN 1 AND 10),
  percentage numeric(5, 2) NOT NULL CHECK (percentage > 0 AND percentage <= 100),
  gross_amount numeric(12, 2) NOT NULL CHECK (gross_amount > 0),
  commission_rate_pct numeric(5, 2) NOT NULL CHECK (commission_rate_pct >= 0 AND commission_rate_pct <= 100),
  commission_amount numeric(12, 2) NOT NULL CHECK (commission_amount >= 0),
  net_payout_amount numeric(12, 2) NOT NULL CHECK (net_payout_amount >= 0),
  due_date date NOT NULL,
  status public.milestone_status NOT NULL DEFAULT 'pending',
  funded_at timestamptz,
  funded_payment_id uuid REFERENCES public.payments(id) ON DELETE RESTRICT,
  release_requested_at timestamptz,
  release_requested_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  release_note text CHECK (release_note IS NULL OR char_length(release_note) <= 500),
  auto_approve_after timestamptz,
  approved_at timestamptz,
  approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  auto_approved boolean NOT NULL DEFAULT false,
  released_at timestamptz,
  payout_payment_id uuid REFERENCES public.payments(id) ON DELETE RESTRICT,
  refunded_amount numeric(12, 2) NOT NULL DEFAULT 0.00 CHECK (refunded_amount >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_milestone_amounts CHECK (gross_amount = commission_amount + net_payout_amount),
  CONSTRAINT chk_milestone_track_refs CHECK (
    (track = 'host_to_company' AND bid_id IS NOT NULL AND booking_id IS NULL)
    OR
    (track = 'company_to_vendor' AND booking_id IS NOT NULL)
  )
);

CREATE TABLE public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_reference text NOT NULL UNIQUE CHECK (char_length(payment_reference) BETWEEN 5 AND 30),
  payer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  payee_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  purpose public.payment_purpose NOT NULL,
  gateway public.payment_gateway NOT NULL,
  subscription_id uuid REFERENCES public.subscriptions(id) ON DELETE RESTRICT,
  milestone_id uuid REFERENCES public.escrow_milestones(id) ON DELETE RESTRICT,
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL DEFAULT 'BDT' CHECK (currency = 'BDT'),
  status public.payment_status NOT NULL DEFAULT 'initiated',
  gateway_session_key text,
  gateway_trx_id text,
  gateway_val_id text,
  gateway_raw_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  paid_at timestamptz,
  failure_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX idx_payments_gateway_trx_unique
  ON public.payments (gateway, gateway_trx_id)
  WHERE gateway_trx_id IS NOT NULL;
CREATE UNIQUE INDEX idx_payments_milestone_live_unique
  ON public.payments (milestone_id)
  WHERE purpose IN ('host_escrow', 'vendor_escrow')
    AND status IN ('initiated', 'processing')
    AND milestone_id IS NOT NULL;
CREATE UNIQUE INDEX idx_payments_subscription_live_unique
  ON public.payments (payer_id)
  WHERE purpose = 'subscription' AND status IN ('initiated', 'processing');
CREATE UNIQUE INDEX idx_payments_milestone_payout_unique
  ON public.payments (milestone_id)
  WHERE purpose = 'payout';

-- 3.12 Reviews & Disputes
CREATE TABLE public.reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  booking_id uuid REFERENCES public.bookings(id) ON DELETE CASCADE,
  reviewer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reviewee_profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reviewee_company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE,
  reviewee_vendor_id uuid REFERENCES public.vendors(id) ON DELETE CASCADE,
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  communication_rating smallint CHECK (communication_rating IS NULL OR communication_rating BETWEEN 1 AND 5),
  quality_rating smallint CHECK (quality_rating IS NULL OR quality_rating BETWEEN 1 AND 5),
  value_rating smallint CHECK (value_rating IS NULL OR value_rating BETWEEN 1 AND 5),
  comment text,
  is_public boolean NOT NULL DEFAULT true,
  flagged_for_moderation boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_no_self_review CHECK (reviewer_id <> reviewee_profile_id)
);

CREATE UNIQUE INDEX idx_reviews_unique_per_event
  ON public.reviews (event_id, reviewer_id, reviewee_profile_id)
  WHERE booking_id IS NULL;

CREATE UNIQUE INDEX idx_reviews_unique_per_booking
  ON public.reviews (booking_id, reviewer_id, reviewee_profile_id)
  WHERE booking_id IS NOT NULL;

CREATE TABLE public.disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dispute_reference text NOT NULL UNIQUE,
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE RESTRICT,
  booking_id uuid REFERENCES public.bookings(id) ON DELETE RESTRICT,
  milestone_id uuid REFERENCES public.escrow_milestones(id) ON DELETE RESTRICT,
  raised_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  against_profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  reason_category public.dispute_reason NOT NULL,
  description text NOT NULL,
  evidence_paths text[] NOT NULL DEFAULT '{}',
  counterparty_response text,
  counterparty_evidence_paths text[] NOT NULL DEFAULT '{}',
  status public.dispute_status NOT NULL DEFAULT 'open',
  assigned_admin_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  resolution_notes text,
  payer_refund_amount numeric(12, 2) NOT NULL DEFAULT 0.00 CHECK (payer_refund_amount >= 0),
  payee_release_amount numeric(12, 2) NOT NULL DEFAULT 0.00 CHECK (payee_release_amount >= 0),
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_dispute_different_parties CHECK (raised_by <> against_profile_id)
);

-- 3.13 Chat & Notifications (Updated in S9 per D1-D6, ADR-061..ADR-065)
CREATE TABLE public.conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type public.conversation_type NOT NULL,
  event_id uuid REFERENCES public.events(id) ON DELETE CASCADE,
  company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE,
  rfq_id uuid REFERENCES public.rfqs(id) ON DELETE CASCADE,
  booking_id uuid REFERENCES public.bookings(id) ON DELETE CASCADE,
  dispute_id uuid, -- Plain nullable uuid until S12 adds FK to disputes
  title text,
  last_message_at timestamptz,
  is_locked boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_conversations_type_refs CHECK (
    (type = 'host_company' AND event_id IS NOT NULL AND company_id IS NOT NULL AND rfq_id IS NULL AND booking_id IS NULL AND dispute_id IS NULL)
    OR (type = 'company_vendor' AND rfq_id IS NOT NULL AND dispute_id IS NULL)
    OR (type = 'dispute_mediation' AND dispute_id IS NOT NULL)
  )
);

CREATE TABLE public.conversation_participants (
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  last_read_at timestamptz,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, profile_id)
);

CREATE TABLE public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  sender_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  body text NOT NULL,
  attachment_path text,
  attachment_name text,
  is_system_message boolean NOT NULL DEFAULT false,
  is_redacted boolean NOT NULL DEFAULT false,
  system_key text,
  system_params jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_messages_body_or_attachment CHECK (
    (is_system_message = true AND char_length(body) BETWEEN 1 AND 2000)
    OR (is_system_message = false AND (char_length(btrim(body)) BETWEEN 1 AND 2000 OR (attachment_path IS NOT NULL AND char_length(body) <= 2000)))
  ),
  CONSTRAINT chk_messages_attachment_name_len CHECK (attachment_name IS NULL OR char_length(attachment_name) <= 120),
  CONSTRAINT chk_messages_system_sender CHECK (NOT is_system_message OR sender_id IS NULL)
);

CREATE TABLE public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  type public.notification_type NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  params jsonb NOT NULL DEFAULT '{}'::jsonb,
  action_url text,
  entity_type text,
  entity_id uuid,
  is_read boolean NOT NULL DEFAULT false,
  read_at timestamptz,
  email_required boolean NOT NULL DEFAULT false,
  email_sent boolean NOT NULL DEFAULT false,
  email_attempts int NOT NULL DEFAULT 0 CHECK (email_attempts >= 0),
  email_last_error text,
  emailed_at timestamptz,
  email_claimed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_notifications_action_url CHECK (
    action_url IS NULL
    OR (action_url ~ '^/([^/]|$)' AND action_url !~ '[\r\n\\]' AND action_url !~* '://')
  )
);

-- 3.14 Audit Logs & Zero-Cost Rate Limiting
CREATE TABLE public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role text,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  old_values jsonb,
  new_values jsonb,
  ip_address inet,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.rate_limit_buckets (
  key text PRIMARY KEY,
  tokens int NOT NULL,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================================
-- 4. PERFORMANCE & SEARCH INDEXES
-- ============================================================================

CREATE UNIQUE INDEX idx_companies_slug_lower ON public.companies (lower(slug));
CREATE UNIQUE INDEX idx_vendors_slug_lower ON public.vendors (lower(slug));

CREATE INDEX idx_companies_search ON public.companies (verification_status, is_featured DESC, avg_rating DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_companies_name_trgm ON public.companies USING gin (company_name gin_trgm_ops);
CREATE INDEX idx_companies_division ON public.companies (division, district) WHERE deleted_at IS NULL;

CREATE INDEX idx_vendors_search ON public.vendors (verification_status, primary_category_id, is_featured DESC, avg_rating DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_vendors_name_trgm ON public.vendors USING gin (business_name gin_trgm_ops);
CREATE INDEX idx_vendors_division ON public.vendors (division, district) WHERE deleted_at IS NULL;

CREATE INDEX idx_events_job_board ON public.events (status, division, category_id, event_date) WHERE deleted_at IS NULL;
CREATE INDEX idx_events_host ON public.events (host_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_events_title_trgm ON public.events USING gin (title gin_trgm_ops);

CREATE INDEX idx_event_invitations_event ON public.event_invitations (event_id, created_at DESC);
CREATE INDEX idx_event_invitations_company ON public.event_invitations (company_id, status, created_at DESC);

CREATE INDEX idx_bids_event ON public.bids (event_id, status);
CREATE INDEX idx_bids_company_status ON public.bids (company_id, status);
CREATE INDEX idx_bids_company ON public.bids (company_id, created_at DESC);

CREATE INDEX idx_vendor_services_active ON public.vendor_services (vendor_id, category_id, base_price) WHERE is_active = true AND deleted_at IS NULL;
CREATE INDEX idx_vendor_services_vendor ON public.vendor_services (vendor_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_vendor_services_title_trgm ON public.vendor_services USING gin (title gin_trgm_ops);
CREATE INDEX idx_vendor_avail_lookup ON public.vendor_availability (vendor_id, available_date, status);

CREATE INDEX idx_rfqs_company ON public.rfqs (company_id, status, created_at DESC);
CREATE INDEX idx_rfqs_vendor ON public.rfqs (vendor_id, status, created_at DESC);
CREATE INDEX idx_rfqs_event ON public.rfqs (event_id, status);
CREATE UNIQUE INDEX idx_rfqs_unique_active
  ON public.rfqs (event_id, vendor_id, category_id)
  WHERE status IN ('sent', 'quoted', 'negotiating', 'accepted');
CREATE INDEX idx_quotations_vendor ON public.quotations (vendor_id, status, created_at DESC);
CREATE INDEX idx_quotations_rfq ON public.quotations (rfq_id);
CREATE INDEX idx_bookings_parties ON public.bookings (company_id, vendor_id, status, service_date);
CREATE INDEX idx_bookings_event ON public.bookings (event_id, status);
CREATE INDEX idx_bookings_service_date
  ON public.bookings (vendor_id, service_date, service_end_date)
  WHERE status IN ('confirmed', 'in_delivery', 'delivered');
CREATE INDEX idx_event_tasks_event ON public.event_tasks (event_id, display_order);
CREATE INDEX idx_event_tasks_company ON public.event_tasks (company_id, event_id, display_order);
CREATE INDEX idx_event_tasks_booking ON public.event_tasks (booking_id) WHERE booking_id IS NOT NULL;

CREATE UNIQUE INDEX idx_conversations_host_company_unique
  ON public.conversations (event_id, company_id) WHERE type = 'host_company';
CREATE UNIQUE INDEX idx_conversations_company_vendor_unique
  ON public.conversations (rfq_id) WHERE type = 'company_vendor';
CREATE UNIQUE INDEX idx_conversations_dispute_unique
  ON public.conversations (dispute_id) WHERE type = 'dispute_mediation';
CREATE INDEX idx_conversations_last_msg ON public.conversations (last_message_at DESC NULLS LAST, created_at DESC);
CREATE INDEX idx_conversations_booking ON public.conversations (booking_id) WHERE booking_id IS NOT NULL;
CREATE INDEX idx_conversation_participants_profile ON public.conversation_participants (profile_id, conversation_id);
CREATE INDEX idx_messages_convo_time ON public.messages (conversation_id, created_at DESC);
CREATE INDEX idx_notifications_unread ON public.notifications (recipient_id, is_read, created_at DESC);
CREATE INDEX idx_notifications_email_pending
  ON public.notifications (created_at ASC) WHERE email_required = true AND email_sent = false AND email_attempts < 3;
CREATE INDEX idx_notifications_emailed_at
  ON public.notifications (emailed_at) WHERE email_sent = true AND emailed_at IS NOT NULL;
CREATE INDEX idx_notifications_dedupe ON public.notifications (recipient_id, type, entity_id, created_at DESC);
CREATE UNIQUE INDEX idx_escrow_milestones_host_to_company_unique
  ON public.escrow_milestones (bid_id, sequence_order)
  WHERE track = 'host_to_company';
CREATE UNIQUE INDEX idx_escrow_milestones_company_to_vendor_unique
  ON public.escrow_milestones (booking_id, sequence_order)
  WHERE track = 'company_to_vendor';
CREATE INDEX idx_escrow_event_booking ON public.escrow_milestones (event_id, booking_id, status);
CREATE INDEX idx_escrow_event_seq ON public.escrow_milestones (event_id, sequence_order);
CREATE INDEX idx_escrow_payer ON public.escrow_milestones (payer_id, status);
CREATE INDEX idx_escrow_payee ON public.escrow_milestones (payee_id, status);
CREATE INDEX idx_payments_payer ON public.payments (payer_id, status, created_at DESC);
CREATE INDEX idx_payments_milestone ON public.payments (milestone_id) WHERE milestone_id IS NOT NULL;
CREATE INDEX idx_payments_status ON public.payments (status, created_at DESC);
CREATE INDEX idx_disputes_status ON public.disputes (status, created_at DESC);
CREATE INDEX idx_audit_logs_entity ON public.audit_logs (entity_type, entity_id, created_at DESC);

-- ============================================================================
-- 5. ATTACH updated_at TRIGGERS
-- ============================================================================

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'profiles', 'companies', 'vendors', 'verification_documents',
    'events', 'event_invitations', 'bids', 'vendor_services',
    'vendor_availability', 'rfqs', 'quotations', 'bookings',
    'event_tasks', 'conversations', 'subscription_plans', 'subscriptions',
    'subscription_usage', 'escrow_milestones', 'payments', 'reviews',
    'disputes', 'rate_limit_buckets'
  ]
  LOOP
    EXECUTE format(
      'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();',
      tbl, tbl
    );
  END LOOP;
END;
$$;

-- ============================================================================
-- 6. AUTH SIGNUP TRIGGER, RATING AGGREGATOR, QUOTA & RATE-LIMIT RPCs
-- ============================================================================

-- 6.1 Safe Auth Signup Provisioning (NEVER allows self-signup as 'admin')
CREATE OR REPLACE FUNCTION public.build_provider_slug(
  p_name text,
  p_fallback_prefix text,
  p_user_id uuid
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_cleaned text;
  v_suffix text;
BEGIN
  v_cleaned := btrim(lower(regexp_replace(COALESCE(p_name, ''), '[^a-zA-Z0-9]+', '-', 'g')), '-');
  IF v_cleaned = '' OR v_cleaned !~ '[a-z]' THEN
    v_cleaned := lower(COALESCE(NULLIF(btrim(p_fallback_prefix), ''), 'provider'));
  END IF;
  v_cleaned := btrim(left(v_cleaned, 53), '-');
  v_suffix := lower(substr(replace(p_user_id::text, '-', ''), 1, 6));
  RETURN v_cleaned || '-' || v_suffix;
END;
$$;

REVOKE ALL ON FUNCTION public.build_provider_slug(text, text, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_raw_role text;
  v_role public.user_role;
  v_full_name text;
  v_entity_name text;
  v_locale text;
  v_slug text;
  v_free_plan_id uuid;
BEGIN
  v_raw_role := COALESCE(NEW.raw_user_meta_data ->> 'role', 'host');
  IF v_raw_role NOT IN ('host', 'company', 'vendor') THEN
    v_role := 'host';
  ELSE
    v_role := v_raw_role::public.user_role;
  END IF;

  v_full_name := COALESCE(NULLIF(btrim(NEW.raw_user_meta_data ->> 'full_name'), ''), split_part(COALESCE(NEW.email, 'user'), '@', 1));
  v_locale := COALESCE(NULLIF(NEW.raw_user_meta_data ->> 'preferred_locale', ''), 'en');
  IF v_locale NOT IN ('en', 'bn') THEN
    v_locale := 'en';
  END IF;

  INSERT INTO public.profiles (id, role, full_name, email, preferred_locale)
  VALUES (NEW.id, v_role, v_full_name, COALESCE(NEW.email, ''), v_locale);

  IF v_role = 'company' THEN
    v_entity_name := COALESCE(NULLIF(btrim(NEW.raw_user_meta_data ->> 'business_name'), ''), v_full_name);
    v_slug := public.build_provider_slug(v_entity_name, 'company', NEW.id);
    INSERT INTO public.companies (owner_id, company_name, slug)
    VALUES (NEW.id, v_entity_name, v_slug)
    ON CONFLICT (owner_id) DO NOTHING;
  ELSIF v_role = 'vendor' THEN
    v_entity_name := COALESCE(NULLIF(btrim(NEW.raw_user_meta_data ->> 'business_name'), ''), v_full_name);
    v_slug := public.build_provider_slug(v_entity_name, 'vendor', NEW.id);
    INSERT INTO public.vendors (owner_id, business_name, slug)
    VALUES (NEW.id, v_entity_name, v_slug)
    ON CONFLICT (owner_id) DO NOTHING;
  END IF;

  SELECT id INTO v_free_plan_id
  FROM public.subscription_plans
  WHERE target_role = v_role AND tier = 'free' AND is_active = true
  LIMIT 1;

  IF v_free_plan_id IS NOT NULL THEN
    INSERT INTO public.subscriptions (subscriber_id, plan_id, billing_cycle, status, current_period_start, current_period_end)
    VALUES (NEW.id, v_free_plan_id, 'monthly', 'active', now(), now() + interval '100 years');
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

-- 6.2 Rating Aggregation Trigger
CREATE OR REPLACE FUNCTION public.refresh_entity_ratings()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company_id uuid;
  v_vendor_id uuid;
BEGIN
  v_company_id := COALESCE(NEW.reviewee_company_id, OLD.reviewee_company_id);
  v_vendor_id := COALESCE(NEW.reviewee_vendor_id, OLD.reviewee_vendor_id);

  IF v_company_id IS NOT NULL THEN
    UPDATE public.companies c
    SET
      avg_rating = COALESCE((SELECT round(avg(rating)::numeric, 2) FROM public.reviews WHERE reviewee_company_id = v_company_id AND is_public = true), 0.00),
      review_count = (SELECT count(*)::int FROM public.reviews WHERE reviewee_company_id = v_company_id AND is_public = true)
    WHERE c.id = v_company_id;
  END IF;

  IF v_vendor_id IS NOT NULL THEN
    UPDATE public.vendors v
    SET
      avg_rating = COALESCE((SELECT round(avg(rating)::numeric, 2) FROM public.reviews WHERE reviewee_vendor_id = v_vendor_id AND is_public = true), 0.00),
      review_count = (SELECT count(*)::int FROM public.reviews WHERE reviewee_vendor_id = v_vendor_id AND is_public = true)
    WHERE v.id = v_vendor_id;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER trg_reviews_refresh_ratings
  AFTER INSERT OR UPDATE OR DELETE ON public.reviews
  FOR EACH ROW EXECUTE FUNCTION public.refresh_entity_ratings();

-- 6.3 Atomic Monthly Quota Consumption RPC (Asia/Dhaka month anchor, ADR-035)
-- Revoked from PUBLIC, anon, and authenticated; executed strictly by service_role
-- or internally by SECURITY DEFINER lifecycle RPCs (e.g. publish_event).
CREATE OR REPLACE FUNCTION public.consume_monthly_quota(
  p_user_id uuid,
  p_quota_type text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_month date := date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_limit int;
  v_updated_id uuid;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_user_id is required' USING ERRCODE = '22023';
  END IF;

  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'FORBIDDEN: Cannot consume monthly quota for another user'
      USING ERRCODE = '42501';
  END IF;

  IF p_quota_type NOT IN ('event', 'bid', 'rfq', 'quotation') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid quota type: %', p_quota_type
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.subscription_usage (subscriber_id, period_month)
  VALUES (p_user_id, v_month)
  ON CONFLICT (subscriber_id, period_month) DO NOTHING;

  PERFORM 1
  FROM public.subscription_usage
  WHERE subscriber_id = p_user_id AND period_month = v_month
  FOR UPDATE;

  SELECT
    CASE p_quota_type
      WHEN 'event' THEN sp.max_events_per_month
      WHEN 'bid' THEN sp.max_bids_per_month
      WHEN 'rfq' THEN sp.max_rfqs_per_month
      WHEN 'quotation' THEN sp.max_quotations_per_month
    END
  INTO v_limit
  FROM public.subscriptions s
  JOIN public.subscription_plans sp ON sp.id = s.plan_id
  WHERE s.subscriber_id = p_user_id
    AND s.status IN ('trialing', 'active', 'past_due')
  LIMIT 1;

  -- Fallback if user has no active row: check role's free plan
  IF NOT FOUND THEN
    SELECT
      CASE p_quota_type
        WHEN 'event' THEN sp.max_events_per_month
        WHEN 'bid' THEN sp.max_bids_per_month
        WHEN 'rfq' THEN sp.max_rfqs_per_month
        WHEN 'quotation' THEN sp.max_quotations_per_month
      END
    INTO v_limit
    FROM public.profiles p
    JOIN public.subscription_plans sp ON sp.target_role = p.role AND sp.tier = 'free'
    WHERE p.id = p_user_id
    LIMIT 1;
  END IF;

  IF p_quota_type = 'event' THEN
    UPDATE public.subscription_usage
    SET events_posted_count = events_posted_count + 1
    WHERE subscriber_id = p_user_id AND period_month = v_month
      AND (v_limit IS NULL OR events_posted_count < v_limit)
    RETURNING id INTO v_updated_id;
  ELSIF p_quota_type = 'bid' THEN
    UPDATE public.subscription_usage
    SET bids_submitted_count = bids_submitted_count + 1
    WHERE subscriber_id = p_user_id AND period_month = v_month
      AND (v_limit IS NULL OR bids_submitted_count < v_limit)
    RETURNING id INTO v_updated_id;
  ELSIF p_quota_type = 'rfq' THEN
    UPDATE public.subscription_usage
    SET rfqs_sent_count = rfqs_sent_count + 1
    WHERE subscriber_id = p_user_id AND period_month = v_month
      AND (v_limit IS NULL OR rfqs_sent_count < v_limit)
    RETURNING id INTO v_updated_id;
  ELSIF p_quota_type = 'quotation' THEN
    UPDATE public.subscription_usage
    SET quotations_submitted_count = quotations_submitted_count + 1
    WHERE subscriber_id = p_user_id AND period_month = v_month
      AND (v_limit IS NULL OR quotations_submitted_count < v_limit)
    RETURNING id INTO v_updated_id;
  END IF;

  RETURN v_updated_id IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_monthly_quota(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_monthly_quota(uuid, text) TO service_role;

-- 6.4 Zero-Cost Postgres Rate Limiter RPC
CREATE OR REPLACE FUNCTION public.check_rate_limit(
  p_key text,
  p_max_requests int,
  p_window_seconds int
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_tokens int;
  v_window_start timestamptz;
BEGIN
  INSERT INTO public.rate_limit_buckets (key, tokens, window_started_at)
  VALUES (p_key, 1, v_now)
  ON CONFLICT (key) DO NOTHING;

  IF FOUND THEN
    RETURN true;
  END IF;

  SELECT tokens, window_started_at
  INTO v_tokens, v_window_start
  FROM public.rate_limit_buckets
  WHERE key = p_key
  FOR UPDATE;

  IF v_now >= v_window_start + make_interval(secs => p_window_seconds) THEN
    UPDATE public.rate_limit_buckets
    SET tokens = 1, window_started_at = v_now
    WHERE key = p_key;
    RETURN true;
  ELSIF v_tokens < p_max_requests THEN
    UPDATE public.rate_limit_buckets
    SET tokens = tokens + 1
    WHERE key = p_key;
    RETURN true;
  ELSE
    RETURN false;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.check_rate_limit(text, int, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(text, int, int) TO service_role;

-- 6.5 Safe Public Directory Views (ADR-025)
CREATE OR REPLACE VIEW public.public_companies
WITH (security_barrier = true)
AS
SELECT
  id, company_name, slug, tagline, description, logo_url, cover_url,
  established_year, team_size, division, district, service_areas, portfolio_images,
  avg_rating, review_count, completed_events_count, is_featured, verified_at
FROM public.companies
WHERE verification_status = 'verified' AND deleted_at IS NULL;

CREATE OR REPLACE VIEW public.public_vendors
WITH (security_barrier = true)
AS
SELECT
  id, business_name, slug, primary_category_id, tagline, description,
  logo_url, cover_url, division, district, service_areas,
  avg_rating, review_count, completed_bookings_count, is_featured, verified_at,
  public.vendor_accepts_rfqs(id) AS accepts_rfqs
FROM public.vendors
WHERE verification_status = 'verified' AND deleted_at IS NULL;

CREATE OR REPLACE VIEW public.public_vendor_availability
WITH (security_barrier = true)
AS
SELECT
  va.vendor_id, va.available_date, va.status
FROM public.vendor_availability va
JOIN public.vendors v ON v.id = va.vendor_id
WHERE v.verification_status = 'verified'
  AND v.deleted_at IS NULL
  AND va.available_date >= (now() AT TIME ZONE 'Asia/Dhaka')::date
  AND va.available_date <= (now() AT TIME ZONE 'Asia/Dhaka')::date + 365;

REVOKE ALL ON public.public_companies FROM PUBLIC;
GRANT SELECT ON public.public_companies TO anon, authenticated, service_role;

REVOKE ALL ON public.public_vendors FROM PUBLIC;
GRANT SELECT ON public.public_vendors TO anon, authenticated, service_role;

REVOKE ALL ON public.public_vendor_availability FROM PUBLIC;
GRANT SELECT ON public.public_vendor_availability TO anon, authenticated, service_role;

-- 6.6 KYC Submission & Admin Review RPCs (ADR-026, ADR-027)
-- Full definitions maintained in supabase/migrations/0002_s02_profiles_kyc.sql:
--   public.submit_verification_for_review() RETURNS public.verification_status
--   public.admin_review_verification(p_target_type text, p_target_id uuid, p_decision text, p_reason text) RETURNS public.verification_status

-- 6.7 Event Lifecycle RPCs & Integrity Triggers (ADR-035, ADR-037)
-- Full definitions maintained in supabase/migrations/0003_s03_events.sql (updated in 0004_s04_bids.sql):
--   public.publish_event(p_event_id uuid) RETURNS public.event_status
--   public.close_event_bidding(p_event_id uuid) RETURNS public.event_status
--   public.cancel_event(p_event_id uuid, p_reason text) RETURNS public.event_status
--   public.set_event_invite_only(p_event_id uuid, p_value boolean) RETURNS boolean
--   public.enforce_events_rules() / public.enforce_event_attachments_rules()

-- 6.8 Company Bidding RPCs, Authoritative Sanitization & Masked Views (ADR-039..ADR-042)
-- Full definitions maintained in supabase/migrations/0004_s04_bids.sql (updated in 0005_s05_invitations_award.sql):
--   public.redact_contact_info(p_input text) RETURNS text
--   public.redact_jsonb_strings(p_input jsonb) RETURNS jsonb
--   public.submit_bid(...) RETURNS uuid
--   public.update_bid(...) RETURNS uuid
--   public.withdraw_bid(p_bid_id uuid) RETURNS public.bid_status
--   Views: public.company_open_events, public.company_bidded_events

-- 6.9 Direct Invitations, Bid Comparison Notes, Shortlist/Reject & Atomic Award (S5)
-- Full definitions maintained in supabase/migrations/0005_s05_invitations_award.sql:
--   public.is_company_invited_to_event(p_event_id uuid) RETURNS boolean
--   public.calculate_milestone_schedule(p_total numeric, p_commission_rate_pct numeric, p_event_date date, p_event_end_date date, p_award_date date)
--   public.invite_company_to_event(p_event_id uuid, p_company_id uuid, p_message text) RETURNS uuid
--   public.mark_invitation_viewed(p_event_id uuid) RETURNS public.invitation_status
--   public.decline_invitation(p_event_id uuid, p_reason text) RETURNS public.invitation_status
--   public.save_bid_host_notes(p_bid_id uuid, p_notes text) RETURNS uuid
--   public.get_event_bid_notes(p_event_id uuid) RETURNS TABLE (bid_id uuid, host_notes text)
--   public.shortlist_or_reject_bid(p_bid_id uuid, p_decision text) RETURNS public.bid_status
--   public.award_event_to_bid(p_event_id uuid, p_bid_id uuid) RETURNS jsonb

-- 6.10 Vendor Services, Availability Calendar & Public Directory Search (S6)
-- Full definitions maintained in supabase/migrations/0006_s06_vendor_services_availability.sql:
--   public.enforce_vendor_services_rules() RETURNS trigger
--   public.set_vendor_service_active(p_service_id uuid, p_active boolean) RETURNS boolean
--   public.archive_vendor_service(p_service_id uuid) RETURNS uuid
--   public.set_vendor_availability(p_dates date[], p_status public.availability_status, p_note text) RETURNS int
--   public.search_public_vendors(...) RETURNS TABLE (...)

-- 6.11 Company-to-Vendor RFQs, Quotations, Negotiation & Bookings (S7, ADR-051..ADR-055)
-- Full definitions maintained in supabase/migrations/0007_s07_rfqs_quotations_bookings.sql:
--   View: public.company_awarded_events (security_barrier owner-rights view; S8 adds ready_for_completion_at, completed_at)
--   Deferred FKs: fk_vendor_avail_booking, fk_escrow_milestones_booking
--   public.calculate_line_items_total(p_line_items jsonb) RETURNS numeric(12, 2)
--   public._validate_and_redact_quotation_payload(...)
--   public.send_rfq(...) RETURNS uuid
--   public.cancel_rfq(p_rfq_id uuid, p_note text) RETURNS public.rfq_status
--   public.decline_rfq(p_rfq_id uuid, p_reason text) RETURNS public.rfq_status
--   public.submit_quotation(...) RETURNS uuid
--   public.counter_quotation(p_quotation_id uuid, p_counter_amount numeric, p_note text) RETURNS public.quotation_status
--   public.revise_quotation(...) RETURNS int
--   public.withdraw_quotation(p_quotation_id uuid, p_note text) RETURNS public.quotation_status
--   public.get_quotation_commission_rate(p_quotation_id uuid) RETURNS numeric(5, 2)
--   public.accept_quotation(p_quotation_id uuid) RETURNS jsonb

-- 6.12 Booking Lifecycle, Date Locking, Checklist & Sign-Off (S8, ADR-056..ADR-060)
-- Full definitions maintained in supabase/migrations/0008_s08_tasks_lifecycle.sql:
--   Views: public.host_event_tasks, public.host_event_booking_status (security_barrier owner-rights views)
--   D5 Fixed Guard Triggers (SECURITY INVOKER): protect_profile/company/vendor_sensitive_columns
--   public.confirm_booking(p_booking_id uuid) RETURNS public.booking_status (service_role ONLY)
--   public.release_booking_dates(p_booking_id uuid) RETURNS int (service_role ONLY)
--   public.start_delivery(p_booking_id uuid) RETURNS public.booking_status
--   public.mark_delivered(p_booking_id uuid, p_note text) RETURNS public.booking_status
--   public.confirm_booking_completed(p_booking_id uuid) RETURNS public.booking_status
--   public.cancel_booking(p_booking_id uuid, p_reason text) RETURNS public.booking_status
--   public.mark_event_ready(p_event_id uuid) RETURNS timestamptz
--   public.confirm_event_completed(p_event_id uuid) RETURNS public.event_status
--   public.upsert_event_task(...) RETURNS uuid
--   public.set_task_status(p_task_id uuid, p_status public.task_status, p_note text) RETURNS public.task_status
--   public.reorder_event_tasks(p_event_id uuid, p_task_ids uuid[]) RETURNS int

-- 6.13 Context-Scoped Chat, System Messages, Notifications & Email Queue (S9, ADR-061..ADR-065)
-- Full definitions maintained in supabase/migrations/0009_s09_chat_notifications.sql:
--   View: public.my_conversations (security_barrier owner-rights view hiding PII & pre-award host names)
--   Internal helpers (service_role ONLY): notification_requires_email, conversation_contacts_unlocked,
--     ensure_host_company_conversation, ensure_company_vendor_conversation, append_system_message,
--     create_notification, claim_pending_email_notifications, mark_notification_emailed, backfill_s09_conversations
--   Client RPCs (authenticated): is_conversation_participant, send_chat_message, mark_conversation_read, mark_notifications_read
--   AFTER INSERT/UPDATE Triggers on: event_invitations, bids, events, rfqs, quotations, bookings, companies, vendors

-- 6.14 S10 One-Paid-Plan-Per-Role Subscriptions, Commission Settings & Gating (S10, ADR-066..ADR-070)
-- Full definitions maintained in supabase/migrations/0010_s10_subscription_model.sql:
--   Table: public.platform_settings (key text PK, value_numeric numeric(5,2), updated_by, updated_at)
--   Columns: events.published_at timestamptz NULL, subscription_plans.can_transact, subscription_plans.max_events_lifetime
--   Views: public.public_vendors (includes boolean accepts_rfqs), public.company_open_events (gates open briefs on can_transact)
--   Internal helpers (service_role ONLY): effective_plan(p_user_id), get_commission_rate(p_party),
--     activate_subscription(...), process_subscription_expiries()
--   Definer view/trigger wrappers: my_effective_plan_can_transact() (auth), my_effective_max_portfolio_images() (auth),
--     vendor_accepts_rfqs(p_vendor_id) (anon/auth)
--   Client RPCs: get_public_pricing() (anon/auth), get_my_subscription_summary(), schedule_cancel_at_period_end(),
--     resume_subscription(), admin_set_commission_rate(), admin_grant_subscription(), admin_revoke_subscription(),
--     admin_search_user_subscriptions()

-- 6.15 S11a Payments Ledger, Gateway Verification & Sequential Milestone Funding (S11a, ADR-071..ADR-076)
-- Full definitions maintained in supabase/migrations/0011_s11a_payments_funding.sql:
--   Columns: payments.metadata jsonb, escrow_milestones.funded_payment_id uuid
--   Enum addition: notification_type += 'payment_refund_pending' (emailed via notification_requires_email)
--   Internal helpers (service_role ONLY): whitelist_gateway_payload, generate_payment_reference,
--     get_payment_for_gateway, fail_payment, complete_payment
--   Client RPCs (authenticated): create_payment_session, create_subscription_payment_session, record_payment_session
--   AFTER INSERT/UPDATE Triggers (exception-isolated): trg_s11a_escrow_milestones_notify,
--     trg_s11a_payments_refund_notify, trg_s11a_bookings_confirmed_notify

-- 6.16 S11b Release Requests, Approval, 72h Auto-Approval, Settlement, Completion & Ledgers (S11b, ADR-077..ADR-081)
-- Full definitions maintained in supabase/migrations/0012_s11b_release_completion_ledger.sql:
--   Columns: escrow_milestones.{release_requested_by, auto_approve_after, approved_at, approved_by, auto_approved, payout_payment_id},
--     platform_settings.value_text (nullable value_numeric, payout_mode in ('sandbox_auto', 'admin_manual'))
--   Enum addition: notification_type += 'milestone_release_approved'
--   Index: idx_payments_milestone_payout_unique, idx_escrow_milestones_auto_approve
--   Views (security_barrier owner-rights): public.my_payment_ledger, public.my_escrow_milestones_ledger
--   Internal helpers (service_role ONLY): complete_booking_internal, complete_event_internal,
--     settle_milestone_release, approve_milestone_release_internal, process_auto_approvals (UNSCHEDULED until S14 after S12)
--   Client RPCs (authenticated): get_payout_mode, request_milestone_release, approve_milestone_release,
--     admin_log_payout (admin only), get_receipt
--   Revoked S8 client RPCs: confirm_booking_completed, confirm_event_completed
--   AFTER UPDATE Trigger (exception-isolated): trg_s11b_escrow_milestones_notify

-- 6.17 S11c Cancellations, Refund Tiers, Retention Payouts, Cascade & Provider Strikes (S11c, ADR-082..ADR-087)
-- Full definitions maintained in supabase/migrations/0013a_s11c_enum_additions.sql and
-- 0013_s11c_cancellation_refunds.sql:
--   Enum additions: milestone_status += 'cancelled', notification_type += ('contract_cancelled', 'refund_settled', 'strike_threshold')
--   Columns: escrow_milestones.{retained_amount, retained_commission_amount, retained_net_payout_amount, cancelled_at, cancellation_ref}
--     + chk_escrow_milestones_refunded_math
--   New table: public.provider_strikes (RLS enabled, zero client privileges, unique anti-dup indexes)
--   Platform setting: refund_mode ('sandbox_auto' | 'admin_manual'), seeded 'sandbox_auto'
--   Index: idx_payments_milestone_cancel_refund_unique, idx_payments_refund_pending
--   Views (security_barrier): public.admin_strike_review (admin-only), updated company_awarded_events (+cancelled),
--     updated my_payment_ledger (+refunded_total, payment_kind, refund_mode, original_payment_reference),
--     updated my_escrow_milestones_ledger (+retained columns)
--   Functions: cancellation_refund_pct (IMMUTABLE), get_refund_mode, preview_cancellation, extended cancel_event & cancel_booking,
--     company_withdraw_from_event, settle_pending_refunds (service_role ONLY), admin_log_refund (admin ONLY),
--     updated admin_log_payout, complete_payment (contract_cancelled recovery), get_receipt (Refund advice + retention)
--   Triggers: updated S11a late-conflict triggers, updated S9 event/booking/bid triggers, trg_s11c_payments_refund_settled_notify

-- ============================================================================
-- 7. IDEMPOTENT CATALOG SEED DATA (Plans + Bangladeshi Event & Vendor Categories)
-- ============================================================================

INSERT INTO public.subscription_plans (
  code, target_role, tier, name_en, name_bn,
  price_monthly_bdt, price_annual_bdt, can_transact, max_events_lifetime,
  max_events_per_month, max_invites_per_event, max_bids_per_month, max_rfqs_per_month, max_quotations_per_month,
  max_active_services, max_portfolio_images, commission_rate_pct,
  is_featured_eligible, has_analytics_access, has_priority_badge, is_active
) VALUES
  ('host_free', 'host', 'free', 'Host Free', 'হোস্ট ফ্রি', 0.00, 0.00, false, 5, NULL, 10, NULL, NULL, NULL, NULL, 0, 0.00, false, false, false, true),
  ('host_monthly', 'host', 'basic', 'Host Monthly', 'হোস্ট মাসিক', 100.00, 1000.00, true, NULL, NULL, 10, NULL, NULL, NULL, NULL, 0, 0.00, false, true, false, true),
  ('host_basic', 'host', 'basic', 'Host Basic (Legacy)', 'হোস্ট বেসিক (পুরোনো)', 499.00, 4990.00, true, NULL, 8, 10, NULL, NULL, NULL, NULL, 0, 0.00, false, false, false, false),
  ('host_premium', 'host', 'premium', 'Host Premium (Legacy)', 'হোস্ট প্রিমিয়াম (পুরোনো)', 1499.00, 14990.00, true, NULL, NULL, 10, NULL, NULL, NULL, NULL, 0, 0.00, false, false, false, false),

  ('company_free', 'company', 'free', 'Company Free', 'কোম্পানি ফ্রি', 0.00, 0.00, false, NULL, NULL, NULL, 0, 0, NULL, NULL, 6, 0.00, false, false, false, true),
  ('company_pro', 'company', 'basic', 'Company Pro', 'কোম্পানি প্রো', 3000.00, 30000.00, true, NULL, NULL, NULL, 100, 200, NULL, NULL, 20, 0.00, false, true, false, true),
  ('company_basic', 'company', 'basic', 'Company Basic (Legacy)', 'কোম্পানি বেসিক (পুরোনো)', 1499.00, 14990.00, true, NULL, NULL, NULL, 20, 60, NULL, NULL, 20, 0.00, false, false, false, false),
  ('company_premium', 'company', 'premium', 'Company Premium (Legacy)', 'কোম্পানি প্রিমিয়াম (পুরোনো)', 3999.00, 39990.00, true, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 20, 0.00, false, false, false, false),

  ('vendor_free', 'vendor', 'free', 'Vendor Free', 'ভেন্ডর ফ্রি', 0.00, 0.00, false, NULL, NULL, NULL, NULL, NULL, 0, 3, 4, 0.00, false, false, false, true),
  ('vendor_pro', 'vendor', 'basic', 'Vendor Pro', 'ভেন্ডর প্রো', 2500.00, 25000.00, true, NULL, NULL, NULL, NULL, NULL, 200, NULL, 10, 0.00, false, true, false, true),
  ('vendor_basic', 'vendor', 'basic', 'Vendor Basic (Legacy)', 'ভেন্ডর বেসিক (পুরোনো)', 999.00, 9990.00, true, NULL, NULL, NULL, NULL, NULL, 30, NULL, 10, 0.00, false, false, false, false),
  ('vendor_premium', 'vendor', 'premium', 'Vendor Premium (Legacy)', 'ভেন্ডর প্রিমিয়াম (পুরোনো)', 2499.00, 24990.00, true, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 10, 0.00, false, false, false, false)
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.platform_settings (key, value_numeric, value_text) VALUES
  ('commission_company_pct', 3.00, NULL),
  ('commission_vendor_pct', 3.00, NULL),
  ('payout_mode', NULL, 'sandbox_auto'),
  ('refund_mode', NULL, 'sandbox_auto')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.event_categories (slug, name_en, name_bn, icon_name, display_order) VALUES
  ('biye-reception', 'Biye & Reception', 'বিয়ে ও বৌভাত', 'heart', 1),
  ('gaye-holud', 'Gaye Holud & Mehendi', 'গায়ে হলুদ ও মেহেদি', 'sparkles', 2),
  ('akht-nikah', 'Akht / Nikah Ceremony', 'আকদ / নিকাহ', 'gem', 3),
  ('corporate-conference', 'Corporate Gala & AGM', 'কর্পোরেট ও এজিএম', 'building-2', 4),
  ('birthday-anniversary', 'Birthday & Anniversary', 'জন্মদিন ও বার্ষিকী', 'cake', 5),
  ('concert-cultural', 'Concert & Cultural Fest', 'কনসার্ট ও সাংস্কৃতিক অনুষ্ঠান', 'music', 6),
  ('university-reunion', 'University Rag Day & Reunion', 'বিশ্ববিদ্যালয় ও পুনর্মিলনী', 'graduation-cap', 7)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.vendor_categories (slug, name_en, name_bn, icon_name, display_order) VALUES
  ('catering', 'Catering & Bawarchi', 'ক্যাটারিং ও বাবুর্চি', 'utensils', 1),
  ('decoration-stage', 'Stage & Floral Decoration', 'স্টেজ ও ফ্লোরাল ডেকোরেশন', 'flower-2', 2),
  ('venue-convention', 'Convention Hall & Venue', 'কনভেনশন হল ও ভেন্যু', 'landmark', 3),
  ('photography-cinema', 'Photography & Cinematography', 'ফটোগ্রাফি ও সিনেমাটোগ্রাফি', 'camera', 4),
  ('sound-lighting', 'Sound, LED & Lighting', 'সাউন্ড, এলইডি ও লাইটিং', 'speaker', 5),
  ('transport-fleet', 'Wedding Cars & Guest Transport', 'গাড়ি ও অতিথি পরিবহন', 'car', 6),
  ('makeup-mehendi', 'Bridal Makeup & Mehendi Artist', 'ব্রাইডাল মেকআপ ও মেহেদি', 'palette', 7)
ON CONFLICT (slug) DO NOTHING;
