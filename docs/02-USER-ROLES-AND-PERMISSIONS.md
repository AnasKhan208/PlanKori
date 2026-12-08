# 02 — User Roles and Permissions

> **Document Status:** Canonical Access Control Specification  
> **Single Source of Truth:** Aligned with `public.user_role` enum in `docs/sql/schema.sql` and policies in `docs/sql/rls_policies.sql`.

---

## 1. Role Definitions

| Role Identifier | Postgres / Auth Mapping | Description | Onboarding & Verification Gate |
| :--- | :--- | :--- | :--- |
| **`visitor`** | `anon` (unauthenticated) | Public browser user not signed in. | Can view landing pages, public company/vendor directories, pricing, and public reviews. Cannot view private event briefs, submit bids, or send messages. |
| **`host`** | `authenticated` (`profiles.role = 'host'`) | Event organizer (individual, family, or corporate buyer). | Email verification required at signup. No NID/Trade License required to post public events; phone number required before awarding a bid. |
| **`company`** | `authenticated` (`profiles.role = 'company'`) | Event management agency bidding on Host events and subcontracting Vendors. | Creates 1:1 `companies` profile on signup. Can browse published events and upload verification docs while `pending`, **MUST have `companies.verification_status = 'verified'` to submit bids, receive direct invitations, or send RFQs**. |
| **`vendor`** | `authenticated` (`profiles.role = 'vendor'`) | Specialized service provider (catering, decor, venue, photography, sound/lighting, transport). | Creates 1:1 `vendors` profile on signup. Can draft services and upload docs while `pending`, **MUST have `vendors.verification_status = 'verified'` to appear in public directory search, submit quotations, or accept bookings**. |
| **`admin`** | `authenticated` (`profiles.role = 'admin'`) | PlanKori Trust, Verification, Operations & Dispute Administrator. | Cannot be selected during public signup (`handle_new_auth_user()` rejects `'admin'`). Provisioned exclusively via secure SQL migration or existing super-admin promotion. |

---

## 2. Permission Scopes Legend

- **`All`**: Unrestricted access across all records.
- **`Public`**: Access limited to publicly visible, non-deleted, active/verified records.
- **`Own`**: Access limited strictly to rows owned by `auth.uid()` (via `owner_id`, `host_id`, `company_id = current_company_id()`, or `vendor_id = current_vendor_id()`).
- **`Verified-Own`**: Requires ownership **AND** parent entity `verification_status = 'verified'`.
- **`Participant`**: Access limited to records where the user is an explicit party (e.g., bid owner + event host; RFQ company + vendor; `conversation_participants` member; dispute `raised_by` / `against_profile_id`).
- **`Scoped`**: Specific business-rule visibility defined in Section 4.
- **`None`**: Strictly denied (enforced at both Server Action and PostgreSQL RLS layers).

---

## 3. Master Permission Matrix (`Role × Resource × Action`)

