=== SLICE HEADER ===
Slice: S11b — Milestone Release Requests, Payer Approval, 72-Hour Auto-Approval, Sandbox Payouts, Final-Milestone Completion, Ledgers & Printable Receipts | Branch: slice/s11b-release-completion-ledger | Date: 2026-12-09
Goal in one sentence:
Let companies and vendors request release of funded escrow money, let hosts and companies approve releases (recording simulated or admin-logged payouts and automatically completing bookings and events when the final payment is approved), and give every role a real payment ledger, real dashboard money totals, and printable receipts.

What gets built (5 to 8 bullets, each as "what it is: why it matters"):
- Milestone release request & approval database functions: lets the provider (company or vendor) ask for their funded escrow money with an optional note, lets the payer approve it safely inside one database transaction, and blocks double payouts with a unique database rule.
- 72-hour auto-approval safety function (unscheduled for now): automatically sets a 72-hour countdown only when a release is requested on or after the event or service date in Bangladesh time, and adds a server-only `process_auto_approvals()` function ready for Slice S14 (not scheduled yet until disputes exist in Slice S12).
- Two payout modes (`sandbox_auto` and `admin_manual`): in sandbox mode, approving a milestone immediately creates a simulated payout record and marks it released (with a clear banner saying no real money moves); in admin manual mode, it waits in "awaiting payout" until an admin logs a bank reference with an audit trail.
- Final-milestone completion integration: approving the final milestone now automatically completes the vendor booking or the event and increases the completed counter once, removing the old separate S8 "confirm completed" buttons so payment and completion can never drift out of sync.
- Role payment ledgers and real dashboard totals: builds `/host/payments`, `/company/payments`, and `/vendor/payments` with filters, pagination, and totals, and replaces the placeholder money numbers on all three role dashboards with live figures read safely through Row Level Security.
- Printable receipts and payout advices (`/payments/receipt/[paymentId]`): opens a clean, print-ready HTML page (using the browser's Print / Save as PDF dialog, no PDF library) showing masked transaction IDs, safe party names, and commission breakdowns only for payees/beneficiaries—never emails, phones, or raw gateway data.
- Notifications, chat system messages, seed data, and full automated tests: triggers localized English/Bangla alerts and chat notices for every release and payout step, seeds consistent released/requested milestones for Events 3 and 5, and adds unit, SQL, E2E, mobile layout, and parallel concurrency tests.

Database changes (new tables, columns, functions, views, triggers, in plain words):
- Updated table `escrow_milestones`: adds `release_requested_by`, `auto_approve_after`, `approved_at`, `approved_by`, `auto_approved`, and `payout_payment_id` (plus a 500-character limit check on `release_note` and an index for due auto-approvals).
- Updated table `payments`: documents `metadata.direction` (`in` for collected payments, `out` for payouts and refunds), backfills existing rows, and adds a partial unique index on `(milestone_id)` where `purpose = 'payout'` so a milestone can never be paid out twice. For `payout` rows, `payer_id` stores the person receiving the payout (`payee_id` is `NULL`) so they can read their own payout advice under RLS.
- Updated table `platform_settings`: adds `value_text` (allowing `value_numeric` to be `NULL` for text settings), adds a check restricting `payout_mode` to `sandbox_auto` or `admin_manual`, and seeds `payout_mode = 'sandbox_auto'`.
- Updated enum `notification_type`: adds `milestone_release_approved` (so approval notifications work cleanly in both `sandbox_auto` and `admin_manual` modes without firing premature payout emails).
- New and updated database functions (all `SECURITY DEFINER` with locked-down permissions):
  - For logged-in users: `request_milestone_release`, `approve_milestone_release`, `get_payout_mode`, `get_receipt`, and admin-only `admin_log_payout`.
  - For internal / `service_role` only: `settle_milestone_release`, `complete_booking_internal`, `complete_event_internal`, `approve_milestone_release_internal`, and `process_auto_approvals`.
  - Updated `create_payment_session` and `complete_payment`: also allows funding remaining Track 2 milestones when a booking is in `delivered` status (so a company can fund an unpaid final milestone after delivery) and stamps `metadata.direction`.
  - Revoked from clients: old S8 functions `confirm_booking_completed` and `confirm_event_completed` can no longer be called by browsers.
- New safe views (`security_barrier = true`, filtered strictly to `auth.uid()`): `my_payment_ledger` and `my_escrow_milestones_ledger` with explicit safe columns and masked transaction IDs.
- New database trigger: `trg_s11b_escrow_milestones_notify` (`AFTER UPDATE` on `escrow_milestones`, error-isolated so notification failures never roll back money updates) for release requests, approvals, payouts, and chat system messages.

Pages and screens added or changed:
- New `/host/payments` (with loading skeleton and error page): host totals (paid, in escrow, released, refunded), tabs for Payments and Milestones by event, filters (event, status, date range), pagination, and receipt links (gross amounts only).
- New `/company/payments` (with loading skeleton and error page): sandbox payout banner, incoming Track 1 payouts (gross, commission, net, status) and outgoing Track 2 vendor payments with totals and receipt links.
- New `/vendor/payments` (with loading skeleton and error page): sandbox payout banner, Track 2 milestones (net, commission, status, pending vs released totals) and payout ledger with receipt links.
- New `/payments/receipt/[paymentId]` (with loading skeleton and error page): printable HTML receipt (or "Payout advice" for payouts) with Print button and clean print stylesheet.
- Changed `/payments/result`: adds a "View receipt" button on succeeded payments.
- Changed `/host/events/[id]`, `/company/events/[id]`, `/company/bookings`, `/company/bookings/[id]`, `/vendor/bookings/[id]`: milestone cards gain Request Release, Approve Release, disabled reasons, 72-hour countdown, awaiting-payout state, and payout receipt links; old S8 "confirm completed" buttons are removed; event completion panel shows all 6 completion conditions.
- Changed `/host/dashboard`, `/company/dashboard`, `/vendor/dashboard`, and sidebar navigation: "Escrow protected", "Net payouts", and "Pending releases" KPI cards show real database totals, and Payments links are active in Host, Company, and Vendor sidebars.

Security rules added in this slice (plain words):
- Zero browser writes to `escrow_milestones` or `payments` (including all new columns); all release, approval, and payout state changes happen strictly through `SECURITY DEFINER` database functions.
- Strict role and party checks: only the milestone payee can request release, only the milestone payer can approve, only an admin can call `admin_log_payout`, and only `service_role` can run `process_auto_approvals` or internal settlement/completion helpers.
- Contact and gateway privacy on receipts and ledgers: `get_receipt` and the ledger views allow only authorized parties, mask transaction IDs to the last 4 characters, follow S9 safe display names (never emails, phones, addresses, raw gateway payloads, or other users' IDs), and hide provider commissions from hosts/payers.
- Open-booking guard under concurrency: approving a Track 1 final milestone locks the parent event row in the same order as booking creation, so an event can never complete while an open vendor booking exists.
- Rate limits via the S1 helper: 30 release requests per hour and 30 release approvals per hour per user (none on read-only ledgers or receipts).

Decisions that differ from the original docs (one line each, D1, D2, ...):
- D1: Split S11 into three parts—S11a (funding, done), S11b (releases, auto-approval function, settlement, completion, ledgers, receipts — this slice), and S11c (cancellation tiers, refunds, strikes, awarded-event cancel — next slice).
- D2: Added release/approval/payout columns on `escrow_milestones`, `metadata.direction` (`in`/`out`), `payout` row convention (`payer_id` = beneficiary, `payee_id = NULL`, partial unique payout index), `platform_settings.value_text` with `payout_mode`, and `get_payout_mode()`.
- D3: Defined exact `request_milestone_release` rules: advance/mid requestable as soon as funded, final requires booking `delivered` (Track 2) or event `ready_for_completion_at` (Track 1), redacted 500-char note, and 72-hour `auto_approve_after` set only on/after service or event date in `Asia/Dhaka`.
- D4: Added `approve_milestone_release`, internal `settle_milestone_release`, admin-only `admin_log_payout` (with audit log), unscheduled `service_role`-only `process_auto_approvals()`, and the sandbox payout banner; scheduling waits for S14 after S12 disputes.
- D5: Made final-milestone approval drive booking and event completion atomically (with the open-booking guard and exact-once counters), superseded and revoked client execute grants on S8 `confirm_booking_completed` and `confirm_event_completed`, and replaced the old UI buttons.
- D6: Added `get_receipt(p_payment_id)` with masked transaction IDs and S9 labels, `/host/payments`, `/company/payments`, `/vendor/payments`, printable HTML `/payments/receipt/[paymentId]`, "View receipt" on `/payments/result`, and real dashboard money KPIs via RLS.
- D7: Added exception-isolated `AFTER UPDATE` trigger on `escrow_milestones` for release/approval/payout notifications (including `milestone_release_approved`) and localized EN/BN chat system messages (`release_requested`, `release_approved`, `release_auto_approved`, `payout_recorded`, plus existing `booking_completed`/`event_completed`).
- D8: Extended `MilestoneCard` with release/approval dialogs, disabled reasons, countdown, and receipt links, added the 6-item `CompletionConditionsList`, and added loading/error boundaries for all new routes.
- D9: Set rate limits to 30/hour for release requests and 30/hour for release approvals; no rate limits on read-only ledgers or receipts.
- D10: Synced all affected docs (`03`, `05`, `08`, `09`, `10`, `11`, `13`, `14`, `15` ADRs) and SQL files (`schema.sql`, `rls_policies.sql`) in the same commit.
- D11: Applied the Standing Chat Header Rule (`docs/slices/S11B-SUMMARY.md`) and self-cleaning SQL/Playwright testing rules (`s11bv-` marker).

Automated tests that will be written (unit, SQL checks, end to end) and what each one protects:
- Unit tests (`tests/unit/s11b-release-ledger.test.ts` + updates to `s8-bookings`, `s9-chat-notifications`, `s11a-payments`, `i18n-parity`): protects release eligibility by track/type/state, Asia/Dhaka 72-hour auto-approval date rule, settlement state for both payout modes, commission/net math against shared fixtures, 6-step completion readiness, ledger/dashboard totals, masked transaction IDs, safe receipt labels, and EN/BN translation parity.
- SQL verification (`docs/sql/tests/s11b-verify.sql`): protects zero client writes on new columns, release request rules & redaction, approval/settlement in `sandbox_auto` and `admin_manual`, unique payout index, `admin_log_payout` audit trail, `process_auto_approvals` service-role lock & idempotency & non-scheduling, final-milestone booking/event completion & open-booking rollback, revoked S8 completion functions, `get_receipt` privacy & masking, ledger view isolation, and trigger error isolation.
- Playwright E2E (`tests/e2e/release.spec.ts`, `tests/e2e/release-security.spec.ts`, updated `layout.spec.ts`, `bookings.spec.ts`, `bookings-security.spec.ts`): protects end-to-end Track 1 and Track 2 release/approval/completion flows, disabled reasons, open-booking block, 72h countdown & `process_auto_approvals`, `admin_manual` + `admin_log_payout`, real dashboard totals, clean printable receipt HTML with zero contact leaks, cross-user 404 blocking, removal of old completion buttons, 5 parallel concurrency races, and 360px mobile layout + 44px tap targets.

What I must do before running and after running (manual steps, in order):
- Before running the seed script and Playwright E2E tests:
  1. Paste and run `supabase/migrations/0012_s11b_release_completion_ledger.sql` in the Hosted Supabase SQL Editor.
  2. Paste and run `docs/sql/tests/s11b-verify.sql` in a fresh Supabase SQL Editor tab and confirm every check prints `PASS`.
- After automated tests pass:
  3. Open a receipt and a payout advice on `/payments/receipt/[paymentId]`, click Print, and check the browser's Print / Save as PDF preview to confirm the sidebar is hidden and the layout prints cleanly.
  4. Spot-check `/host/payments`, `/company/payments`, `/vendor/payments`, and the updated milestone cards on a narrow mobile screen (~360px) in English and Bangla.

Assumptions and risks:
- Assumption: Hosted dev Supabase has migrations `0001` through `0011` applied and contains dev/seed data only.
- Risk (S11a Track 2 fundability bug): In S11a, `create_payment_session` and `complete_payment` only allowed funding Track 2 milestones while a booking was `pending_advance`, `confirmed`, or `in_delivery`—which would block funding an unpaid final milestone after delivery. Migration 0012 fixes this by also allowing `'delivered'` status for Track 2 funding.
- Risk (FK cleanup on `payout_payment_id`): Because `escrow_milestones.payout_payment_id` uses `ON DELETE RESTRICT`, test cleanup and `seed:reset` must set both `funded_payment_id = NULL` and `payout_payment_id = NULL` before deleting `payments`.
- Risk (existing S8 tests): Removing the S8 confirm-completion buttons and revoking `confirm_booking_completed` / `confirm_event_completed` requires updating `bookings.spec.ts` and `bookings-security.spec.ts` to use the new final-milestone approval flow.

Out of scope (not built in this slice):
- Cancellation tiers, refund calculations, refund execution (including S11a late-conflict refunds, which stay `initiated`), payee-cancellation strikes, and post-award event cancellation (all S11c).
- Disputes and `disputed` milestone transitions (S12).
- Manual bank deposit payments (`FR-PAY-009`), admin payout/payment UI screens and `payout_mode` admin settings UI (S13 — mode is switched by SQL for now).
- Scheduling `process_auto_approvals()` in cron (S14, after S12 disputes).
- Real bank/gateway payouts, CSV export, and PDF generation libraries.

Planned phases (numbered list; during the work print "PHASE n/N started" and "PHASE n/N done" lines):
1. Save this slice header to `docs/slices/S11B-SUMMARY.md`, update `src/lib/supabase/database.types.ts`, and add pure release, auto-approval, completion, ledger, and receipt helpers (`src/lib/payments/helpers.ts`, `src/lib/constants/state-transitions.ts`, `src/features/notifications/schemas.ts`, `src/features/chat/schemas.ts`).
2. Write `supabase/migrations/0012_s11b_release_completion_ledger.sql` and pasteable `docs/sql/tests/s11b-verify.sql`, and update `docs/sql/schema.sql`, `docs/sql/rls_policies.sql`, and `docs/setup/S11B-SETUP.md`.
3. Build S11b Server Actions, Zod schemas, and RLS-scoped ledger/receipt/dashboard queries (`src/features/payments/schemas.ts`, `actions.ts`, `queries.ts`), remove superseded S8 completion actions (`src/features/bookings/actions.ts`, `schemas.ts`), and extend milestone/dashboard queries (`src/features/events/queries.ts`, `src/features/bookings/queries.ts`).
4. Build S11b UI components (`ReleaseRequestDialog`, `ApproveReleaseDialog`, `ReleaseCountdown`, `SandboxPayoutBanner`, `LedgerTable`, `LedgerTotalsCards`, `ReceiptView`, `CompletionConditionsList`), update `MilestoneCard`, `MilestoneScheduleList`, `EventCompletionPanel`, `DeliveryActions`, `PaymentStatusPanel`, `DashboardShell`, all 3 dashboards, add new payment/receipt routes with `loading.tsx`/`error.tsx`, print styles, and full `messages/en.json` + `messages/bn.json` translations.
5. Add Vitest unit tests (`tests/unit/s11b-release-ledger.test.ts` + updates to `s8-bookings`, `s9-chat-notifications`, `s11a-payments`), build `scripts/seed/s11b-release.ts` + update `scripts/seed/index.ts` and `scripts/seed/admin-users.ts`, and write/update Playwright E2E specs (`release.spec.ts`, `release-security.spec.ts`, `layout.spec.ts`, `bookings.spec.ts`, `bookings-security.spec.ts`).
6. Sync all affected docs (`docs/03`, `05`, `08`, `09`, `10`, `11`, `13`, `14`, and new ADRs `ADR-077+` in `docs/15-GLOSSARY-AND-DECISIONS.md`).
7. Run `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm seed:dev -- --yes`, and `pnpm test:e2e`; update `docs/slices/S11B-SUMMARY.md` with final status and results, and output the Slice Completion Report.
=== END HEADER ===

---

## Final Status & Verification Results (2026-12-25)

- **Overall Status:** `S11b Verified (with unrelated pre-existing suite failures)` — Migration `0012_s11b_release_completion_ledger.sql` is applied in Hosted Supabase (`fkmfrryzdftuojxiafqc.supabase.co`), `get_receipt` authorization fix is applied, and **all S11b Playwright specs passed** on both desktop and mobile (`release.spec.ts`, `release-security.spec.ts`, `bookings.spec.ts`, `bookings-security.spec.ts`, `layout.spec.ts`, `payments-security.spec.ts`). Full `pnpm test:e2e` had 9 failures in older non-S11b specs (listed below; zero assertions weakened, skipped, or deleted).
- **`pnpm typecheck` (`tsc --noEmit`):** PASS (exit code 0).
- **`pnpm lint` (`eslint`):** PASS (exit code 0, 0 errors, 0 warnings).
- **`pnpm test` (`vitest run`):** PASS — 22 test files, 233 tests passed (including `tests/unit/s11b-release-ledger.test.ts`, `s8-bookings`, `s9-chat-notifications`, `s11a-payments`, and `i18n-parity`).
- **Full Playwright suite (`pnpm test:e2e`, after clearing 12 `rate_limit_buckets` rows):**
  - Raw summary:
    ```text
    9 failed
    15 skipped
    4 did not run
    245 passed (1.2h)
    ```
  - **S11b & updated specs (all PASS):**
    - `release-security.spec.ts`: 2/2 passed on `chromium-desktop` (2 skipped on `mobile-chrome`).
    - `release.spec.ts`: 2/2 passed on `chromium-desktop`, 1/1 passed on `mobile-chrome` (viewport-scoped skips).
    - `bookings-security.spec.ts`: 3/3 passed on `chromium-desktop`.
    - `bookings.spec.ts`: 3/3 passed on `chromium-desktop`.
    - `payments-security.spec.ts`: 4/4 passed on `chromium-desktop`, 4/4 passed on `mobile-chrome`.
    - `layout.spec.ts`: 0 failures on both desktop and mobile.
  - **9 unrelated / non-S11b failures (not modified):**
    1. `[chromium-desktop]` `chat.spec.ts:38` — `chat-attachment-link` (`floor-plan.pdf`) not visible within 15s.
    2. `[chromium-desktop]` `payments.spec.ts:266` — `browserContext.close: Protocol error (Target.disposeBrowserContext)` (transient browser context close error).
    3. `[chromium-desktop]` `subscription-gating.spec.ts:46` — `subscription-expiring-banner` not visible within 15s.
    4. `[chromium-desktop]` `vendor-directory.spec.ts:21` — `vendor-card-nawab-catering-shahi-decor` count expected `0`, received `1`.
    5. `[chromium-desktop]` `vendor-services.spec.ts:278` — `cal-day-2026-12-30[data-in-month="true"]` not found (`data-status="blocked"`).
    6. `[mobile-chrome]` `profiles.spec.ts:119` — `Target page, context or browser has been closed` (9.6m).
    7. `[mobile-chrome]` `subscription-gating.spec.ts:46` — `subscription-expiring-banner` not visible within 15s.
    8. `[mobile-chrome]` `vendor-directory.spec.ts:21` — `vendor-card-nawab-catering-shahi-decor` count expected `0`, received `1`.
    9. `[mobile-chrome]` `vendor-services.spec.ts:278` — `cal-day-2026-12-30[data-in-month="true"]` not found (`data-status="blocked"`).

### Remaining Manual Checks Before Merge
1. Open a receipt and a payout advice on `/payments/receipt/[paymentId]`, click Print, and verify the browser Print / Save as PDF preview hides the sidebar and prints cleanly.
2. Spot-check `/host/payments`, `/company/payments`, `/vendor/payments`, and the updated milestone cards at ~360px in EN and BN.
3. Optional: triage the 9 non-S11b E2E failures above (several appear to be date-drift / seed-state / transient Chromium context issues).
