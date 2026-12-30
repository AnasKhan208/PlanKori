# 14 — Vertical Slice Implementation Roadmap (`S1`–`S14`)

> **Document Status:** Canonical Execution Plan  
> **Delivery Strategy:** 14 small, end-to-end vertical slices. Each slice includes its own DB migration, RLS, Server Actions, UI, and tests—sized for a single focused AI coding session.

---

## 1. Slice Dependency Graph

```mermaid
flowchart TD
    S1["S1: Setup, Auth, Roles & i18n Shell"] --> S2["S2: Profiles & KYC Verification"]
    S2 --> S3["S3: Host Events & Dashboard"]
    S3 --> S4["S4: Company Job Board & Bidding"]
    S4 --> S5["S5: Bid Comparison, Invites & Award"]
    S2 --> S6["S6: Vendor Services, Calendar & Directory"]
    S5 --> S7["S7: RFQ, Quotations & Negotiation"]
    S6 --> S7
    S7 --> S8["S8: Bookings & Execution Checklist"]
    S5 --> S9["S9: Realtime Chat & Notifications"]
    S8 --> S9
    S1 --> S10["S10: Subscriptions & Feature Gating"]
    S5 --> S11["S11: Payments Sandbox & Escrow"]
    S8 --> S11
    S10 --> S11
    S11 --> S12["S12: Two-Way Reviews & Disputes"]
    S2 --> S13["S13: Full Admin Panel & Audit Logs"]
    S12 --> S13
    S9 --> S14["S14: Analytics, Cron, Polish & Deploy"]
    S13 --> S14
```

---

## 2. Detailed Slice Specifications

### Slice 1 (`S1`): Setup, Auth, Roles, i18n & Base Layout
- **1. Goal:** Initialize Next.js + Tailwind + shadcn/ui + Supabase SSR auth, role-based routing, `next-intl` (`en`/`bn`), and responsive dashboard shell.
- **2. Scope:** Project scaffold, `src/env.ts`, `src/proxy.ts` (Next.js 16 replacement for `middleware.ts`), landing page `/`, `/login`, `/register`, `/forgot-password`, `/reset-password`, `/api/auth/callback`, role redirect stubs (`/host/dashboard`, `/company/dashboard`, `/vendor/dashboard`, `/admin/dashboard`), `EN/বাংলা` switcher (`NEXT_LOCALE` cookie + `profiles.preferred_locale`). Excludes KYC uploads and full dashboards.
- **3. Database Changes:** `0001_s01_auth_profiles.sql` (applied via Hosted Supabase SQL Editor) — extensions (`pgcrypto`, `pg_trgm`), `user_role`, `plan_tier`, `billing_cycle`, `subscription_status`, `set_updated_at()`, `profiles`, `subscription_plans` (seed 9 plans), `subscriptions`, `rate_limit_buckets`, `check_rate_limit()` (revoked from `anon`/`authenticated`, `service_role` only), `handle_new_auth_user()` trigger (S1 form: `profiles` + `free` subscription only).
- **4. Pages / Routes:** `/`, `/login`, `/register`, `/forgot-password`, `/reset-password`, `/api/auth/callback`, role dashboard shells, `/settings/profile` (locale/password stub).
- **5. Server Logic:** `registerUser`, `loginUser`, `logoutUser`, `requestPasswordReset`, `resendVerificationEmail`, `resetPassword`, `updateLocalePreference`.
- **6. RLS & Storage Changes:** Enable RLS on `profiles` (strictly owner or admin `SELECT`), `subscription_plans`, `subscriptions`, `rate_limit_buckets`; `protect_profile_sensitive_columns()` trigger (`role`, `is_active`, `deleted_at`, `email`).
- **7. Acceptance Criteria:** Registering as `host`/`company`/`vendor` provisions `profiles` + `free` plan; `'admin'` signup rejected; supports both `Confirm email` `OFF` (dev) and `ON` (with resend action); role guard reads `profiles.role` on server and redirects cross-role access.
- **8. Test Checklist:** Vitest unit tests (Zod auth schemas, role whitelist, `getDashboardPathForRole`, safe redirect helper, `en`/`bn` key parity); hosted SQL verification script `docs/sql/tests/s1-verify.sql`; verify `360px` mobile header/nav.
- **9. Dependencies:** None (starting slice).
- **10. Definition of Done:** `pnpm typecheck`, `pnpm lint`, `pnpm test` green, `s1-verify.sql` prints all `PASS`, local login/logout/reset/locale switch verified.

---

