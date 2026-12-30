=== SLICE HEADER ===
Slice: S11c — Event & Booking Cancellations, Refund Tiers, Retention Payouts, Cascade & Provider Strikes | Branch: slice/s11c-cancellation-refunds | Date: 2026-12-26
Goal in one sentence:
Let hosts, event companies, and vendors cancel active events or bookings before the deadline with an exact refund preview first, calculate fair refunds and provider retentions automatically inside the database, cancel linked vendor bookings and release their calendar dates in one safe step, record strikes when a provider backs out, and show all refund and retention results clearly in the app and payment ledgers.

What gets built (5 to 8 bullets, each as "what it is: why it matters"):
- Shared refund & retention tier math (database + TypeScript): applies one exact rule everywhere (90% refund 31+ days before, 50% for 15–30 days, 25% for 7–14 days, 0% for 1–6 days on the funded advance only; 100% on funded mid/final milestones and on any provider cancellation) so previews, saved rows, and receipts never disagree by even 1 paisa.
- Live cancellation preview with tamper-proof hash: before anyone confirms a cancellation, the app loads exact refund, retention, commission, cascade, and strike numbers from the database with a security fingerprint (`preview_hash`) so if the date or payment state changes while the dialog is open, the cancellation stops and refreshes instead of charging a surprise amount.
- Atomic cancellation and cascade database functions: cancelling an awarded or in-progress event (by host or by company withdrawal) or cancelling a confirmed booking runs inside one database transaction—closing live payment sessions, refunding/retaining funded milestones, cancelling pending milestones, cancelling non-terminal vendor bookings and open RFQs, releasing vendor calendar dates, and locking chats safely.
- Refund settlement in two modes (`sandbox_auto` and `admin_manual`) plus S11a late-conflict settlement: simulated refunds settle immediately in sandbox mode (and wait for an admin bank reference in manual mode), and a server-only `settle_pending_refunds()` helper also settles S11a double-booking late-conflict refund obligations cleanly.
- Provider strikes and 3-strike admin alert: when a company withdraws after winning an event or a vendor cancels a confirmed/in-delivery booking, the database records 1 strike (never more than once per contract); reaching 3 strikes in 90 days notifies all admins and appears in the `admin_strike_review` view without auto-suspending anyone.
- Cancellation UI, Refund Advice receipts, and updated ledgers: adds a shared `CancellationDialog`, `RefundTierTable`, `StrikeWarning`, `RefundStatusBadge`, and `CancellationOutcomeCard`, updates `/host/events/[id]`, `/company/events/[id]`, `/company/bookings/[id]`, `/vendor/bookings/[id]`, `/host|company|vendor/payments`, and `/payments/receipt/[paymentId]` ("Refund advice"), and keeps dashboard money totals accurate after cancellations.
- Localized notifications, chat system messages, seed data, and full automated tests: adds English and Bangla alerts/emails (`contract_cancelled`, `refund_settled`, in-app `strike_threshold`) and chat notices before threads lock, adds realistic seeded cancellation/strike history, and ships unit, SQL, E2E, mobile layout, and 6 parallel race-condition tests.

