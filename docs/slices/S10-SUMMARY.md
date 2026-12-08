=== SLICE HEADER ===
Slice: S10 — Subscriptions, Platform Commission & Server-Side Gating | Branch: slice/s10-subscriptions | Date: 2026-12-08
Goal in one sentence:
Replace the old multi-tier plan setup with one simple paid plan per role, add an admin-editable platform commission setting, enforce access rules inside PostgreSQL without needing a cron job, and build the pricing, user subscription, and admin subscription pages.

What gets built (5 to 8 bullets, each as "what it is: why it matters"):
- One paid plan per role (6 active plans total): Host Free (first 5 published events ever are free) / Host Monthly (BDT 100/mo or 1,000/yr), Company Free / Company Pro (BDT 3,000/mo or 30,000/yr), and Vendor Free / Vendor Pro (BDT 2,500/mo or 25,000/yr), making pricing simple and easy to understand.
- Cron-independent `effective_plan()` database function: calculates every user's active plan live from the database clock (including the 3-day grace window), so expired users fall back to Free immediately even though Vercel Hobby only runs one daily cron.
- Admin-configurable platform commission (`platform_settings`): stores the company and vendor commission percentages (3.00% to 5.00%, default 3.00%) in one place and snapshots the live rate onto every new award and booking so old contracts never change.
- Database-enforced workflow gating with contract protection: blocks the 6th free host publish (race-safe with row locking), blocks unsubscribed companies from viewing the job board or submitting bids, blocks unsubscribed vendors from quoting or receiving new RFQs, and guarantees existing awarded events and bookings are NEVER blocked when a plan lapses.
- Subscription lifecycle tools: lets paid users schedule cancel-at-period-end or resume while active, lets admins grant trials/paid plans or revoke to free with audit logs, and adds an idempotent maintenance function (`process_subscription_expiries`) that marks grace periods, pauses excess vendor services (oldest kept), and sends 7-day, 1-day, and grace-start reminders.
- Three new routes + updated paywalls and dashboards: public `/pricing` (English & Bangla with live prices, monthly/annual toggle, and worked commission example), `/settings/subscription` (status, usage, cancel/resume, S11 payment placeholder), `/admin/subscriptions` (search users, grant/revoke plans, edit commission + audit history), expiring-soon banner in the dashboard shell, and shared `SubscriptionRequiredDialog` / `SubscriptionRequiredCard` paywalls replacing all old upgrade modals.
- Full test and seed upgrade: updates all seed accounts and existing tests to the new 6-plan model and adds dedicated unit tests, a pasteable SQL verification script, and Playwright E2E + security + concurrency specs.

Database changes (new tables, columns, functions, views, triggers, in plain words):
- New table `platform_settings` (stores `commission_company_pct` and `commission_vendor_pct`, default `3.00`, locked down to database functions and service role only).
- New columns: `subscription_plans.can_transact` (whether a company/vendor can take new jobs/RFQs), `subscription_plans.max_events_lifetime` (5 for Host Free, unlimited for Host Monthly), and `events.published_at` (records when an event was first published so cancelled published events still count toward the 5 free events while drafts never do).
- Plan & data migration: activates the 6 new plans (`host_free`, `host_monthly`, `company_free`, `company_pro`, `vendor_free`, `vendor_pro`), sets `commission_rate_pct = 0` (marked deprecated), migrates existing subscription rows from legacy `*_basic`/`*_premium` plans to the new paid plans, and marks the 6 legacy plans inactive.
- New database functions: `effective_plan(user_id)` (internal single source of truth), `get_my_subscription_summary()` (safe wrapper for logged-in users), `get_commission_rate(party)`, `admin_set_commission_rate(party, pct)`, `get_public_pricing()`, `schedule_cancel_at_period_end()`, `resume_subscription()`, `activate_subscription(...)` (service-role only), `admin_grant_subscription(...)`, `admin_revoke_subscription(...)`, `admin_search_user_subscriptions(...)`, and `process_subscription_expiries()` (service-role only).
- Updated existing functions, views, and triggers: `publish_event` (locks host profile row, enforces 5 lifetime events, removes invite-only plan block), `set_event_invite_only` (open to all hosts), `invite_company_to_event` (10 invites for all hosts), `company_open_events` view (returns 0 rows unless company `can_transact`), `submit_bid` (requires `can_transact` + 100/mo fair-use cap), `send_rfq` (allows lapsed companies on awarded events + blocks non-transacting vendors with `VENDOR_NOT_ACCEPTING_RFQS`), `submit_quotation` (requires `can_transact` + 200/mo fair-use cap), `award_event_to_bid` / `accept_quotation` / `get_quotation_commission_rate` (use `platform_settings` instead of plan commission), `consume_monthly_quota` / `set_vendor_service_active` / `enforce_vendor_services_rules` / company portfolio cap (use `effective_plan`), `enforce_events_rules` (protects `events.published_at`), and `public_vendors` + `search_public_vendors` (adds boolean `accepts_rfqs` without exposing plan or status).