### Slice 2 (`S2`): Role Profiles & KYC Verification Upload
- **1. Goal:** Complete Host, Company, and Vendor profile management, WebP portfolio uploads, private KYC document submission, and a minimal Admin KYC verification helper so downstream slices have verified accounts.
- **2. Scope:** Profile editors, public `/companies` directory & `/companies/[slug]` profile page (reading strictly from `public_companies`; `/vendors` & `/vendors/[slug]` move to `S6` per `ADR-029` where vendor services & calendar are introduced, though `public_vendors` view is created in `S2`), private `verification-docs` upload + explicit `Submit for Review` transition (`ADR-026`), KYC status banners, minimal `/admin/verifications` queue (`ADR-027`; full Admin suite + suspension finish in `S13`; KYC emails defer to `S9` per `ADR-032`).
- **3. Database Changes:** `0002_s02_profiles_kyc.sql` — `verification_status`, `document_type`, `vendor_categories` (seed 7 categories), `companies`, `vendors`, `verification_documents`, `audit_logs`, `public_companies` & `public_vendors` safe views (`ADR-025`), `submit_verification_for_review()` & `admin_review_verification()` RPCs, `handle_new_auth_user()` updated with non-ASCII/Bangla slug fallback + idempotent backfill for `S1` accounts (`ADR-029`).
- **4. Pages / Routes:** `/companies`, `/companies/[slug]`, `/company/profile`, `/company/verification`, `/vendor/profile`, `/vendor/verification`, `/settings/profile`, `/admin/verifications`.
- **5. Server Logic:** `updateHostProfile`, `updateCompanyProfile`, `updateVendorProfile`, `submitVerificationDocument`, `submitVerificationForReview`, `getPrivateDocumentSignedUrl`, minimal `adminReviewVerification`.
- **6. RLS & Storage Changes:** Enable RLS on `companies` & `vendors` (owner/admin `SELECT` only; public reads via `public_companies` / `public_vendors`), `verification_documents`, `vendor_categories`, `audit_logs`; strict column-protection triggers on `companies` & `vendors`; create buckets `avatars`, `portfolio-media`, `verification-docs` + storage policies (`ADR-028`).
- **7. Acceptance Criteria:** Only `verified` companies appear on public `/companies` without leaking license/TIN/address columns; non-admin cannot read another user's `verification-docs` or mutate `verification_status` directly; client compresses profile/portfolio images to WebP (`ADR-031`).
- **8. Test Checklist:** Vitest unit tests + `docs/sql/tests/s2-verify.sql` verifying private `verification-docs` isolation, safe public views, column trigger block, and RPC checks; UI test upload ≤ 5 MB & rejection reason banner.
- **9. Dependencies:** `S1`.
- **10. Definition of Done:** Profiles save with BD divisions & districts, KYC files upload privately and submit via RPC, Admin can approve/reject via RPC and log `audit_logs`.

---

### Slice 3 (`S3`): Host Event Creation, Attachments & Host Dashboard
- **1. Goal:** Enable Hosts to create event drafts, upload private inspiration attachments, publish events, and manage them from `/host/dashboard`.
- **2. Scope:** Event categories lookup, 5-step event brief wizard (`/host/events/new`), WebP/PDF attachments (`event-attachments`), draft→published→bidding_closed/cancelled transitions (`ADR-035`), limited published-event editing (`ADR-037`), invite-only plan gate (invitations UI arrives in `S5`), Host dashboard KPIs & monthly quota meter (`QuotaUsageMeter` + upgrade comparison dialog). Excludes direct invites (`S5`) and bids (`S4`).
- **3. Database Changes:** `0003_s03_events.sql` — `event_status`, `event_categories` (seed 7 Bangladeshi categories), `events` (`winning_bid_id` FK deferred to `S4`), `event_attachments`, `subscription_usage`, hardened `consume_monthly_quota()` (`service_role` + internal RPC only), `SECURITY DEFINER` RPCs (`publish_event`, `close_event_bidding`, `cancel_event`, `set_event_invite_only`), `BEFORE INSERT/UPDATE` triggers (`enforce_events_rules`, `enforce_event_attachments_rules`), and native column-level grants (`ADR-034`).
- **4. Pages / Routes:** `/host/dashboard`, `/host/events`, `/host/events/new`, `/host/events/[id]`.
- **5. Server Logic:** `createOrUpdateEventDraft`, `publishEvent`, `addEventAttachment`, `removeEventAttachment`, `closeEventBidding`, `cancelEvent`, `setEventInviteOnly`, plus `getPrivateDocumentSignedUrl` extended for `event-attachments`.
- **6. RLS & Storage Changes:** Strict owner/admin RLS on `events`, `event_attachments`, `event_categories`, `subscription_usage` (`ADR-036`); `event-attachments` private storage bucket & folder-scoped policies.
- **7. Acceptance Criteria:** Host Free can publish up to 2 events/month (`QUOTA_EXCEEDED` on 3rd, concurrency-safe); `budget_max >= budget_min` and `bidding_deadline < 00:00 Asia/Dhaka of event_date` enforced server-side; direct PostgREST column tampering blocked.
- **8. Test Checklist:** Vitest unit tests (event Zod schemas, `Asia/Dhaka` midnight boundaries, BDT formatting, state transitions, attachment rules, quota meter); `docs/sql/tests/s3-verify.sql`; `tests/e2e/events.spec.ts`, `tests/e2e/events-security.spec.ts` (including parallel `publish_event` concurrency test), and `tests/e2e/layout.spec.ts` on desktop & mobile.
- **9. Dependencies:** `S2`.
- **10. Definition of Done:** Host creates, attaches files, publishes, closes bidding, cancels, and views live event summary on `/host/dashboard`.

---