Database changes (new tables, columns, functions, views, triggers, in plain words):
- Enum additions (`supabase/migrations/0013a_s11c_enum_additions.sql`): ensures `milestone_status` has `'cancelled'` and adds `'contract_cancelled'`, `'refund_settled'`, and `'strike_threshold'` to `notification_type`.
- Updated table `escrow_milestones` (`0013_s11c_cancellation_refunds.sql`): adds `retained_amount`, `retained_commission_amount`, `retained_net_payout_amount`, `cancelled_at`, and `cancellation_ref`, plus a database rule (`CHECK`) proving `refunded_amount + retained_amount = gross_amount` and `retained_commission_amount + retained_net_payout_amount = retained_amount` on every `'refunded'` milestone.
- New table `provider_strikes`: stores company withdrawals and vendor cancellations of confirmed/in-delivery bookings with Row Level Security turned on, zero direct client access, and unique indexes so one cancellation can never create two strikes.
- Updated table `platform_settings` & `payments`: seeds `refund_mode = 'sandbox_auto'` (`sandbox_auto` or `admin_manual`) with a read helper `get_refund_mode()`, adds a unique index so each milestone gets at most one cancellation refund row, and marks an original payment `'refunded'` only when settled refunds equal its full amount (partial refunds keep it `'succeeded'` and show `refunded_total` in the ledger view).
- New and updated database functions (all `SECURITY DEFINER`, strict row-locking order `event -> bookings -> milestones`, locked-down permissions): `cancellation_refund_pct`, `preview_cancellation`, extended `cancel_event`, new `company_withdraw_from_event`, extended `cancel_booking`, `service_role`-only `settle_pending_refunds`, admin-only `admin_log_refund`, updated `admin_log_payout` (for manual retention payouts), updated `complete_payment` (late-conflict recovery if a payment clears right after cancellation), and updated `get_receipt`.
- New & updated safe views (`security_barrier = true`): new admin-only `admin_strike_review`, updated `company_awarded_events` (so companies can still see cancelled events and outcomes), and updated `my_payment_ledger` & `my_escrow_milestones_ledger` (refund totals and retention amounts).
- Updated database triggers (error-isolated so notification issues never break money writes): updated S9 event/booking/bid triggers and S11a refund triggers plus a new `trg_s11c_payments_refund_settled_notify` trigger for `contract_cancelled`, `refund_settled`, and chat notices (`cancelled_by_payer`, `cancelled_by_payee`, `refund_settled`, `strike_recorded`) appended before conversations lock.

Pages and screens added or changed:
- Changed `/host/events/[id]`: adds "Cancel Event" with live tier preview for `awarded` and `in_progress` events, shows blocked reasons when on/after the event date or while a release is pending, and shows `CancellationOutcomeCard` after cancellation.
- Changed `/company/events/[id]`: adds "Withdraw from Event" with 100% refund preview and strike warning (or blocked reason), and renders cancelled event details & money outcome instead of 404.
- Changed `/company/bookings/[id]`, `/vendor/bookings/[id]`, and booking cards: replaces the old S8 funded-cancel notice with the live `CancellationDialog` (tier table for company, 100% refund + strike warning for vendor), shows blocked reasons for ineligible states (`delivered`, company `in_delivery`, pending release, or on/after date for company), and shows `CancellationOutcomeCard` on cancelled bookings.
- Changed `/host/payments`, `/company/payments`, and `/vendor/payments`: adds a dedicated Refunds section with pending/settled badges (`RefundStatusBadge`), sandbox refund banner, and clearly labeled retention payout rows; keeps dashboard KPIs (`/host|company|vendor/dashboard`) accurate after cancellations.
- Changed `/payments/receipt/[paymentId]`: supports refund rows as printable "Refund advice" (never exposing provider commissions) and supports retention payout rows with retained gross/commission/net breakdown.

Security rules added in this slice (plain words):
- Zero browser writes to `provider_strikes`, `payments`, or any new `escrow_milestones` columns; every amount is computed inside PostgreSQL from stored milestone data and never accepted from the browser.
- Strict party and admin checks: strangers cannot preview or cancel someone else's event or booking, only admins can call `admin_log_refund` or read `admin_strike_review`, and only `service_role` can run `settle_pending_refunds`.
- Tamper-resistant preview hash (`PREVIEW_CHANGED`): any change to dates, milestone status, bookings, or refund mode between opening the dialog and clicking Confirm aborts safely and forces a fresh preview.
- Contact privacy and redaction: cancellation reasons (10–500 chars) pass through `redact_contact_info()`, notification parameters never include personal contact details, and refund advices hide provider commissions.
- Rate limits via the S1 helper: 60 cancellation previews per hour and 10 cancel/withdraw actions per hour per user.