Pages and screens added or changed:
- New `/pricing`: public pricing page with Host, Event Company, and Vendor sections, monthly/annual toggle (annual = 10x monthly), live commission range + worked example, FAQ, and Register CTA (EN/BN + Bengali numerals).
- New `/settings/subscription`: user subscription page for all roles showing current plan, status badge (Active, Trial, Grace Period countdown, Free), period dates, host free-events meter or calm fair-use usage view, cancel-at-period-end / resume dialogs, disabled S11 checkout button, and payment history empty state.
- New `/admin/subscriptions`: admin-only page to search users by name/email, inspect role/effective plan/usage/lifetime host events, grant or revoke plans with a required reason, and view/update company & vendor commission rates (3%–5%) with audit history.
- Changed screens: `DashboardShell` (wires `/settings/subscription`, adds `/admin/subscriptions` to admin sidebar, shows `SubscriptionExpiringBanner` within 7 days of expiry or during grace), `PublicNavbar`/`PublicFooter`/landing page (adds `/pricing` link and removes old tier references), `/company/jobs` & `/company/jobs/[eventId]` (paywall card when not subscribed), host/company/vendor dashboards (replace old quota widgets with `SubscriptionStatusCard`, `FreeEventsMeter`, `FairUseMeter`), host publish flow, bid form, RFQ sheet, quotation builder, and vendor directory / vendor profile ("Send RFQ" disabled with explanation when vendor does not accept RFQs).
- Loading skeletons (`loading.tsx`) and error boundaries (`error.tsx`) for `/pricing`, `/settings/subscription`, and `/admin/subscriptions`.

Security rules added in this slice (plain words):
- Zero direct browser writes to billing tables: `subscription_plans`, `subscriptions`, `subscription_usage`, and `platform_settings` revoke all client INSERT/UPDATE/DELETE privileges; `platform_settings` revokes SELECT too so clients can only read safe pricing via `get_public_pricing()`.
- Protected `events.published_at`: omitted from client column grants and blocked in `enforce_events_rules` so hosts cannot erase their lifetime publish history.
- Server-only authority: all gating (`SUBSCRIPTION_REQUIRED`, `VENDOR_NOT_ACCEPTING_RFQS`, `QUOTA_EXCEEDED`, `SERVICE_LIMIT_REACHED`, `INVITE_LIMIT_REACHED`) is enforced inside PostgreSQL functions, never only in the browser UI.
- Role & privilege boundaries: `activate_subscription` and `process_subscription_expiries` are locked to `service_role` only; admin RPCs check `is_admin()`, validate plan-to-role match, days (1–365), rate bounds (3.00–5.00, max 2 decimals), and required reason, and write `audit_logs`.
- Privacy preserved: `search_public_vendors` and `public_vendors` expose only a boolean `accepts_rfqs` and never leak subscription tier, status, or expiry dates; `profiles` column-protection trigger remains untouched.
- Rate limits: cancel, resume, and checkout prep limited to 20/hour per user; admin subscription and commission actions limited to 60/hour.