### Slice 4 (`S4`): Company Job Board, Search/Filter & Bid Submission
- **1. Goal:** Let verified Event Management Companies discover open Host events and submit structured competitive bids.
- **2. Scope:** `/company/jobs` filterable by BD division/district, category, budget overlap, guest count, date window, and keyword (`pg_trgm`); `/company/jobs/[eventId]` masked brief viewer (no host PII or `address_line`); structured bid builder (`package_details`, `proposed_timeline`, `valid_until`); `/company/bids` tracker (`submitBid`, `updateBid`, `withdrawBid`); `/company/dashboard` widgets & `CompanyUpgradeDialog`; Host `"N bids received"` counts, real dashboard `"Bids awaiting review"` KPI, and published-event edit lock when active bids exist.
- **3. Database Changes:** `0004_s04_bids.sql` — `bid_status`, `bids` (unique `(event_id, company_id)` + D5 JSONB `CHECK`s), deferred FK `events.winning_bid_id`, `redact_contact_info()` / `redact_jsonb_strings()`, `submit_bid` / `update_bid` / `withdraw_bid` RPCs, `company_open_events` & `company_bidded_events` masked views, updated `enforce_events_rules()` & `cancel_event()`.
- **4. Pages / Routes:** `/company/dashboard`, `/company/jobs`, `/company/jobs/[eventId]`, `/company/bids`.
- **5. Server Logic:** `submitBid`, `updateBid`, `withdrawBid`, Company job board & bid tracker queries (explicit column lists, never `select('*')` on `bids`).
- **6. RLS & Storage Changes:** Enable RLS on `bids` (`SELECT` only for admin, owning company, parent host; native column `SELECT` omits `host_notes`; zero direct `INSERT`/`UPDATE`/`DELETE` for clients per `ADR-039`); `events` remains host/admin only (`company_open_events` serves verified companies); `event_attachments` & `storage.objects` policies grant verified companies read access via `company_open_events` (`ADR-041`).
- **7. Acceptance Criteria:** Unverified companies see `VERIFICATION_REQUIRED`; verified `company_free` capped at 3 bids/month (concurrency-safe); Company B querying `bids` receives 0 rows for Company A; BD phones (incl. Bengali digits), emails, and `wa.me`/`t.me` links stripped authoritatively in DB without redacting BDT prices/dates.
- **8. Test Checklist:** Vitest unit tests (bid schemas, JSON size/bounds, contact redaction fixture parity, filters, quota meter, derived expiry); `docs/sql/tests/s4-verify.sql`; `tests/e2e/bidding.spec.ts`, `tests/e2e/bidding-security.spec.ts` (including parallel quota & duplicate concurrency), and `tests/e2e/layout.spec.ts` on desktop & mobile.
- **9. Dependencies:** `S3`.
- **10. Definition of Done:** Verified company browses open events, submits structured JSONB package bid, edits/withdraws, and tracks status with full RLS & redaction guarantees.

---

### Slice 5 (`S5`): Host Bid Comparison, Direct Invites & Event Award
- **1. Goal:** Enable Hosts to invite verified companies directly, compare bids side-by-side, shortlist candidates, and award 1 winning company with an atomic Track 1 `escrow_milestones` schedule.
- **2. Scope:** Direct invitation picker (`subscription_plans.max_invites_per_event`: `3`/`10`/Unlimited), `is_invite_only` enforcement via `public.company_open_events` and `public.submit_bid` (plus `mark_invitation_viewed` and `decline_invitation`), side-by-side comparison drawer, private `host_notes` (`save_bid_host_notes` / `get_event_bid_notes` per `ADR-039`), shortlist/reject, and atomic `award_event_to_bid` generating the 30/40/30 `escrow_milestones` rows (read-only UI in S5; state changes & payments in S11; notifications in S10; chat creation/backfill in S9).
- **3. Database Changes:** `0005_s05_invitations_award.sql` — `subscription_plans.max_invites_per_event`, `invitation_status`, `event_invitations` (incl. `decline_reason`), `escrow_track`, `milestone_type`, `milestone_status`, `escrow_milestones` (plain nullable `booking_id` until S8, partial unique `(bid_id, sequence_order) WHERE track = 'host_to_company'`), and S5 `SECURITY DEFINER` RPCs (`ADR-043`–`ADR-046`).
- **4. Pages / Routes:** `/host/events/[id]/bids`, update `/host/events/[id]`, `/host/dashboard`, `/company/jobs` (Invited tab), `/company/jobs/[eventId]`, `/company/bids`, `/company/dashboard`.
- **5. Server Logic:** `inviteCompanyToEvent`, `searchInvitableCompaniesAction`, `shortlistOrRejectBid`, `saveBidHostNotes`, `awardEventToBid`, `declineInvitation`, internal `markInvitationViewed`.
- **6. RLS & Storage Changes:** Enable RLS on `event_invitations` and `escrow_milestones`; SELECT-only client grants on both (`REVOKE ALL`, `GRANT SELECT TO authenticated`, no client write policies per `ADR-043`); update `company_open_events` view (existing S4 attachment policies inherit visibility automatically).
- **7. Acceptance Criteria:** Invite-only event hidden from uninvited/declined companies; awarding atomically marks 1 bid `accepted`, others `rejected`, sets `events.status = 'awarded'`, and inserts 3 exact 30/40/30 Track 1 milestones with snapshotted commission.
- **8. Test Checklist:** Unit tests on `calculateMilestoneSchedule` + shared JSON vectors, `s5-verify.sql` RPC/RLS/math verification, Playwright E2E + concurrency + security + mobile layout tests.
- **9. Dependencies:** `S4`.
- **10. Definition of Done:** Host invites verified companies, compares bids side-by-side, saves private notes, shortlists/rejects, and atomically awards an event generating a read-only Track 1 escrow schedule.

---