| Resource (DB Table) | Action | `visitor` (`anon`) | `host` | `company` | `vendor` | `admin` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`profiles`** | **Create** | None (Auth trigger creates on signup) | None (Trigger only) | None (Trigger only) | None (Trigger only) | None (Trigger only) |
| | **Read** | None (Public display comes from `companies`/`vendors` or safe views) | **Own** only (`id = auth.uid()`) | **Own** only (`id = auth.uid()`) | **Own** only (`id = auth.uid()`) | **All** |
| | **Update** | None | **Own** (guarded: cannot edit `role`, `is_active`, `deleted_at`, `email`) | **Own** (guarded: cannot edit `role`, `is_active`, `deleted_at`, `email`) | **Own** (guarded: cannot edit `role`, `is_active`, `deleted_at`, `email`) | **All** (can toggle `is_active`) |
| | **Delete** | None | Soft-delete Own | Soft-delete Own | Soft-delete Own | Soft-delete Any |
| **`companies`** | **Create** | None | None | Auto-created at signup (1:1) + backfilled | None | None |
| | **Read (Base Table)** | None (uses `public_companies` view) | None (uses `public_companies` view) | **Own** only (`owner_id = auth.uid()`) | None (uses `public_companies` view) | **All** |
| | **Read (`public_companies` View)** | **Public** (`verified`, non-deleted, safe columns only) | **Public** (`verified`, safe columns) | **Public** (`verified`, safe columns) | **Public** (`verified`, safe columns) | **Public** |
| | **Update** | None | None | **Own** (guarded: cannot edit `verification_status`, `verified_at`, `verified_by`, `rejection_reason`, `is_featured`, `avg_rating`, `review_count`, `completed_events_count`, `deleted_at`; moves to `pending` strictly via `submit_verification_for_review()`) | None | **All** (verify/reject via `admin_review_verification()`, suspend, feature) |
| | **Delete** | None | None | None (guarded) | None | Soft-delete Any |
| **`vendors`** | **Create** | None | None | None | Auto-created at signup (1:1) + backfilled | None |
| | **Read (Base Table)** | None (uses `public_vendors` view) | None (uses `public_vendors` view) | None (uses `public_vendors` view) | **Own** only (`owner_id = auth.uid()`) | **All** |
| | **Read (`public_vendors` View)** | **Public** (`verified`, non-deleted, safe columns only) | **Public** (`verified`, safe columns) | **Public** (`verified`, safe columns) | **Public** (`verified`, safe columns) | **Public** |
| | **Update** | None | None | None | **Own** (guarded: cannot edit `verification_status`, `verified_at`, `verified_by`, `rejection_reason`, `is_featured`, `avg_rating`, `review_count`, `completed_bookings_count`, `deleted_at`; moves to `pending` strictly via `submit_verification_for_review()`) | **All** (verify/reject via `admin_review_verification()`, suspend, feature) |
| | **Delete** | None | None | None | None (guarded) | Soft-delete Any |
| **`verification_documents`** | **Create** | None | None | **Own** | **Own** | None |
| | **Read** | None | None | **Own** | **Own** | **All** |
| | **Update** | None | None | None (re-upload newest doc per type if rejected) | None (re-upload newest doc per type if rejected) | **All** (via `admin_review_verification()`) |
| | **Delete** | None | None | **Own** (DB row only while `pending`; Storage `verification-docs` object delete is Admin only) | **Own** (DB row only while `pending`; Storage `verification-docs` object delete is Admin only) | **All** |
| **`event_categories` & `vendor_categories`** | **Create/Update/Delete** | None | None | None | None | **All** |
| | **Read** | **All** (`is_active = true`) | **All** (`is_active = true`) | **All** (`is_active = true`) | **All** (`is_active = true`) | **All** |
| **`events`** | **Create** | None | **Own** (draft content columns only via D1 privilege grants; max 20 drafts; publish consumes monthly quota) | None | None | None |
| | **Read** | None | **Own** | **Scoped** (`S3`: none; `S4`: `company_open_events` & `company_bidded_events` masked views — never `host_id` or `address_line`, non-invite-only in `S4`; `S5` adds invited events) | **Scoped** (`S8+`: only events linked to a `booking` with this vendor) | **All** |
| | **Update** | None | **Own** (full content in `draft`; limited edit `title`/`description`/`venue_name`/`address_line`/`start_time` in `published` while 0 active bids exist; status/invite-only strictly via `SECURITY DEFINER` RPCs) | None (Server Action updates on award/completion) | None | **All** |
| | **Delete** | None | None (no hard delete; use `cancel_event()` RPC instead) | None | None | **All** (soft-delete) |
| **`event_attachments`** | **Create/Delete** | None | **Own** (if event `draft`/`published`; max 5/event; `{host_id}/{event_id}/` path) | None | None | **All** |
| | **Read** | None | **Own** | **Scoped** (`S3`: none; `S4+`: `EXISTS` against `company_open_events` + 60s user-client signed URLs) | None | **All** |
| **`event_invitations`** | **Create** | None | **Own** (via `invite_company_to_event()` RPC, verified companies only, plan limit) | None | None | None |
| | **Read** | None | **Own** (event host) | **Own** (`company_id = current_company_id()`) | None | **All** |
| | **Update** | None | None (RPC-only; no rescind in S5) | **Own** (`viewed`, `declined` via RPC; `responded` via `submit_bid()`) | None | **All** |
| | **Delete** | None | None | None | None | **All** |
| **`bids`** | **Create** | None | None | **Verified-Own** (strictly via `submit_bid()` `SECURITY DEFINER` RPC; event `published`, before deadline, non-invite-only in `S4`, atomic monthly quota, DB redaction) | None | None |
| | **Read** | None | **Participant** (all bids on Own events; column-level `SELECT` excludes `host_notes`) | **Own** only (`company_id = current_company_id()`; column-level `SELECT` excludes `host_notes`; NEVER sees competitors' bids!) | None | **All** |
| | **Update** | None | **Participant** (`shortlisted`, `accepted`, `rejected`, `host_notes` strictly via `S5` `SECURITY DEFINER` RPCs; direct `UPDATE` revoked) | **Own** (strictly via `update_bid()` while `submitted` & before deadline, or `withdraw_bid()` while `submitted`/`shortlisted`; direct `UPDATE` revoked) | None | **All** |
| | **Delete** | None | None | None (revoked; must withdraw via `withdraw_bid()` instead) | None | None |
| **`vendor_services`** | **Create** | None | None | None | **Own** (content columns only via `INSERT`; starts `is_active = false`; non-suspended; max 30 non-deleted; portfolio cap `4`/`6`/`10` per plan) | None |
| | **Read** | **Public** (`is_active = true`, `deleted_at IS NULL`, vendor `verified` & non-deleted) | **Public** | **Public** | **Own** (all) + **Public** | **All** |
| | **Update/Delete** | None | None | None | **Own** content columns via `UPDATE`; activation (`max_active_services`: `2`/`10`/Unlimited) & soft-delete (`deleted_at`) strictly via `set_vendor_service_active()` / `archive_vendor_service()` RPCs; no `DELETE` | **All** |
| **`vendor_availability`** | **Create/Update/Delete** | None | None | None | **Own** non-suspended strictly via `set_vendor_availability()` RPC (`available`/`tentative`/`blocked`, `today..+365d Asia/Dhaka`; rejects any `'booked'` date; zero direct REST writes) | **All** (system `'booked'` in `S8`) |
| | **Read (Base Table)** | None (uses `public_vendor_availability` view) | None (uses `public_vendor_availability` view) | None (uses `public_vendor_availability` view) | **Own** only (`vendor_id = current_vendor_id()`, incl. private `note` & `booking_id`) | **All** |
| | **Read (`public_vendor_availability` View)** | **Public** (`vendor_id`, `available_date`, `status` only; verified non-deleted vendors; `today..+365d Asia/Dhaka`; never `note` or `booking_id`) | **Public** | **Public** | **Public** | **Public** |
| **`rfqs`** | **Create** | None | None | **Verified-Own** (strictly via `send_rfq()` `SECURITY DEFINER` RPC; owning `awarded`/`in_progress` event, monthly quota check, DB contact redaction) | None | None |
| | **Read** | None | None | **Own** (`company_id`) | **Own** (`vendor_id`) | **All** |
| | **Update** | None | None | **Own** (strictly via `cancel_rfq()` / `counter_quotation()` / `accept_quotation()` RPCs; direct `UPDATE` revoked) | **Own** (strictly via `decline_rfq()` / `revise_quotation()` / `withdraw_quotation()` RPCs; direct `UPDATE` revoked) | **All** |
| | **Delete** | None | None | None (revoked; no draft RFQs in S7; use `cancel_rfq()`) | None | None |
| **`quotations`** | **Create** | None | None | None | **Verified-Own** (strictly via `submit_quotation()` RPC; monthly quota check, exact line-item sum check, DB redaction) | None |
| | **Read** | None | None | **Participant** (on Own `rfqs`) | **Own** (`vendor_id`) | **All** |
| | **Update** | None | None | **Participant** (strictly via `counter_quotation()` / `accept_quotation()` / `cancel_rfq()` RPCs; direct `UPDATE` revoked) | **Own** (strictly via `revise_quotation()` / `withdraw_quotation()` RPCs; direct `UPDATE` revoked) | **All** |
| | **Delete** | None | None | None | None | None |
| **`bookings`** | **Create** | None | None | Strictly via `accept_quotation()` `SECURITY DEFINER` RPC (atomic Track 2 booking + 3 milestones) | None | None |
| | **Read** | None | **None** (zero access to `bookings` or `rfqs` to prevent vendor-price / margin leaks per `US-HST-05` & `ADR-052`) | **Participant** (`company_id`) | **Participant** (`vendor_id`) | **All** |
| | **Update** | None | None | **Participant** (`complete` / `cancel` via `S8` RPCs; direct `UPDATE` revoked) | **Participant** (`in_delivery` / `delivered` / `cancel` via `S8` RPCs; direct `UPDATE` revoked) | **All** |
| | **Delete** | None | None | None | None | None |
| **`event_tasks`** | **Create/Update/Delete** | None | **None** (`ADR-056`: direct writes revoked; reads masked progress only via views) | **Own** (awarded company strictly via `upsert_event_task()` / `set_task_status()` / `reorder_event_tasks()` RPCs; zero direct REST writes) | **Scoped** (`set_task_status()` on active linked booking tasks for `todo`/`in_progress`/`blocked`/`done`; cannot cancel/edit details) | **All** |
| | **Read** | None | **Masked Views Only** (`public.host_event_tasks` visible non-cancelled items & `public.host_event_booking_status`; zero base-table access per `ADR-056`) | **Own** (`company_id`) | **Scoped** (tasks linked to Own `booking_id`) | **All** |
| **`conversations` & `messages`** | **Create** | None | **Participant** (strictly via `send_chat_message()` RPC when unlocked; conversations created solely by DB triggers) | **Participant** (via RPC) | **Participant** (via RPC) | **System / Dispute Trigger** (med. threads in `S12`) |
| | **Read** | None | **Participant** (`conversation_participants` / `my_conversations` masked counterpart label) | **Participant** | **Participant** | **All** (`conversations`/`messages` audit) |
| | **Update/Delete** | None | **Participant** (`mark_conversation_read()` RPC only; messages immutable) | **Participant** (read cursor via RPC) | **Participant** (read cursor via RPC) | System / Trigger lock only (no client DML) |
| **`notifications`** | **Create** | None | **None** (DB Trigger / `SECURITY DEFINER` internal RPC only) | **None** | **None** | **None** (internal/system only) |
| | **Read/Update** | None | **Own** (non-internal columns only; mark read strictly via `mark_notifications_read()` RPC) | **Own** (non-internal columns; mark read via RPC) | **Own** (non-internal columns; mark read via RPC) | **All** (read) |
| | **Delete** | None | **None** (direct client `DELETE` revoked) | **None** | **None** | **None** |
| **`subscription_plans`** | **Read** | **All** (`is_active = true`: 6 S10 plans) | **All** (`is_active = true`) | **All** (`is_active = true`) | **All** (`is_active = true`) | **All** |
| | **Create/Update/Delete** | None | None | None | None | **Service Role / Migration only** (no client DML) |
| **`subscriptions` & `subscription_usage`** | **Read** | None | **Own** (`subscriber_id = auth.uid()`) via `get_my_subscription_summary()` | **Own** | **Own** | **All** (`admin_search_user_subscriptions()`) |
| | **Create/Update/Delete** | None | `SECURITY DEFINER` RPCs only (`schedule_cancel_at_period_end`, `resume_subscription`) | RPCs only | RPCs only | **`admin_grant_subscription()` / `admin_revoke_subscription()`** (zero direct client REST DML) |
| **`platform_settings`** | **Read/Write** | None | None | None | None | **`admin_set_commission_rate()` RPC only** (`get_public_pricing()` exposes safe public commission rates) |
| **`escrow_milestones`** | **Create** | None | `SECURITY DEFINER` RPC only (`award_event_to_bid`) | `SECURITY DEFINER` RPC only | None | None |
| | **Read** | None | **Participant** (`payer_id` or event owner) | **Participant** (`payer_id` or `payee_id`) | **Participant** (`payee_id`) | **All** |
| | **Update** | None | `SECURITY DEFINER` / Server Action (`S11`) | `SECURITY DEFINER` / Server Action (`S11`) | `SECURITY DEFINER` / Server Action (`S11`) | **All** (override release/refund on dispute) |
| **`payments`** | **Read** | None | **Participant** (`payer_id = auth.uid()`) | **Participant** (`payer_id` or `payee_id`) | **Participant** (`payee_id` or `payer_id`) | **All** |
| | **Create/Update/Delete** | None | Server Action / Webhook only (immutable financial ledger) | Server Action / Webhook only | Server Action / Webhook only | Read-only (refunds logged as new rows/status updates via Server Action) |
| **`reviews`** | **Create** | None | **Own** (after event `completed`, for awarded Company) | **Own** (after event `completed` for Host, OR booking `completed` for Vendor) | **Own** (after booking `completed`, for Company) | None |
| | **Read** | **Public** (`is_public = true`) | **Public** + Own | **Public** + Own | **Public** + Own | **All** |
| | **Update/Delete** | None | **Own** (within 48h of posting) | **Own** (within 48h of posting) | **Own** (within 48h of posting) | **All** (hide/moderate `is_public = false`) |
| **`disputes`** | **Create** | None | **Participant** (for own awarded/funded event) | **Participant** (for own event or booking) | **Participant** (for own confirmed/delivered booking) | None |
| | **Read** | None | **Participant** (`raised_by` or `against_profile_id`) | **Participant** | **Participant** | **All** |
| | **Update** | None | **Participant** (add `counterparty_response` / evidence while `awaiting_response`) | **Participant** (add response/evidence) | **Participant** (add response/evidence) | **All** (assign, resolve, split escrow) |
| **`audit_logs`** | **Read** | None | None | None | None | **All** (read-only) |
| | **Create/Update/Delete** | None | None (Server/Trigger `SECURITY DEFINER` insert only) | None | None | None (immutable append-only) |

---

## 4. Field-Level Privacy & Anti-Circumvention Rules

1. **Competitive Bid Isolation:** An Event Management Company querying `bids` can **only** see rows where `company_id = current_company_id()`. Companies can never see competitor bid prices, proposals, or bidder counts beyond a coarse badge (e.g., `"5+ proposals received"`).
2. **Pre-Award Contact Masking:**
   - Before a Host accepts a Company's bid (`events.status` reaches `'awarded'`), the Host's `phone`, `email`, and exact `address_line` are masked in public/company event views (companies only see `division`, `district`, `venue_name` if public, guest count, and budget range).
   - Before a Company accepts a Vendor's quotation (`bookings` created), the Vendor's direct `phone`/`email` and the Company's direct `phone`/`email` remain masked inside RFQ/Quotation/Chat payloads; messages matching BD phone patterns (`01[3-9]\d{8}` or spaced/dashed variants) or email patterns trigger automatic redaction (`is_redacted = true`) in pre-contract threads.
3. **Host Private Notes Isolation:** `bids.host_notes` (where a Host writes internal comparison remarks like *"Negotiate stage cost down by 20k"*) is stripped from any Company-facing Server Action/query and protected via column/DTO selection.
4. **Verification Document & KYC Field Strict Privacy (`ADR-025`):**
   - Base `companies` and `vendors` tables allow `SELECT` **exclusively** for the owning user (`owner_id = auth.uid()`) or `admin`. Public and cross-role directory/profile reads go strictly through `public_companies` and `public_vendors` views, which filter `verification_status = 'verified' AND deleted_at IS NULL` and omit `owner_id`, `address`, `trade_license_no`, `tin_no`, `nid_or_trade_license_no`, and `rejection_reason`.
   - NID scans, Trade Licenses, and TIN certificates in `verification-docs` bucket are readable **exclusively** by the uploading entity owner and `admin` via short-lived (60-second) signed URLs, and cannot be deleted by owners in Storage (Admin only). Never expose them in public profiles.
5. **Financial Ledger Immutability:** `payments` and `audit_logs` cannot be inserted, updated, or deleted directly from the browser (`anon` or `authenticated` Supabase client). All payment rows are created and updated strictly by verified Server Actions and Webhook Route Handlers using the server-only admin client after cryptographic gateway validation.

---

## 5. Assumptions

1. **Admin User Seeding:** The initial admin user is created via Supabase Auth dashboard / seed script and granted `role = 'admin'` directly in SQL; no public `/admin/register` route exists.
2. **Verified Gate Before Marketplace Actions:** Unverified Companies/Vendors are allowed to complete profiles, upload KYC documents, and preview open events/categories, reducing signup friction, while all transactional actions (Bidding, RFQs, Quotations, Bookings) strictly require `verification_status = 'verified'`.
