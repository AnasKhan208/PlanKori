# 08 — Database Schema Specification

> **Document Status:** Canonical Relational Schema  
> **SQL Implementation:** [`docs/sql/schema.sql`](file:///c:/PlanKori/docs/sql/schema.sql)  
> **Database Engine:** Supabase PostgreSQL 15+ (`pgcrypto` + `pg_trgm`)

---

## 1. Schema Design Principles

1. **Primary Keys:** UUIDv4 (`gen_random_uuid()`) across all domain tables (except `profiles.id`, which shares `auth.users.id`, `conversation_participants` composite PK, and `rate_limit_buckets.key`).
2. **Monetary Precision:** All BDT amounts use `NUMERIC(12, 2)` (never floating-point `REAL`/`DOUBLE PRECISION`). Commission rates use `NUMERIC(5, 2)`.
3. **Timestamps & Timezone:** All timestamps use `TIMESTAMPTZ` stored in UTC (`now()`), formatted to `Asia/Dhaka` (`UTC+6`) in UI and monthly `period_month` calculations. Every mutable table carries `created_at` and `updated_at` maintained by `set_updated_at()`.
4. **Soft Deletes:** `profiles`, `companies`, `vendors`, `events`, and `vendor_services` support `deleted_at TIMESTAMPTZ` so historical contracts, escrow records, and reviews never break referential integrity.
5. **Financial Immutability:** `escrow_milestones`, `payments`, `bookings`, and `audit_logs` are never hard-deleted.

---

## 2. Entity-Relationship Diagram

```mermaid
erDiagram
    AUTH_USERS ||--|| PROFILES : "1:1"
    PROFILES ||--o| COMPANIES : "owns"
    PROFILES ||--o| VENDORS : "owns"
    PROFILES ||--o{ SUBSCRIPTIONS : "subscribes"
    SUBSCRIPTION_PLANS ||--o{ SUBSCRIPTIONS : "defines"
    PROFILES ||--o{ SUBSCRIPTION_USAGE : "tracks monthly"

    COMPANIES ||--o{ VERIFICATION_DOCUMENTS : "submits"
    VENDORS ||--o{ VERIFICATION_DOCUMENTS : "submits"

    EVENT_CATEGORIES ||--o{ EVENTS : "categorizes"
    PROFILES ||--o{ EVENTS : "hosts"
    EVENTS ||--o{ EVENT_ATTACHMENTS : "has"
    EVENTS ||--o{ EVENT_INVITATIONS : "invites"
    COMPANIES ||--o{ EVENT_INVITATIONS : "receives"
    EVENTS ||--o{ BIDS : "receives"
    COMPANIES ||--o{ BIDS : "submits"

    VENDOR_CATEGORIES ||--o{ VENDORS : "primary"
    VENDOR_CATEGORIES ||--o{ VENDOR_SERVICES : "categorizes"
    VENDORS ||--o{ VENDOR_SERVICES : "offers"
    VENDORS ||--o{ VENDOR_AVAILABILITY : "schedules"

    EVENTS ||--o{ RFQS : "sources for"
    COMPANIES ||--o{ RFQS : "sends"
    VENDORS ||--o{ RFQS : "receives"
    RFQS ||--o| QUOTATIONS : "yields"
    QUOTATIONS ||--o| BOOKINGS : "converts to"
    BOOKINGS ||--o{ VENDOR_AVAILABILITY : "locks"

    EVENTS ||--o{ EVENT_TASKS : "tracks"
    BOOKINGS ||--o{ EVENT_TASKS : "links"

    BIDS ||--o{ ESCROW_MILESTONES : "track 1"
    BOOKINGS ||--o{ ESCROW_MILESTONES : "track 2"
    ESCROW_MILESTONES ||--o{ PAYMENTS : "funded by"
    SUBSCRIPTIONS ||--o{ PAYMENTS : "paid by"

    CONVERSATIONS ||--o{ CONVERSATION_PARTICIPANTS : "joins"
    CONVERSATIONS ||--o{ MESSAGES : "contains"
    EVENTS ||--o{ REVIEWS : "reviewed on"
    BOOKINGS ||--o{ REVIEWS : "reviewed on"
    ESCROW_MILESTONES ||--o{ DISPUTES : "freezes"
```

---

## 3. Complete Table Dictionary (29 Canonical Tables)

### 3.1 Identity, Profiles & Verification

| # | Table Name | Purpose | Key Columns & Constraints |
| :-: | :--- | :--- | :--- |
| 1 | `profiles` | 1:1 extension of `auth.users` holding role, contact info, BD geography, and locale. | `id` (PK/FK `auth.users`), `role user_role`, `full_name`, `email`, `phone`, `preferred_locale` (`'en'`/`'bn'`), `division`, `district`, `is_active`, `deleted_at`. |
| 2 | `companies` | 1:1 profile for Event Management Companies (`role = 'company'`). | `id` (PK), `owner_id` (UNIQUE FK `profiles`), `company_name`, `slug` (UNIQUE), `service_areas text[]`, `trade_license_no`, `verification_status`, `is_featured`, `avg_rating`, `review_count`, `completed_events_count`, `deleted_at`. |
| 3 | `vendors` | 1:1 profile for Service Vendors (`role = 'vendor'`). | `id` (PK), `owner_id` (UNIQUE FK `profiles`), `business_name`, `slug` (UNIQUE), `primary_category_id` (FK `vendor_categories`), `nid_or_trade_license_no`, `verification_status`, `is_featured`, `avg_rating`, `review_count`, `completed_bookings_count`, `deleted_at`. |
| 4 | `verification_documents` | Private KYC uploads (NID, Trade License, TIN) tied to either a Company or Vendor. | `id` (PK), `owner_id`, `company_id`, `vendor_id`, `doc_type document_type`, `file_path`, `status verification_status`, `reviewed_by`, `rejection_reason`. Check ensures XOR (`company_id` or `vendor_id`). |

### 3.2 Events & Bidding (Tier 1 Marketplace)

| # | Table Name | Purpose | Key Columns & Constraints |
| :-: | :--- | :--- | :--- |
| 5 | `event_categories` | Lookup table of Bangladesh event types (Biye, Gaye Holud, Corporate, Birthday, Concert, etc.). | `id` (PK), `slug` (UNIQUE), `name_en`, `name_bn`, `display_order`, `is_active`. |
| 6 | `events` | Host event briefs with dates, BD location, guest count, BDT budget range, and award state. | `id` (PK), `host_id`, `category_id`, `title`, `event_date`, `division`, `district`, `guest_count > 0`, `budget_min <= budget_max`, `bidding_deadline`, `is_invite_only`, `status event_status`, `winning_bid_id`, `awarded_company_id`, `agreed_total_amount`, `ready_for_completion_at`, `completed_at`, `deleted_at`. |
| 7 | `event_attachments` | Reference files/moodboards uploaded by Host to private `event-attachments` bucket. | `id` (PK), `event_id` (FK CASCADE), `uploaded_by`, `file_path`, `file_name`, `mime_type`, `file_size_bytes`. |
| 8 | `event_invitations` | Direct invitations sent by Host to specific verified Companies. | `id` (PK), `event_id`, `company_id`, `invited_by`, `message` (<= 500), `status invitation_status`, `decline_reason` (<= 300), `responded_at`, `UNIQUE (event_id, company_id)`. |
| 9 | `bids` | Proposals submitted by verified Companies on Host events (1 bid per company per event). | `id` (PK), `event_id`, `company_id`, `proposed_amount > 0`, `cover_letter`, `package_details jsonb`, `proposed_timeline jsonb`, `valid_until`, `status bid_status`, `host_notes`, `UNIQUE (event_id, company_id)`. |

### 3.3 Vendor Directory, RFQs, Bookings & Execution (Tier 2 Marketplace)

| # | Table Name | Purpose | Key Columns & Constraints |
| :-: | :--- | :--- | :--- |
| 10 | `vendor_categories` | Lookup table of service categories (Catering, Decoration, Venue, Photography, Sound/Lighting, Transport). | `id` (PK), `slug` (UNIQUE), `name_en`, `name_bn`, `display_order`, `is_active`. |
| 11 | `vendor_services` | Vendor service packages with BDT base pricing and capacity. | `id` (PK), `vendor_id`, `category_id`, `title`, `pricing_unit`, `base_price >= 0`, `min_order_qty`, `max_capacity`, `inclusions text[]`, `portfolio_images text[]`, `is_active`, `deleted_at`. |
| 12 | `vendor_availability` | Date-level vendor availability calendar (`available`, `tentative`, `booked`, `blocked`). | `id` (PK), `vendor_id`, `available_date`, `status availability_status`, `booking_id`, `UNIQUE (vendor_id, available_date)`. |
| 13 | `rfqs` | Structured Request for Quotation sent by an awarded Company to a Vendor. | `id` (PK), `event_id`, `company_id`, `vendor_id`, `vendor_service_id`, `category_id`, `service_date`, `guest_or_unit_count`, `target_budget`, `response_deadline`, `status rfq_status`, `decline_reason` (<= 300), partial UNIQUE active `(event_id, vendor_id, category_id)`. |
| 14 | `quotations` | Itemized Vendor quote + JSONB negotiation history tied 1:1 to an RFQ. | `id` (PK), `rfq_id` (UNIQUE FK), `vendor_id`, `quoted_amount > 0`, `line_items jsonb` (1..30 items, <= 20k chars), `revision_number` (1..5), `negotiation_history jsonb` (<= 40 entries, <= 20k chars), `valid_until`, `status quotation_status`. |
| 15 | `bookings` | Contract created in `pending_advance` when a Company accepts a Quotation. | `id` (PK), `booking_reference` (UNIQUE from `booking_ref_seq`), `event_id`, `company_id`, `vendor_id`, `rfq_id` (UNIQUE), `quotation_id` (UNIQUE), `service_date`, `service_end_date`, `agreed_amount > 0`, `commission_rate_pct`, `delivery_address`, `delivery_note` (<= 1000, redacted), `status booking_status`. Deferred FKs linked from `vendor_availability` & `escrow_milestones` in `S7`. |
| 16 | `event_tasks` | Event execution checklist managed strictly via `SECURITY DEFINER` RPCs (`S8`, 100 active-task cap/event; zero direct client writes). | `id` (PK), `event_id`, `company_id`, `booking_id`, `assigned_to_profile_id`, `title` (3..150, redacted), `description` (<= 1000, redacted), `due_at`, `status task_status`, `is_visible_to_host`, `display_order`, `completed_at`, `completed_by`. Host reads strictly via masked views `public.host_event_tasks` & `public.host_event_booking_status`. |

### 3.4 Communication & Notifications

| # | Table Name | Purpose | Key Columns & Constraints |
| :-: | :--- | :--- | :--- |
| 17 | `conversations` | Scoped chat threads (`host_company`, `company_vendor`, `dispute_mediation`). | `id` (PK), `type conversation_type`, `event_id`, `company_id`, `rfq_id`, `booking_id`, `dispute_id` (plain nullable uuid until `S12`), `title`, `last_message_at`, `is_locked`, partial UNIQUE indexes `(event_id, company_id)`, `(rfq_id)`, `(dispute_id)`, type CHECK. |
| 18 | `conversation_participants` | Explicit membership and unread tracking per user per conversation. | `conversation_id`, `profile_id` (Composite PK), `last_read_at`, `joined_at`. |
| 19 | `messages` | Immutable chat messages + localized trigger system bubbles (`S9`). | `id` (PK), `conversation_id`, `sender_id` (`NULL` for system), `body` (`1..2000` or empty w/ attachment), `attachment_path`, `attachment_name` (<= 120), `is_system_message`, `is_redacted`, `system_key`, `system_params`, `created_at`. |
| 20 | `notifications` | In-app notification feed + Resend email dispatch queue & cap columns (`S9`, `S11a`, `S11b`). | `id` (PK), `recipient_id`, `type notification_type` (29 values incl. `'payment_refund_pending'` & `'milestone_release_approved'`), `title`, `body`, `params jsonb`, `action_url` (internal relative CHECK), `entity_type`, `entity_id`, `is_read`, `read_at`, `email_required`, `email_sent`, `email_attempts`, `email_last_error`, `emailed_at`, `email_claimed_at`. |

### 3.5 Monetization, Escrow & Payments

| # | Table Name | Purpose | Key Columns & Constraints |
| :-: | :--- | :--- | :--- |
| 21 | `subscription_plans` | Catalog of the 6 active S10 plans (`host_free`/`host_monthly`, `company_free`/`company_pro`, `vendor_free`/`vendor_pro`); 6 legacy rows kept inactive (`is_active = false`). | `id` (PK), `code` (UNIQUE), `target_role`, `tier`, `price_monthly_bdt`, `price_annual_bdt`, `can_transact`, `max_events_lifetime`, `max_*`, `max_invites_per_event`, `commission_rate_pct` (`DEPRECATED`, set `0`). |
| 22 | `subscriptions` | Active/past-due/expired user subscription state and billing period. | `id` (PK), `subscriber_id` (FK `profiles`), `plan_id` (FK), `billing_cycle`, `status subscription_status`, `current_period_start`, `current_period_end`, `grace_period_end`, `scheduled_downgrade_plan_id`. |
| 23 | `subscription_usage` | Atomic monthly fair-use counters anchored to `Asia/Dhaka` calendar month. | `id` (PK), `subscriber_id`, `period_month date`, `events_posted_count`, `bids_submitted_count`, `rfqs_sent_count`, `quotations_submitted_count`, `UNIQUE (subscriber_id, period_month)`. |
| 24 | `escrow_milestones` | Two-track milestone schedule (`advance`, `milestone`, `final`) with snapshotted commission math & release/payout columns (`S5`, `S11a`, `S11b`). | `id` (PK), `track escrow_track`, `event_id`, `bid_id`, `booking_id` (FK in S7), `funded_payment_id` (FK `payments`), `payer_id`, `payee_id`, `milestone_type`, `gross_amount`, `commission_rate_pct`, `commission_amount`, `net_payout_amount`, `status milestone_status`, `release_requested_at`, `release_requested_by`, `release_note` (<= 500), `auto_approve_after`, `approved_at`, `approved_by`, `auto_approved`, `released_at`, `payout_payment_id` (FK `payments`). Check enforces `gross = commission + net`. |
| 25 | `payments` | Immutable gateway payment & payout ledger (`S11a`, `S11b`). | `id` (PK), `payment_reference` (UNIQUE, max 30), `payer_id` (for `purpose = 'payout'`, stores beneficiary profile), `payee_id` (`NULL` for `payout`/`refund`/`subscription`), `purpose payment_purpose`, `gateway payment_gateway`, `subscription_id`, `milestone_id`, `amount`, `currency`, `status payment_status`, `gateway_session_key`, `gateway_trx_id` (partial UNIQUE per gateway), `gateway_val_id`, `gateway_raw_payload jsonb` (whitelisted), `metadata jsonb` (`metadata.direction` `'in'`/`'out'`), partial UNIQUE `idx_payments_milestone_payout_unique`, live-session indexes. |
| 30 | `platform_settings` | Admin-configurable platform settings (`commission_company_pct`, `commission_vendor_pct`, `payout_mode` `'sandbox_auto'`\|`'admin_manual'`). *(S10, S11b)* | `key` (PK), `value_numeric numeric(5,2)` (nullable in S11b), `value_text text`, `updated_by` (FK `profiles`), `updated_at`. Zero client privileges. |

### 3.6 Trust, Disputes, Audit & Rate Limiting

| # | Table Name | Purpose | Key Columns & Constraints |
| :-: | :--- | :--- | :--- |
| 26 | `reviews` | Two-way verified reviews across events (Host↔Company) and bookings (Company↔Vendor). | `id` (PK), `event_id`, `booking_id`, `reviewer_id`, `reviewee_profile_id`, `reviewee_company_id`, `reviewee_vendor_id`, `rating` (1–5), sub-ratings, `is_public`, `flagged_for_moderation`. Partial unique indexes prevent duplicates. |
| 27 | `disputes` | Formal escrow disputes with evidence arrays, counterparty rebuttal, and Admin split resolution. | `id` (PK), `dispute_reference` (UNIQUE), `event_id`, `booking_id`, `milestone_id`, `raised_by`, `against_profile_id`, `reason_category`, `status dispute_status`, `payer_refund_amount`, `payee_release_amount`. |
| 28 | `audit_logs` | Append-only governance trail for KYC approvals, suspensions, disputes, and overrides. | `id` (PK), `actor_id`, `actor_role`, `action`, `entity_type`, `entity_id`, `old_values jsonb`, `new_values jsonb`, `created_at`. |
| 29 | `rate_limit_buckets` | Zero-cost PostgreSQL sliding/fixed-window rate limiting buckets (no Redis required). | `key` (PK), `tokens int`, `window_started_at timestamptz`, `updated_at`. |

---

## 4. Indexing & Database Functions Summary

- **Full-Text / Fuzzy Search (`pg_trgm`):** `GIN` trigram indexes on `companies.company_name`, `vendors.business_name`, `vendor_services.title`, and `events.title`.
- **Marketplace Query Composites:** `(status, division, event_date)` on `events`; `(verification_status, is_featured, avg_rating DESC)` on `companies` and `vendors`; `(vendor_id, available_date, status)` on `vendor_availability`.
- **Database Triggers & Functions (defined in `schema.sql`):**
  - `set_updated_at()`: Updates `updated_at = now()` on every `UPDATE`.
  - `handle_new_auth_user()`: Auto-creates `profiles`, role-specific `companies`/`vendors` stub, and initial `free` `subscriptions` row on `auth.users` signup.
  - `refresh_entity_ratings()`: Recalculates `avg_rating` and `review_count` on `companies` and `vendors` on review changes.
  - `consume_monthly_quota(p_user_id, p_quota_type)`: Atomic server-side fair-use counter increment.
  - `effective_plan(p_user_id)` & `get_my_subscription_summary()`: Cron-independent effective plan resolution honoring active, trialing, and `+3d` grace states.
  - `get_commission_rate(p_party)`, `admin_set_commission_rate(p_party, p_pct)`, `get_public_pricing()`: Platform commission configuration & safe public pricing lookup.
  - `schedule_cancel_at_period_end()`, `resume_subscription()`, `activate_subscription()`, `admin_grant_subscription()`, `admin_revoke_subscription()`, `admin_search_user_subscriptions()`, `process_subscription_expiries()`: Full S10 subscription lifecycle & admin overrides.
  - `create_payment_session()`, `create_subscription_payment_session()`, `record_payment_session()`, and service-role `get_payment_for_gateway()`, `complete_payment()`, `fail_payment()`, `whitelist_gateway_payload()`, `generate_payment_reference()`: Atomic gateway checkout & verification (`S11a`, updated `S11b` for `metadata.direction` & `delivered` Track 2 funding).
  - `get_payout_mode()`, `request_milestone_release()`, `approve_milestone_release()`, `admin_log_payout()`, `get_receipt()`, internal `settle_milestone_release()`, `approve_milestone_release_internal()`, `complete_booking_internal()`, `complete_event_internal()`, unscheduled service-role `process_auto_approvals()`, plus security-barrier views `my_payment_ledger` and `my_escrow_milestones_ledger` (`S11b`).
  - `check_rate_limit(p_key, p_max_requests, p_window_seconds)`: Atomic rate-limit enforcement.