### Slice 6 (`S6`): Vendor Services, Availability Calendar & Public Directory
- **1. Goal:** Enable Vendors to publish service packages with BDT pricing units and manage their availability calendar, powering the public `/vendors` directory.
- **2. Scope:** Vendor service CRUD + archival, `max_active_services` enforcement (`2`/`10`/Unlimited via `set_vendor_service_active` RPC), interactive 90-day / 12-month `vendor_availability` calendar, public `/vendors` and `/vendors/[slug]` pages with category, division/district, price, rating & `Asia/Dhaka` date availability search (`search_public_vendors` RPC), and real S6 `/vendor/dashboard` widgets.
- **3. Database Changes:** `0006_s06_vendor_services_availability.sql` — `pricing_unit`, `availability_status`, `vendor_services` (`is_active` default `false`, max 30 non-deleted, `enforce_vendor_services_rules()` trigger), `vendor_availability` (`booking_id` plain nullable uuid until `S8`), `public_vendor_availability` safe view, and `SECURITY DEFINER` RPCs (`set_vendor_service_active`, `archive_vendor_service`, `set_vendor_availability`, `search_public_vendors`).
- **4. Pages / Routes:** `/vendor/dashboard`, `/vendor/services`, `/vendor/availability`, `/vendors`, `/vendors/[slug]`.
- **5. Server Logic:** `upsertVendorService`, `setVendorServiceActive`, `archiveVendorService`, `setVendorAvailability`, public vendor search & detail queries (`search_public_vendors`, `public_vendors`, `public_vendor_availability`).
- **6. RLS & Storage Changes:** Enable RLS on `vendor_services` & `vendor_availability`; native column-level `INSERT`/`UPDATE` grants on `vendor_services` (no `DELETE`, `is_active`/`deleted_at` RPC-only); zero client write privileges on `vendor_availability` & owner/admin-only base `SELECT` (public reads strictly via `public_vendor_availability`).
- **7. Acceptance Criteria:** `vendor_free` blocked from activating >2 services (including parallel concurrency); `/vendors?date=YYYY-MM-DD` excludes vendors marked `blocked` or `booked` on that date and flags `tentative`; internal availability notes never leak publicly.
- **8. Test Checklist:** Unit tests (`s6-vendors.test.ts` + `date-dhaka.test.ts`), `docs/sql/tests/s6-verify.sql`, Playwright E2E + concurrency security specs (`vendor-services.spec.ts`, `vendor-directory.spec.ts`, `vendor-security.spec.ts`, `layout.spec.ts` desktop & mobile).
- **9. Dependencies:** `S2`.
- **10. Definition of Done:** Verified vendor publishes packages within plan cap, blocks offline dates, and appears in public filtered directory without leaking private columns.

---

### Slice 7 (`S7`): Company-to-Vendor RFQs, Quotations & Negotiation
- **1. Goal:** Build the B2B sourcing loop where awarded Companies send RFQs to Vendors, receive itemized quotations, negotiate counter-offers, and atomically accept a winning quote into a `pending_advance` booking with 3 Track 2 escrow milestones.
- **2. Scope:** Single-vendor RFQ dispatch (`FR-RFQ-002` multi-vendor broadcast out of scope; public `/vendors/[slug]` `"Send RFQ"` CTA for eligible verified companies), Vendor RFQ inbox & quotation builder, JSONB `negotiation_history` (max 5 versions = 4 counters + 4 revisions), cancel/decline/withdraw flows, `company_awarded_events` workspace (`/company/events`, `/company/events/[id]`), atomic `accept_quotation` transition. (Chat & notifications deferred to `S9`.)
- **3. Database Changes:** `0007_s07_rfqs_quotations_bookings.sql` — `rfq_status`, `quotation_status`, `booking_status`, `booking_ref_seq`, `rfqs` (`+ decline_reason`), `quotations`, `bookings`, deferred FKs (`vendor_availability.booking_id`, `escrow_milestones.booking_id`), owner-rights view `company_awarded_events`, and `SECURITY DEFINER` RPCs (`send_rfq`, `cancel_rfq`, `decline_rfq`, `submit_quotation`, `counter_quotation`, `revise_quotation`, `withdraw_quotation`, `accept_quotation`).
- **4. Pages / Routes:** `/company/events`, `/company/events/[id]` (Overview & Sourcing tabs), `/company/rfqs`, `/company/rfqs/[id]`, `/vendor/rfqs`, `/vendor/rfqs/[id]`, plus eligible `"Send RFQ"` button on `/vendors/[slug]`.
- **5. Server Logic:** `sendRfq`, `cancelRfq`, `declineRfq`, `submitQuotation`, `counterQuotation`, `reviseQuotation`, `withdrawQuotation`, `acceptQuotation`.
- **6. RLS & Storage Changes:** Enable RLS with `SELECT`-only client privileges on `rfqs`, `quotations`, and `bookings` (`ADR-051`); remove Host read access on `bookings` & Track 2 `escrow_milestones` (`ADR-052`); extend `event_attachments` & `event-attachments` storage read policies via `company_awarded_events` (`ADR-055`).
- **7. Acceptance Criteria:** `consume_monthly_quota` gates both RFQs (Company) and initial Quotations (Vendor); revising a quote does not burn extra quota; max 5 quotation versions enforced; accepting atomically creates `bookings` (`pending_advance`) and 3 Track 2 `escrow_milestones` (`S8` completes booking lifecycle transitions & `'booked'` availability lock).
- **8. Test Checklist:** Unit tests (`tests/unit/s7-rfq.test.ts`), `docs/sql/tests/s7-verify.sql`, Playwright golden path, security & concurrency suite (`rfq.spec.ts`, `rfq-security.spec.ts`, `layout.spec.ts` desktop & mobile).
- **9. Dependencies:** `S5`, `S6`.
- **10. Definition of Done:** Company and Vendor complete full RFQ → Quote → Counter → Revised Quote → Accept loop with atomic Track 2 milestones and strict host margin isolation.

---