Decisions that differ from the original docs (one line each, D1, D2, ...):
- D1: Scoped S11c to cancellations, refund/retention math, settlement, cascade, strikes, previews, and ledgers; excluded disputes/mutual-cancel/force-majeure (S12–S13), admin UI screens (S13), real gateway refund API calls (live launch), and clone-event.
- D2: Defined exact who/when/cascade/blocked rules in `Asia/Dhaka` (`days_before >= 1` for host/company cancels and company withdrawals; vendor can cancel `confirmed`/`in_delivery` any time with a strike; event cancel cascades payer tiers to non-terminal bookings, leaves `delivered`/`completed` untouched, and blocks on any `release_requested`/`approved_for_release`/`disputed` milestone).
- D3: Locked one shared refund/retention math rule (`cancellation_refund_pct` in SQL & TypeScript tested against one JSON vector fixture) clarifying that tiers apply only to the funded advance, while funded mid/final milestones and payee cancellations refund 100%.
- D4: Added `escrow_milestones` retention/cancellation columns + math `CHECK`, `provider_strikes` table (zero client grants, unique anti-duplicate indexes), `platform_settings.refund_mode` (`sandbox_auto`/`admin_manual`) + `get_refund_mode()`, cancellation refund partial unique index, and full-vs-partial original payment status handling.
- D5: Built `preview_cancellation`, extended `cancel_event` and `cancel_booking` (preserving pre-award/pending_advance compatibility), added `company_withdraw_from_event`, `PREVIEW_CHANGED` hash guard, `settle_pending_refunds` (`service_role` only, including S11a late-conflict refunds), `admin_log_refund`, and late-conflict recovery in `complete_payment`.
- D6: Recorded strikes on company withdrawals and vendor `confirmed`/`in_delivery` cancellations with a 90-day 3-strike in-app admin alert (`strike_threshold`, no email, no auto-suspension) and admin-only `admin_strike_review` view.
- D7: Added critical-email `contract_cancelled` and `refund_settled` notification types, updated `notification_requires_email`, and added localized EN/BN chat system messages (`cancelled_by_payer`, `cancelled_by_payee`, `refund_settled`, `strike_recorded`) appended before locking threads.
- D8: Built shared `CancellationDialog`, `RefundTierTable`, `CancellationOutcomeCard`, `RefundStatusBadge`, and `StrikeWarning`, wired all 4 contract pages + blocked-state messages, added Refunds sections and "Refund advice" receipts, and kept dashboard KPIs accurate.
- D9: Applied rate limits of 60/hr for preview and 10/hr for cancel/withdraw actions.
- D10: Synced all affected docs (`03`, `05`, `09`, `10`, `11`, `13`, `14`, `15` ADRs `ADR-082+`), `schema.sql`, `rls_policies.sql`, and `docs/setup/S11C-SETUP.md`.
- D11: Applied the Standing Chat Header Rule (`docs/slices/S11C-SUMMARY.md`) and self-cleaning SQL/Playwright testing rules (`s11cv-` marker).

Automated tests that will be written (unit, SQL checks, end to end) and what each one protects:
- Unit tests (`tests/unit/s11c-cancellation-refunds.test.ts` + updates to `s8-bookings`, `s9-chat-notifications`, `s11b-release-ledger`, `i18n-parity`): protects `cancellationRefundPct` & milestone split math against `tests/fixtures/cancellation-refund-vectors.json`, exact sum invariants, eligibility matrix by role/status/date, blocked states, cascade planning, preview hash stability & `PREVIEW_CHANGED`, 90-day 3-strike window math, ledger refund/retention totals, and EN/BN translation parity.
- SQL verification (`docs/sql/tests/s11c-verify.sql`): protects zero client DML on `provider_strikes`/payments/new milestone columns, all boundary vectors, preview-vs-execution parity, 45/20/10/3-day host cancels + cascade + date release + RFQ cancel + chat lock + live session close, on/after-date & pending-release blocks, released-milestone preservation, `in_progress` cancel, company withdrawal + strike, vendor vs company booking cancels, `PREVIEW_CHANGED`, reason redaction, idempotency, `sandbox_auto` vs `admin_manual` + `admin_log_refund`, `settle_pending_refunds` incl. S11a late-conflict, full vs partial original payment status, 3-strike 90-day admin alert & `admin_strike_review` admin isolation, and `complete_payment`/`create_payment_session` on cancelled contracts.
- Playwright E2E (`tests/e2e/cancellation.spec.ts`, `tests/e2e/cancellation-security.spec.ts`, updates to `bookings.spec.ts` and `layout.spec.ts`): protects 45/20/10/3-day host cancel UI & ledgers & public vendor calendar availability & chat lock, company/vendor booking cancels, company withdrawal, 3-strike admin alert & review view, `PREVIEW_CHANGED` reload flow, blocked-state UI, `admin_manual` + `admin_log_refund`, S11a late-conflict settlement into ledger, dashboard consistency, role blocking, 6 parallel concurrency races, and 360px mobile overflow + 44px tap targets.