Decisions that differ from the original docs (one line each, D1, D2, ...):
- D1: Replaced the 3-tier Free/Basic/Premium business model with 1 paid plan per role (Host 5 free lifetime events then BDT 100/mo; Company BDT 3,000/mo; Vendor BDT 2,500/mo; annual = 10x monthly; commission on contract/booking value).
- D2: Kept 6 active rows in `subscription_plans` (`host_free`, `host_monthly`, `company_free`, `company_pro`, `vendor_free`, `vendor_pro`), reused `plan_tier = 'basic'` for paid plans, deprecated `commission_rate_pct` on plans, added `can_transact` and `max_events_lifetime`, and deactivated legacy rows after migrating existing subscriptions.
- D3: Introduced `effective_plan(user_id)` and `get_my_subscription_summary()` so active/grace/free status is always right in real time without relying on the daily cron.
- D4: Moved commission rates out of plans into `platform_settings` (`3.00%`–`5.00%`, admin-editable with audit logs) and exposed live pricing + rates via `get_public_pricing()`.
- D5: Enforced host 5-event lifetime cap via `events.published_at` with profile row lock, opened invite-only to all hosts (10 invites/event), gated job board/bidding/quoting/receiving RFQs via `can_transact` (`SUBSCRIPTION_REQUIRED` / `VENDOR_NOT_ACCEPTING_RFQS`), and kept existing awarded contracts and bookings completely unblocked.
- D6: Implemented cancel/resume, service-role `activate_subscription`, admin grant/revoke, idempotent `process_subscription_expiries` (grace, fallback, oldest-kept service pausing, 7d/1d/grace reminders), and checkout preparation stub without creating a `payments` table.
- D7: Tightened client table privileges on `subscription_plans`, `subscriptions`, `subscription_usage`, `platform_settings`, and `events.published_at`, keeping `profiles` column guards intact.
- D8: Built the minimal `/admin/subscriptions` page (user search, grant/revoke, commission editor + audit history) using normal authenticated RPCs with no service-role client in app code.
- D9: Replaced old quota bars and per-role upgrade modals with `FreeEventsMeter`, calm `FairUseMeter` (warning only above 80%), `SubscriptionStatusCard`, and shared `SubscriptionRequiredDialog` / `SubscriptionRequiredCard` with S11 placeholder checkout text.
- D10: Reused S9's `subscription_expiring` notification type and critical email pipeline without adding new notification types.
- D11: Added S1 rate limits: 20/hr for cancel, resume, and checkout prep; 60/hr for admin actions; none for public pricing.
- D12: Followed the Standing Chat Header Rule (`docs/slices/S10-SUMMARY.md`) and full T1/D4 unit, SQL, and Playwright E2E + security + concurrency test coverage.

Automated tests that will be written (unit, SQL checks, end to end) and what each one protects:
- Unit tests (`tests/unit/s10-subscriptions.test.ts` + updated existing unit tests & `i18n-parity.test.ts`): protects `effective_plan` edge cases & `Asia/Dhaka` boundaries, 30/365d renewal math, 10x annual pricing, 3.00%–5.00% 2-decimal commission validation, 3%/4%/5% milestone schedule vectors, host lifetime allowance, gating matrix (including unblocked existing contracts), 7d/1d reminder windows, oldest-kept vendor service fallback ordering, error-code mapping, and EN/BN translation parity.
- SQL verification (`docs/sql/tests/s10-verify.sql`): protects the 6 active / 6 inactive plans, migrated rows, zero client write privileges, `events.published_at` lock, cron-independent `effective_plan`, host 5-event cap + invite-only + 11th invite block, company job board/bid gating + 101st fair-use cap + lapsed awarded-contract access, vendor quote/RFQ gating + 201st cap + `accepts_rfqs` privacy, live commission snapshotting + admin bounds/audit, lifecycle & expiry idempotency, vendor service pausing, and RLS across all tables.
- Playwright E2E (`tests/e2e/pricing.spec.ts`, `tests/e2e/subscription-gating.spec.ts`, `tests/e2e/subscription-security.spec.ts`, updated `tests/e2e/layout.spec.ts`, plus all updated S3–S9 specs): protects `/pricing` (EN/BN, toggle, live rate example), full host/company/vendor gating flows, admin grant/revoke & commission update affecting only new awards, lapsed-contract continuity, expiring banner, cancel/resume, disabled S11 checkout button, API security denials, 4 concurrency races (host parallel publishes, parallel awards, parallel cancel/resume, company parallel bids near 100), and 360px mobile overflow + 44px tap targets.

What I must do before running and after running (manual steps, in order):
- Before running seed/E2E:
  1. Paste and run `supabase/migrations/0010_s10_subscription_model.sql` in the Hosted Supabase SQL Editor.
  2. Paste and run `docs/sql/tests/s10-verify.sql` in a fresh Supabase SQL Editor tab and confirm every check prints `PASS`.