### Slice 8 (`S8`): Vendor Bookings, Date Locking, Execution Checklist & Completion Sign-Off (`Implemented`)
- **1. Goal:** Formalize booking lifecycle transitions after creation (`confirmed` → `in_delivery` → `delivered` → `completed` / `cancelled`), atomic service-role availability locking (`confirm_booking` / `release_booking_dates`), shared `event_tasks` checklist builder, host-safe masked progress views, and event completion sign-off.
- **2. Scope:** `bookings` lifecycle RPCs & UI (`delivery_note`, `pending_advance`-only cancel + S11 refund guard), `confirm_booking` overwriting `tentative`/`blocked` availability rows & rejecting conflicting `'booked'` dates atomically, `event_tasks` checklist builder (`100` active task cap), host masked progress views (`host_event_tasks`, `host_event_booking_status`), vendor linked-task updates, and `mark_event_ready` / `confirm_event_completed` sign-off (`ADR-056..ADR-060`).
- **3. Database Changes:** `0008_s08_tasks_lifecycle.sql` — `milestone_status` `'cancelled'`, `bookings.delivery_note`, `events.ready_for_completion_at`, `task_status`, `event_tasks` (SELECT-only for `authenticated`), masked views (`host_event_tasks`, `host_event_booking_status`, extended `company_awarded_events`), D5 guard trigger fix (`SECURITY INVOKER`), service-role `confirm_booking` / `release_booking_dates`, and `SECURITY DEFINER` lifecycle/checklist/sign-off RPCs.
- **4. Pages / Routes:** `/company/bookings`, `/company/bookings/[id]`, `/company/events/[id]` (`Checklist` & `Bookings` tabs + readiness panel), `/vendor/bookings`, `/vendor/bookings/[id]`, `/vendor/availability` booked-date booking link, `/host/events/[id]` (`HostProgressSection` + sign-off), `/host/events` progress bars, plus `/vendor/dashboard`, `/company/dashboard`, and `/host/dashboard` S8 widgets.
- **5. Server Logic:** `startDelivery`, `markDelivered`, `confirmBookingCompleted`, `cancelBooking`, `upsertEventTask`, `setTaskStatus`, `reorderEventTasks`, `markEventReady`, `confirmEventCompleted` in `src/features/bookings/actions.ts`.
- **6. RLS & Storage Changes:** `REVOKE ALL` / `GRANT SELECT` on `event_tasks` (zero client write policies; NO host branch on base table); hosts read progress strictly through masked `security_barrier` views (`ADR-056`). D5 `protect_*_sensitive_columns` triggers allow trusted `SECURITY DEFINER` RPC counter increments while blocking direct client tampering (`ADR-059`).
- **7. Acceptance Criteria:** `confirm_booking` locks availability ranges & overwrites `tentative`/`blocked`; Vendor cannot unlock `'booked'` dates; Host sees progress bar & category status badges without vendor IDs, amounts, commissions, or internal tasks; `mark_event_ready` -> `confirm_event_completed` increments `companies.completed_events_count`.
- **8. Test Checklist:** Unit tests (`tests/unit/s8-bookings.test.ts`), pasteable SQL verification (`docs/sql/tests/s8-verify.sql`), and Playwright E2E + security + 5 concurrency tests (`tests/e2e/bookings.spec.ts`, `tests/e2e/bookings-security.spec.ts`, `tests/e2e/layout.spec.ts`).
- **9. Dependencies:** `S7`.
- **10. Definition of Done:** Full booking lifecycle, atomic date locks, execution checklist, host-safe masked progress, and event completion sign-off verified end-to-end.

---

### Slice 9 (`S9`): Context-Scoped Realtime Chat & Notifications
- **1. Goal:** Enable real-time contextual messaging (`host_company`, `company_vendor`) with advance-funded contact unlock redaction, plus trigger-driven in-app notifications and critical Resend REST emails.
- **2. Scope:** Trigger-created conversations on shortlist/award/RFQ with masked `my_conversations` view, `/messages` inbox & `/messages/[conversationId]` Realtime view (with strict unmount cleanup), private `chat-attachments` (3 MB, 300s signed URLs), regex contact redaction until `in_progress`/`confirmed`+, `NotificationBell` (visibility polling), `/notifications` center, critical email dispatcher (`after()` + `/api/internal/dispatch-emails`).
- **3. Database Changes:** `0009_s09_chat_notifications.sql` — `conversation_type`, 27-value `notification_type`, `conversations` (`company_id`, partial unique indexes), `conversation_participants`, `messages`, `notifications` (`params`, email queue columns), `my_conversations` view, `SECURITY DEFINER` RPCs + AFTER triggers.
- **4. Pages / Routes:** `/messages`, `/messages/[conversationId]`, `/notifications`, header `NotificationBell`, `"Open chat"` CTAs on bid/event/RFQ/booking screens, `/api/notifications/unread-count`, `POST /api/internal/dispatch-emails`.
- **5. Server Logic:** `sendChatMessage`, `loadOlderMessagesAction`, `getChatAttachmentUrl`, `markConversationRead`, `markNotificationsRead`, `dispatchPendingEmails` / `scheduleEmailDispatch` (Resend REST `fetch` with `EMAIL_DAILY_CAP=60` in `Asia/Dhaka` and `EMAIL_DRY_RUN`).
- **6. RLS & Storage Changes:** `SELECT`-only RLS/privileges on all 4 tables (column-scoped on `notifications`, zero client DML), `public.messages` in `supabase_realtime`, private `chat-attachments` bucket & policies (`3 MB`, WebP/JPEG/PNG/PDF).
- **7. Acceptance Criteria:** Realtime messages appear without page refresh; channel unsubscribes on route leave (`__plankoriRealtimeChannelCount = 0`); BD phones/emails/links redacted until `in_progress`/`confirmed`+; non-participants get 0 rows; client DML denied.
- **8. Test Checklist:** Unit test sanitizer, attachment validation, schemas, EN/BN parity & email dispatcher; SQL verify script (`s9-verify.sql`); Playwright E2E for chat, Realtime, redaction, notifications, RLS isolation, and concurrency.
- **9. Dependencies:** `S5`, `S8`.
- **10. Definition of Done:** Contextual chat, trigger-driven notifications, and Resend REST critical emails verified end-to-end across Host↔Company and Company↔Vendor workflows.