What I must do before running and after running (manual steps, in order):
- Before running `pnpm seed:dev -- --yes` and `pnpm test:e2e`:
  1. Paste and run `supabase/migrations/0013a_s11c_enum_additions.sql` in the Hosted Supabase SQL Editor.
  2. Paste and run `supabase/migrations/0013_s11c_cancellation_refunds.sql` in the Hosted Supabase SQL Editor.
  3. Paste and run `docs/sql/tests/s11c-verify.sql` in a fresh Supabase SQL Editor tab and verify every check prints `PASS`.
- After automated tests pass:
  4. Open a Refund Advice page on `/payments/receipt/[paymentId]`, click Print, and visually check the browser Print / Save as PDF preview.
  5. Spot-check the `CancellationDialog`, cancelled event/booking cards, and ledger Refunds sections on a narrow mobile screen (~360px) in English and Bangla.

Assumptions and risks:
- Assumption: Hosted dev Supabase already has migrations `0001` through `0012` applied and holds dev/seed data only.
- Risk (deadlock & late-conflict race): `complete_payment` locks `payments` before contracts while cancellation locks contracts before closing live sessions; `0013` avoids AB-BA deadlocks by using `FOR UPDATE SKIP LOCKED` when cancelling live payment sessions and allows `complete_payment` to route a `failure_reason = 'contract_cancelled'` verified gateway capture into the S11a late-conflict refund obligation rule so money is never lost or doubled.
- Risk (trigger overlap): S11a's refund triggers fired `"conflicting payment"` on any `'refunded'` milestone or `'refund'` payment; `0013` scopes them strictly to non-cancellation late conflicts so normal cancellations emit only `contract_cancelled` and `refund_settled`.
- Risk (existing S8 test): `tests/e2e/bookings.spec.ts` and `tests/unit/s8-bookings.test.ts` previously asserted confirmed bookings could not be cancelled in S8; both will be updated to S11c rules and explicitly listed in the final report.

Out of scope (not built in this slice):
- Disputes, mutual cancellation, and force-majeure workflows (Slices S12–S13).
- Admin UI screens for manual refund logging, strike review, and switching `refund_mode` (Slice S13 — `refund_mode` is switched by SQL for now).
- Real SSLCommerz/bKash gateway refund API calls (live-launch task; MVP records simulated or admin-logged refunds in the ledger).
- Automatic provider suspension on 3 strikes (admins review manually).
- Scheduling `settle_pending_refunds` in daily cron (Slice S14), clone-event / invite-backup-provider flows, and CSV exports.

Planned phases (numbered list; during the work print "PHASE n/N started" and "PHASE n/N done" lines):
1. Save this header to `docs/slices/S11C-SUMMARY.md`, create the shared refund vector fixture `tests/fixtures/cancellation-refund-vectors.json`, update `src/lib/supabase/database.types.ts`, `src/lib/utils/action-result.ts`, `src/lib/utils/currency.ts`, `src/lib/payments/helpers.ts`, `src/lib/constants/state-transitions.ts`, notification/chat schemas, and email templates.
2. Write `supabase/migrations/0013a_s11c_enum_additions.sql`, `supabase/migrations/0013_s11c_cancellation_refunds.sql`, `docs/sql/tests/s11c-verify.sql`, `docs/setup/S11C-SETUP.md`, and sync `docs/sql/schema.sql` & `docs/sql/rls_policies.sql`.
3. Implement S11c Server Actions (`previewCancellation`, extended `cancelEvent`, `companyWithdrawFromEvent`, extended `cancelBooking`), Zod schemas, and updated event/booking/payment/dashboard queries (`src/features/events`, `bookings`, `payments`, `rfq`).
4. Build S11c UI components (`CancellationDialog`, `RefundTierTable`, `CancellationOutcomeCard`, `RefundStatusBadge`, `StrikeWarning`), wire all event, booking, ledger, receipt, and dashboard screens, and add complete EN/BN translations (`messages/en.json`, `messages/bn.json`).
5. Write Vitest unit tests (`tests/unit/s11c-cancellation-refunds.test.ts` + updates), `scripts/seed/s11c-cancellations.ts` + cleanup/helpers in `scripts/seed/admin-users.ts`, and Playwright E2E + concurrency security + layout specs (`cancellation.spec.ts`, `cancellation-security.spec.ts`, updated `bookings.spec.ts`, `layout.spec.ts`).
6. Sync all affected docs (`docs/03`, `05`, `09`, `10`, `11`, `13`, `14`, and new ADRs `ADR-082`+ in `docs/15-GLOSSARY-AND-DECISIONS.md`).
7. Run `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm seed:dev -- --yes`, and `pnpm test:e2e`; update `docs/slices/S11C-SUMMARY.md` with final status and results, and output the Slice Completion Report.
=== END HEADER ===