- After running automated tests:
  3. Visually inspect `/pricing`, `/settings/subscription`, `/admin/subscriptions`, and a paywall card/dialog on a real mobile screen (~360px) in both English and Bangla.

Assumptions and risks:
- Assumption: Hosted dev Supabase has migrations `0001` through `0009` applied and contains dev/seed data only (no production data).
- Risk (existing tests): Updating plan codes, host lifetime limits, vendor free active service cap (2 → 3), invite cap (3 → 10), and flat 3% commission affects many S3–S9 E2E and unit specs — every affected spec is updated cleanly rather than deleted.
- Risk (lapsed contracts): Because `company_free` has `max_rfqs_per_month = 0`, `consume_monthly_quota` for `'rfq'` must still allow a lapsed company up to the 200/month fair-use cap on its already-awarded event so existing contracts are never blocked.

Out of scope (not built in this slice):
- Payment gateway integration (SSLCommerz / bKash), `payments` table, real checkout/renewal payments, invoices, refunds, and proration (S11).
- Switching between multiple paid tiers, free trial self-service, and coupon codes.
- Analytics pages and analytics paywalls (S14), featured placement automation, and priority badges.
- Full admin panel beyond `/admin/subscriptions` (S13), daily cron HTTP route (S14; only the DB function exists), and notification preferences.

Planned phases (numbered list; during the work print "PHASE n/N started" and "PHASE n/N done" lines):
1. Save slice header to `docs/slices/S10-SUMMARY.md`, update `ErrorCode`, `database.types.ts`, and pure subscription helpers/schemas
2. Write `supabase/migrations/0010_s10_subscription_model.sql` and pasteable `docs/sql/tests/s10-verify.sql`
3. Build `src/features/subscriptions/` (schemas, helpers, queries, actions, components) and update S3–S9 server actions/queries/components & email template wording
4. Build `/pricing`, `/settings/subscription`, `/admin/subscriptions` (with `loading.tsx` / `error.tsx`), update `DashboardShell`, `PublicNavbar`/`PublicFooter`/landing, dashboards, paywall states, and `messages/en.json` + `messages/bn.json`
5. Write unit tests (`s10-subscriptions.test.ts` + updates to affected unit tests & milestone vectors), update `scripts/seed/*` + add `s10-subscriptions.ts`, and write/update Playwright specs (`pricing`, `subscription-gating`, `subscription-security`, `layout`, and affected S3–S9 specs)
6. Sync all affected docs (`docs/02`, `03`, `05`, rewritten `06`, `08`, `09`, `10`, `13`, `14`, `15` ADRs `ADR-066`–`ADR-070`, `docs/sql/schema.sql`, `docs/sql/rls_policies.sql`, `docs/setup/S10-SETUP.md`)
7. Run `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm seed:dev -- --yes`, and `pnpm test:e2e`; update `docs/slices/S10-SUMMARY.md` with final status and deliver the completion report
=== END HEADER ===

## Final Status & Verification Results

- **Status:** Partial — Implementation complete; paused before seed/E2E pending manual SQL migration `0010` in Hosted Supabase.
- **Verified Static & Unit Checks (after final edit):**
  - `pnpm typecheck`: PASS (`tsc --noEmit`, exit code 0)
  - `pnpm lint`: PASS (`eslint`, exit code 0, 0 errors, 0 warnings)
  - `pnpm test`: PASS (`vitest run`, 20 test files passed, 213 tests passed)
- **Seed & E2E Status:**
  - `pnpm seed:dev -- --yes`: FAIL against `fkmfrryzdftuojxiafqc.supabase.co` — `Seed error: Subscription plan code "host_monthly" not found in DB.` (confirms `supabase/migrations/0010_s10_subscription_model.sql` has not yet been applied in Hosted Supabase).
  - `pnpm test:e2e`: Not run yet (blocked until SQL migration `0010` and `pnpm seed:dev -- --yes` succeed).
- **Exact Next Steps Before Running E2E:**
  1. Paste and run `supabase/migrations/0010_s10_subscription_model.sql` in the Hosted Supabase SQL Editor.
  2. Paste and run `docs/sql/tests/s10-verify.sql` in a fresh Supabase SQL Editor tab and verify all checks report `PASS`.
  3. Run `pnpm seed:dev -- --yes` twice (second run verifies idempotency), then run `pnpm test:e2e`.