---

### Slice 10 (`S10`): One-Paid-Plan-Per-Role Subscriptions, Admin Commission & Server Gating *(Replaces Original S10 Roadmap Text)*
> **SUPERSEDED ROADMAP NOTICE (`S10`):** The original Basic→Premium pro-rata calculator, analytics paywalls (`/company/analytics`, `/vendor/analytics`), and featured-placement tier sync are **CANCELLED / SUPERSEDED**.
- **1. Goal:** Implement the one-paid-plan-per-role subscription catalog (`host_monthly`, `company_pro`, `vendor_pro`), `platform_settings` commission (`3.00%–5.00%`), cron-independent `effective_plan()` gating across all existing workflows, subscription lifecycle RPCs, `/pricing`, `/settings/subscription`, and minimal `/admin/subscriptions`.
- **2. Scope:** 6 active plans (`subscription_plans`), legacy plan migration, `platform_settings` commission overrides with `audit_logs`, `events.published_at` host 5-lifetime gate, `can_transact` company/vendor gating, neutral `public_vendors.accepts_rfqs`, cancel/resume/grace/expiry/oldest-3-service-pause/reminders, public `/pricing` (EN/BN), `/settings/subscription`, `/admin/subscriptions`.
- **3. Database Changes:** `0010_s10_subscription_model.sql` — `platform_settings`, `subscription_plans.can_transact` & `max_events_lifetime`, `events.published_at`, `effective_plan()`, `get_my_subscription_summary()`, `get_commission_rate()`, `admin_set_commission_rate()`, `get_public_pricing()`, lifecycle RPCs (`schedule_cancel_at_period_end`, `resume_subscription`, `activate_subscription`, `admin_grant_subscription`, `admin_revoke_subscription`, `admin_search_user_subscriptions`, `process_subscription_expiries`), and updated S3–S8 functions/views/triggers.
- **4. Pages / Routes:** `/pricing`, `/settings/subscription`, `/admin/subscriptions` + `SubscriptionRequiredCard`/`Dialog` & `SubscriptionExpiringBanner` across dashboards and S3–S7 flows.
- **5. Server Logic:** `src/features/subscriptions/{helpers,schemas,queries,actions}.ts` + updated `events`, `bidding`, `rfq`, `vendors`, `profiles`, and `auth` loaders.
- **6. RLS & Storage Changes:** Zero client writes on billing tables and `platform_settings`; `events.published_at` excluded from client `INSERT`/`UPDATE` grants.
- **7. Acceptance Criteria:** `host_free` publishes 5 events free (6th blocked `SUBSCRIPTION_REQUIRED`); `company_free` & `vendor_free` blocked from new transactions (`SUBSCRIPTION_REQUIRED` / `VENDOR_NOT_ACCEPTING_RFQS`) while existing awarded contracts/bookings continue; commission updates preserve old contract snapshots; parallel publish/activation/expiry/commission calls stay atomic.
- **8. Test Checklist:** Unit tests (`s10-subscriptions.test.ts`, shared vectors `3%/4%/5%`), SQL verification (`docs/sql/tests/s10-verify.sql`), and Playwright pricing, gating, security, 4 concurrency scenarios, and layout checks.
- **9. Dependencies:** `S1`–`S9`.
- **10. Definition of Done:** All S10 routes, RPCs, server/UI paywalls, and automated tests pass with EN/BN parity and zero regressions across S1–S9.

---

### Slice 11 (`S11`): SSLCommerz & bKash Sandbox Payments + Two-Track Escrow *(Split into S11a, S11b & S11c)*