## Final Status (2026-12-29)
- **Code, migrations (`0013a`/`0013`), SQL verify (`s11c-verify.sql`), seed (`s11c-cancellations.ts`), docs, ADRs (`ADR-082`–`ADR-087`), unit tests, and S11c Playwright specs:** **ALL GREEN** on branch `slice/s11c-cancellation-refunds`.

### Verification Results
- `supabase/migrations/0013a_s11c_enum_additions.sql` & `0013_s11c_cancellation_refunds.sql`: **APPLIED** in Hosted Supabase SQL Editor (0 errors; fixed 5 `jsonb_array_elements(... -> 'refund_payment_ids')` `value::text::uuid` casts to `jsonb_array_elements_text(...)` `value::uuid`).
- `docs/sql/tests/s11c-verify.sql`: **ALL PASS** (10/10 checks in Hosted Supabase SQL Editor; fixed `check_7` `DUPLICATE_RFQ`/date window + `check_9` `track = 'host_to_company'` filters + cross-admin notification cleanup).
- `pnpm seed:reset -- --yes`: **PASS** (exit 0; deleted 63 `*@plankori.test` accounts and 8 storage objects).
- `pnpm seed:dev -- --yes`: **PASS** (exit 0; all seed modules `s01`–`s11c` completed cleanly).
- `tests/e2e/layout.spec.ts`: **PASS** (84/85 in initial run + `layout.spec.ts:819` desktop & mobile PASS in re-run; `test.setTimeout(240_000)` added for Next.js dev compile).
- `tests/e2e/bookings.spec.ts`: **PASS** (`ok 2`, `ok 3`, `ok 4` desktop + `ok 13` mobile; 2 desktop-only skipped on mobile).
- `tests/e2e/cancellation-security.spec.ts`: **PASS** (`ok 2` RLS/privileges + `ok 3` all 6 concurrency races; 2 desktop-only skipped on mobile).
- `tests/e2e/cancellation.spec.ts`: **PASS** (`3 skipped / 4 passed (4.6m)` — `ok 1` setup, `ok 2` 45/20/10/3d host cancels + cascade + dates released + chat lock + ledgers + receipts, `ok 3` company cancel + vendor cancel + company withdrawal + `PREVIEW_CHANGED` reload, `ok 4` blocked cases + `admin_manual` + `admin_log_refund` + late-conflict settlement + 3-strike admin threshold alert).

### Fixes Applied During E2E Verification
- `src/features/payments/queries.ts`: added explicit `.error` check + non-PII `console.error` in `getHostPaymentsLedger` so transient PostgREST errors never silently render `৳ 0.00`.
- `scripts/seed/admin-users.ts`: filtered `track === 'host_to_company'` in `createFundedTrack1AndTrack2ChainWithAdmin`; added 10-min `SCOPED_CLIENT_CACHE` + rate-limit retry in `createScopedUserClientForSeedHelper`; auto-shifted short event/service dates (`< 12d`) after booking setup.
- `tests/e2e/bookings.spec.ts`: updated S8 `pending_advance` cancel selectors to `cancellation-reason-input` / `confirm-cancellation-btn` (kept `audit_logs.action === 'booking_cancelled'` for `pending_advance`); raised visibility timeouts to `30s` for hosted Supabase refreshes.
- `tests/e2e/cancellation-security.spec.ts`: accepted both valid atomic outcomes in Race 3 (`cancel_event` wins OR `complete_payment` wins first -> `PREVIEW_CHANGED`); fixed Race 5 admin alert check to match `n.entity_id === b5a.vendor.vendorId`.
- `tests/e2e/cancellation.spec.ts`: filtered `track === 'host_to_company'` on `readMilestonesForEventWithAdmin`; waited for initial 90% preview (`cancellation-preview-totals`) before shifting date in `PREVIEW_CHANGED` test; raised refresh timeouts to `30s`.
- `tests/e2e/layout.spec.ts`: set `test.setTimeout(240_000)` on `layout.spec.ts:819`.