#### Slice 11a (`S11a`): Payments Foundation, Gateways & Milestone Funding
- **1. Goal:** Implement the `payments` ledger, server-only SSLCommerz v4 and bKash Tokenized Checkout (`mode: "0011"`) sandbox clients, cookie-independent webhooks/callbacks, reconciliation, sequential milestone funding (Tracks 1 & 2), live subscription checkout, and a local mock gateway for automated testing.
- **2. Scope:** `payments` table + column-scoped `SELECT`, server-only SSLCommerz/bKash clients (6s timeout, zero retries), `/api/payments/sslcommerz/ipn`, `/api/payments/sslcommerz/callback`, `/api/payments/bkash/callback`, `/api/payments/reconcile`, `/api/payments/status`, `/payments/result`, Track 1 & Track 2 sequential milestone funding UI (`PayMilestoneDialog`, `MilestoneScheduleList`), live monthly/annual subscription checkout on `/settings/subscription`, late-conflict Track 2 refund obligations, and mock gateway tests.
- **3. Database Changes:** `0011_s11a_payments_funding.sql` — `payment_gateway`, `payment_purpose`, `payment_status`, `payments` (with `metadata`, `idx_payments_gateway_trx_unique`, live-session partial unique indexes), `escrow_milestones.funded_payment_id`, `notification_type` `'payment_refund_pending'`, `create_payment_session()`, `create_subscription_payment_session()`, `record_payment_session()`, service-role `get_payment_for_gateway()`, `complete_payment()`, `fail_payment()`, and exception-isolated S11a notification/system-message triggers.
- **4. Pages / Routes:** `/payments/result`, `/host/events/[id]`, `/company/events/[id]`, `/company/rfqs/[id]`, `/company/bookings`, `/company/bookings/[id]`, `/vendor/bookings/[id]`, `/settings/subscription`, `/api/payments/*`.
- **5. Server Logic:** `initiateMilestonePayment`, `initiateSubscriptionCheckout`, SSLCommerz/bKash server-only clients (`fetch` + `node:crypto`), IPN/callback handlers, and reconciliation processor.
- **6. RLS & Storage Changes:** `payments` revokes all client writes (`GRANT SELECT` excludes `gateway_raw_payload`, `gateway_session_key`, `gateway_val_id`, `failure_reason`); whitelisted `gateway_raw_payload` only; fail-loud `GATEWAY_MOCK_BASE_URL` guard.
- **7. Acceptance Criteria:** Commission (`3.00%–5.00%` admin setting from S10 `platform_settings`, default `3.00%`, snapshotted at award/acceptance) stays unchanged; sequential milestone funding (`1 -> 2 -> 3`); duplicate/concurrent IPN + callback stays idempotent; funding Track 1 advance moves event to `in_progress` & unlocks chat contacts; funding Track 2 advance confirms booking, locks vendor availability, & unlocks RFQ chat contacts; late-conflict Track 2 double-booking auto-cancels & records `purpose = 'refund'`.
- **8. Test Checklist:** Unit tests (`s11a-payments.test.ts`), SQL verification (`docs/sql/tests/s11a-verify.sql`), local mock-gateway Playwright suites (`payments.spec.ts`, `payments-security.spec.ts` including 5 concurrency scenarios, `layout.spec.ts`, `subscription-gating.spec.ts`), plus manual real-sandbox SSLCommerz & bKash check.
- **9. Dependencies:** `S5`, `S8`, `S9`, `S10`.
- **10. Definition of Done:** Both SSLCommerz and bKash sandboxes/mocks fund Track 1 milestones, Track 2 milestones, and subscriptions end-to-end with server validation and idempotency.

#### Slice 11b (`S11b`): Milestone Releases, Completion Integration, Payout Settlement, Ledgers & Receipts
- **1. Goal:** Deliver escrow release requests, payer approval, an unscheduled 72-hour auto-approval processor, two settlement modes (`sandbox_auto` / `admin_manual`), final-milestone-driven booking & event completion, role payment ledgers, real dashboard KPIs, and safe printable HTML receipts.
- **2. Scope:** `request_milestone_release()`, `approve_milestone_release()`, internal `settle_milestone_release()`, admin `admin_log_payout()`, unscheduled service-role `process_auto_approvals()`, `complete_booking_internal()` / `complete_event_internal()` (superseding S8 `confirm_booking_completed` / `confirm_event_completed`), Track 2 `'delivered'` booking funding fix, `/host/payments`, `/company/payments`, `/vendor/payments`, `/payments/receipt/[paymentId]`, dashboard financial KPIs, and S11b notification/system-message triggers (`milestone_release_approved`).
- **3. Database Changes:** `0012_s11b_release_completion_ledger.sql` — release/approval/payout columns & `payout_payment_id` on `escrow_milestones`, `idx_payments_milestone_payout_unique`, `metadata.direction` (`'in'`/`'out'`), `purpose = 'payout'` beneficiary convention (`payer_id = beneficiary`, `payee_id = NULL`), `platform_settings.value_text` + `payout_mode = 'sandbox_auto'`, `get_payout_mode()`, `get_receipt()`, `my_payment_ledger`, `my_escrow_milestones_ledger`, revoked S8 confirm RPCs, and `trg_s11b_escrow_milestones_notify`.
- **4. Pages / Routes:** `/host/payments`, `/company/payments`, `/vendor/payments`, `/payments/receipt/[paymentId]`, updated `/host/events/[id]`, `/company/events/[id]`, `/company/bookings/[id]`, `/vendor/bookings/[id]`, `/host/dashboard`, `/company/dashboard`, `/vendor/dashboard`.
- **5. Dependencies:** `S8`, `S9`, `S11a`.

#### Slice 11c (`S11c`): Cancellation Tiers, Refunds, Strikes & Awarded-Event Cancellation *(Current Task)*
- **1. Goal:** Implement cancellation of awarded/in-progress events and confirmed/in-delivery bookings, company withdrawal after award, advance-only tiered refund/retention math, refund settlement (including `S11a` late-conflict obligations), cascade to vendor bookings/RFQs, provider strikes with 90-day 3-strike admin alerts, tamper-resistant `preview_cancellation` hash (`PREVIEW_CHANGED`), UI, ledgers, receipts, seed, and tests.
- **2. Scope:** `cancellation_refund_pct()`, `preview_cancellation()`, extended `cancel_event()` & `cancel_booking()`, `company_withdraw_from_event()`, `settle_pending_refunds()` (service_role only, unscheduled until S14), `admin_log_refund()`, `provider_strikes` + `admin_strike_review`, `platform_settings.refund_mode` (`sandbox_auto`/`admin_manual`) + `get_refund_mode()`, `CancellationDialog`/`RefundTierTable`/`CancellationOutcomeCard`/`RefundStatusBadge`/`StrikeWarning`, ledger Refunds sections, and Refund Advice receipts.
- **3. Database Changes:** `0013a_s11c_enum_additions.sql` (`contract_cancelled`, `refund_settled`, `strike_threshold`) and `0013_s11c_cancellation_refunds.sql`.
- **4. Dependencies:** `S8`, `S9`, `S11a`, `S11b`.

---

### Slice 12 (`S12`): Two-Way Reviews & Formal Dispute Filing
- **1. Goal:** Implement verified post-completion two-way ratings/reviews and formal dispute filing with escrow freezing and evidence uploads.
- **2. Scope:** Review submission modals after `completed` events/bookings, public review lists on `/companies/[slug]` & `/vendors/[slug]`, `flagged_for_moderation` action, Dispute filing form with `dispute-evidence` upload, Counterparty 48h rebuttal form, `dispute_mediation` chat auto-creation.
- **3. Database Changes:** `0012_s12_reviews_disputes.sql` — `dispute_status`, `dispute_reason`, `reviews`, `refresh_entity_ratings()` trigger, `disputes`, deferred FK `conversations.dispute_id`.
- **4. Pages / Routes:** `/host/disputes`, `/company/disputes`, `/vendor/disputes`, review forms on completed `/host/events/[id]`, `/company/events/[id]`, `/vendor/bookings/[id]`.
- **5. Server Logic:** `submitReview`, `flagReview`, `openDispute`, `submitDisputeResponse`, `withdrawDispute`.
- **6. RLS & Storage Changes:** Enable RLS on `reviews` and `disputes`; create `dispute-evidence` private bucket & storage policies.
- **7. Acceptance Criteria:** Cannot review uncompleted transaction or submit duplicate review; opening dispute immediately freezes targeted milestone to `disputed` and creates `dispute_mediation` chat; `avg_rating` recalculates automatically.
- **8. Test Checklist:** Integration test rating trigger & duplicate review constraint; RLS test confirming `dispute-evidence` is readable only by parties + Admin.
- **9. Dependencies:** `S11`.
- **10. Definition of Done:** Completed contracts collect verified two-way ratings; disputes freeze milestones and capture two-sided evidence.

---

### Slice 13 (`S13`): Full Admin Control Panel & Audit Logs
- **1. Goal:** Deliver the complete Admin operations suite for KYC management, dispute mediation & escrow splitting, user/subscription overrides, moderation, and audit logging.
- **2. Scope:** Full `/admin/dashboard`, `/admin/verifications`, `/admin/disputes/[id]` (with exact BDT split calculator), `/admin/users` (suspend/plan override), `/admin/events` (flagged reviews & event moderation), `/admin/audit-logs`, `/admin/categories`.
- **3. Database Changes:** `0013_s13_admin_indexes.sql` — any composite admin dashboard reporting views/indexes (schema tables already established).
- **4. Pages / Routes:** `/admin/dashboard`, `/admin/verifications`, `/admin/disputes`, `/admin/disputes/[id]`, `/admin/users`, `/admin/events`, `/admin/audit-logs`.
- **5. Server Logic:** `adminReviewVerification`, `adminResolveDispute`, `adminOverrideSubscription`, `adminSuspendProvider`, `adminModerateReview`, `adminManageCategory`.
- **6. RLS & Storage Changes:** Audit and verify `is_admin()` enforcement across all admin Server Actions and `audit_logs` read-only policy.
- **7. Acceptance Criteria:** Non-admins attempting any `/admin/*` route or Server Action receive redirect / `FORBIDDEN`; dispute split enforces `payerRefund + payeeRelease == gross_amount`; every admin action writes an immutable `audit_logs` row.
- **8. Test Checklist:** Security integration test calling every admin Server Action with `host`/`company`/`vendor` sessions; manual KYC & split-dispute QA.
- **9. Dependencies:** `S2`, `S12`.
- **10. Definition of Done:** Admin operates entire marketplace governance lifecycle from `/admin/*` with full audit trail.

---

### Slice 14 (`S14`): Analytics, Daily Cron, Bangla Polish, E2E Suite & Vercel Deployment
- **1. Goal:** Complete gated role analytics dashboards, finalize Bangla (`bn.json`) translations, deploy the consolidated Vercel daily maintenance cron, run full Playwright E2E regression, and ship to Vercel Hobby + Supabase Free.
- **2. Scope:** `/host/analytics`, `/company/analytics`, `/vendor/analytics`, `/api/cron/daily-maintenance`, complete `messages/bn.json`, `supabase/seed.sql`, Playwright golden-path suite, production environment & Resend SMTP setup.
- **3. Database Changes:** `0014_s14_cron_helpers.sql` — SQL helper RPCs for daily expiry batching & analytics aggregations (`get_company_analytics()`, `get_vendor_analytics()`).
- **4. Pages / Routes:** `/host/analytics`, `/company/analytics`, `/vendor/analytics`, `/api/cron/daily-maintenance`.
- **5. Server Logic:** `GET /api/cron/daily-maintenance` (event/bid/RFQ/quote expiration, subscription grace/fallback, scheduling `S11b`'s `process_auto_approvals()` **after `S12` disputes launch**, rate-limit cleanup, DB keep-alive), analytics queries.
- **6. RLS & Storage Changes:** Verify `CRON_SECRET` auth check; run full `rls_policies.sql` parity audit on Supabase remote project.
- **7. Acceptance Criteria:** Cron authenticates strictly via `CRON_SECRET`; Playwright E2E golden flow passes on desktop & mobile viewports; `en` and `bn` UIs have 0 missing keys; deployed Vercel URL connects to Supabase Free & Resend Free at `\$0/mo`.
- **8. Test Checklist:** Full Vitest + Supabase RLS + Playwright E2E run; Lighthouse mobile performance/accessibility pass; Manual QA checklist (`13-TESTING-AND-QA.md`) signed off.
- **9. Dependencies:** `S1`–`S13`.
- **10. Definition of Done:** Live staging/capstone URL on Vercel Hobby passing all automated tests and zero-cost health checks.
