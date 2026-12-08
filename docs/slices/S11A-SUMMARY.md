=== SLICE HEADER ===
Slice: S11a — Payments Foundation, SSLCommerz & bKash Sandbox Checkout, Milestone Funding & Subscription Checkout | Branch: slice/s11a-payments-funding | Date: 2026-12-08
Goal in one sentence:
Build the secure payments ledger and server-to-server SSLCommerz and bKash checkout flows so hosts can fund event milestones, companies can fund vendor bookings (locking vendor dates and unlocking chat contacts), and users can pay for or renew subscriptions—all verified with a local mock gateway and automated tests.

What gets built (5 to 8 bullets, each as "what it is: why it matters"):
- Payments ledger table and database functions (`payments` + RPCs): stores every payment attempt and verified receipt in PostgreSQL with strict database rules so amounts always come from the server, duplicate webhooks never double-credit, and browsers can never fake or alter payment records.
- Server-only SSLCommerz and bKash gateway clients: talks directly from our Next.js server to SSLCommerz (Session, MD5 hash check, Order Validation, Transaction Query) and bKash Tokenized Checkout (Grant, Create, Execute, Query) with 6-second timeouts and zero secrets exposed to the browser.
- Webhook, callback, reconciliation, and status API routes (`/api/payments/*`): handles cross-site redirects and server-to-server Instant Payment Notifications (IPNs) even without a browser login cookie, verifies every payment directly with the gateway, and provides a reconcile safety net if an IPN is missed on localhost.
- Two-track escrow milestone funding UI: adds Pay buttons (for the next payable milestone only) and a gateway picker dialog on Host event pages (Track 1) and Company booking pages (Track 2), automatically moving the event to `in_progress`, locking vendor calendar dates (`confirmed`), unlocking chat contacts, and showing a "date is now locked" confirmation.
- Late-conflict protection (double-booking safety net): if two companies pay for the same vendor on the same date at the exact same time, exactly one booking is confirmed and the second is safely auto-cancelled with a recorded refund obligation row (processed in S11b) so no money is ever lost.
- Live subscription checkout and history on `/settings/subscription`: replaces the S10 "coming soon" placeholder with working Monthly/Annual (10x) SSLCommerz & bKash checkout, enables `/pricing` buttons for logged-in users, activates or extends plans atomically, and displays a table of the user's subscription payments.
- Payment result page (`/payments/result`) plus triggers for notifications & chat system messages: polls safely for confirmation, calls reconcile once if still pending, shows a clear receipt or retry screen, and triggers localized English/Bangla notifications (`milestone_funded`, `booking_confirmed`, `payment_refund_pending`) and chat system bubbles (`milestone_funded`, `contacts_unlocked`).
- Mock payment gateway and full automated test suite: a small local HTTP server simulating SSLCommerz and bKash (including failure modes and tampered payloads) so Vitest unit tests, a pasteable SQL check script, and Playwright E2E + security + concurrency tests can verify every money path automatically.

Database changes (new tables, columns, functions, views, triggers, in plain words):
- New enums (fixed lists of allowed words): `payment_gateway` (`sslcommerz`, `bkash`, `manual_bank`), `payment_purpose` (`subscription`, `host_escrow`, `vendor_escrow`, `refund`, `payout`), `payment_status` (`initiated`, `processing`, `succeeded`, `failed`, `cancelled`, `refunded`), plus new value `payment_refund_pending` added safely to `notification_type`.
- New table `payments`: records every checkout session, verified transaction ID, non-sensitive whitelisted gateway receipt fields, and non-sensitive metadata (like plan code and billing cycle). Enforces one live session per milestone, one live subscription session per user, and unique gateway transaction IDs.
- Updated table `escrow_milestones`: adds `funded_payment_id` linking a funded milestone to its verified `payments` row (`funded_at` already exists).
- New database functions (all `SECURITY DEFINER` with locked-down permissions):
  - For logged-in users: `create_payment_session` (milestone payment), `create_subscription_payment_session` (plan payment), `record_payment_session` (saves gateway session key once).
  - For server-only (`service_role`) handlers: `complete_payment` (atomic, race-safe, idempotent success + late-conflict refund obligation), `fail_payment` (marks failed/cancelled without ever touching succeeded rows), `get_payment_for_gateway` (safe lookup by reference or session key), and `whitelist_gateway_payload` (strips card/contact fields).
- New database triggers (after-update / after-insert, wrapped so trigger errors never cancel a payment):
  - Milestone becomes `funded` -> sends `milestone_funded` notification to payee, posts `milestone_funded` chat system message, and on milestone 1 also posts `contacts_unlocked`.
  - Booking becomes `confirmed` -> sends `booking_confirmed` notification (and critical email) to the vendor.
  - Late-conflict refund recorded -> sends `payment_refund_pending` notification to the payer.

Pages and screens added or changed:
- New `/payments/result` (with loading skeleton and error boundary): confirms payment status by polling `/api/payments/status`, runs `/api/payments/reconcile` once if still pending, and shows receipt summary, retry option, or still-confirming notice (never trusts URL parameters).
- Changed `/host/events/[id]`: Escrow section shows Track 1 milestone cards, 0% host fee + escrow protection explanation, Pay button on the next payable milestone only, disabled explanation on later milestones, gateway choice dialog, and contacts-unlocked notice.
- Changed `/company/events/[id]`, `/company/bookings`, `/company/bookings/[id]`: Track 1 payee view (commission snapshot + net payout), Track 2 Pay buttons on booking cards and detail page, pending-advance banner replaced by "date is now locked" confirmation once funded.
- Changed `/vendor/bookings/[id]`: read-only payee milestone schedule (net payout, commission, status, no pay button) and "date is now locked" confirmation once confirmed.
- Changed `/settings/subscription` and `/pricing`: removes "Online payment opens soon" text, enables subscription checkout with Monthly/Annual toggle and gateway selector, shows subscription payment history table, and routes logged-in `/pricing` CTAs to `/settings/subscription`.
- Changed `SubscriptionRequiredCard` / `SubscriptionRequiredDialog` / `EscrowMilestoneStepper` and chat/notification UIs to render the new system messages and refund-pending notification in English and Bangla.

Security rules added in this slice (plain words):
- Zero browser writes to `payments`: clients cannot insert, update, or delete payment rows directly; all writes go through validated server functions.
- Hidden gateway columns: browsers cannot read `gateway_raw_payload`, `gateway_session_key`, `gateway_val_id`, or `failure_reason` (excluded by PostgreSQL column-level SELECT grants); payer and payee can read only their own rows.
- Server-only amounts and verification: prices always come from database tables (never from the browser), every completion requires server-to-server gateway verification of status, `BDT` currency, reference, and exact 2-decimal amount, and `complete_payment` / `fail_payment` / `get_payment_for_gateway` are executable ONLY by `service_role`.
- Safe gateway payload storage & logging: `gateway_raw_payload` stores only an explicit whitelist of non-sensitive fields (never card numbers, issuers, or personal contact data); server logs record only `payment_reference` and a short outcome code.
- Production safety guard on mock URL: `src/env.ts` refuses to start if `GATEWAY_MOCK_BASE_URL` is set when `NODE_ENV=production` or `SSLCOMMERZ_IS_LIVE=true`.
- Cross-site callback safety & rate limits: `/api/payments/*` works without browser session cookies (bypassing `src/proxy.ts` auth redirects), never trusts status hints in URLs, limits body sizes, and enforces user rate limits (`10/15m` initiate, `6/min` reconcile, `30/min` status polling).

Decisions that differ from the original docs (one line each, D1, D2, ...):
- D1: Split Roadmap Slice S11 into S11a (funding, gateways, webhooks, subscription checkout, mock tests) and S11b (releases, auto-approval, cancellation tiers, refunds/payouts, ledger/receipts), and replaced stale 5%/3%/1.5% commission text in docs with the S10 3%–5% `platform_settings` rule.
- D2: Added `payments.metadata` jsonb, `escrow_milestones.funded_payment_id`, partial unique live-session indexes per milestone and per subscription user, column-scoped SELECT hiding internal gateway fields, and a strict payload whitelist function.
- D3: Implemented atomic `SECURITY DEFINER` payment RPCs (`create_payment_session`, `create_subscription_payment_session`, `record_payment_session`, service-role `complete_payment`, `fail_payment`, `get_payment_for_gateway`), sequential milestone enforcement, 30-minute stale session cleanup, and the late-conflict refund obligation rule.
- D4: Added zero-dependency `fetch` SSLCommerz and bKash clients (6s timeout, no retries), `PAYMENT_GATEWAYS_ENABLED`, and a production/live fail-loud guard on `GATEWAY_MOCK_BASE_URL`.
- D5: Added cookie-independent gateway callback/IPN routes with shared per-gateway verification functions, `POST /api/payments/reconcile`, and owner-only `GET /api/payments/status`.
- D6: Replaced the S10 subscription checkout stub with live `initiateSubscriptionCheckout` and `initiateMilestonePayment` Server Actions, removed "coming soon" copy, and added the user's subscription payments table on `/settings/subscription`.
- D7: Added exception-isolated `AFTER UPDATE`/`AFTER INSERT` triggers for `milestone_funded`, `contacts_unlocked`, `booking_confirmed`, and a new `payment_refund_pending` notification type with EN/BN translations.
- D8: Built full mobile-first escrow funding UIs, gateway picker dialog, "date is now locked" confirmations, and polling/reconcile `/payments/result` page.
- D9: Built a local mock gateway (`tests/e2e/mock-gateway`) with switchable failure/tampering modes for automated E2E tests, plus a required real-sandbox manual checklist in `docs/setup/S11A-SETUP.md`.
- D10: Enforced S1 rate limits for payment init (`10/15m`), reconcile (`6/min`), and status polling (`30/min`), while keeping webhook endpoints cheap and idempotent.
- D11: Applied the Standing Chat Header Rule (`docs/slices/S11A-SUMMARY.md`) and T1/D4 testing rules including self-cleaning `s11a-verify.sql` fixtures.

Automated tests that will be written (unit, SQL checks, end to end) and what each one protects:
- Unit tests (`tests/unit/s11a-payments.test.ts` + `i18n-parity.test.ts` + updated `s9-chat-notifications.test.ts`): protects payment reference format/length, exact 2-decimal gateway formatting, SSLCommerz hash verification against documented vectors (`tests/fixtures/sslcommerz-hash-vectors.json`), SSLCommerz & bKash response validation/error/timeout-fallback logic, `env.ts` mock-URL guard, sequential milestone & fundable-state helpers, 10x annual price helper, result-page state mapping, payload whitelisting, gateway availability, and EN/BN translation parity.
- SQL verification (`docs/sql/tests/s11a-verify.sql`): protects RLS, hidden column denial, zero client writes, service-role-only function locks, sequential & state/date checks in `create_payment_session`, 30m stale cleanup, `PAYMENT_ALREADY_IN_PROGRESS`, subscription session rules, Track 1 & Track 2 `complete_payment` effects, idempotency & replay refusal, mismatch rejection, late-conflict refund obligation & double-booking race safety, subscription activation/renewal idempotency, `fail_payment` protection of succeeded rows, trigger notification/system-message delivery & failure isolation, and payload whitelisting.
- Playwright E2E (`tests/e2e/payments.spec.ts`, `tests/e2e/payments-security.spec.ts`, updated `tests/e2e/layout.spec.ts`, `tests/e2e/subscription-gating.spec.ts`): protects full desktop & mobile SSLCommerz/bKash milestone funding, fail/cancel/retry, tampered amount/currency/hash rejection, duplicate IPN+callback idempotency, slow gateway + reconcile, sequential milestone 2 unlock, vendor date locking, double-booking auto-cancel + refund obligation, subscription monthly checkout + renewal extends end date + 10x annual price, unauthenticated callback -> login -> result flow, cross-user result isolation, proxy does not block `/api/payments/*`, 5 parallel concurrency races, and 360px mobile overflow + 44px tap targets.

What I must do before running and after running (manual steps, in order):
- Before running seed and Playwright E2E:
  1. Paste and run `supabase/migrations/0011_s11a_payments_funding.sql` in the Hosted Supabase SQL Editor.
  2. Paste and run `docs/sql/tests/s11a-verify.sql` in a fresh Supabase SQL Editor tab and confirm every check prints `PASS`.
- After automated tests pass (REQUIRED before starting Slice S11b):
  3. Obtain real SSLCommerz Sandbox and bKash Tokenized Checkout Sandbox credentials and add them to `.env.local` (following `docs/setup/S11A-SETUP.md`).
  4. Expose localhost via a public tunnel (e.g., ngrok or cloudflared) so SSLCommerz's real server-to-server IPN can reach `/api/payments/sslcommerz/ipn`, and complete 1 real SSLCommerz sandbox payment and 1 real bKash sandbox payment using their official test card/wallet numbers.
  5. Visually check the payment dialog, escrow cards, `/settings/subscription`, and `/payments/result` on a mobile screen (~360px) in English and Bangla.

Assumptions and risks:
- Assumption: Hosted dev Supabase has migrations `0001` through `0010` applied and contains dev/seed data only.
- Risk (mock vs real gateway): The local mock gateway proves all PlanKori logic, security checks, and concurrency handling, but cannot prove that live SSLCommerz/bKash sandbox field names or hash rules have not changed—so the manual real-sandbox test in `docs/setup/S11A-SETUP.md` is mandatory before S11b.
- Risk (lock ordering / deadlocks): `complete_payment` racing against `cancel_booking` could deadlock if row lock order differs; both functions strictly lock parent contract rows (`bookings` or `events`) before `escrow_milestones` and `vendors`.
- Risk (cross-site cookies): Browser POST redirects from SSLCommerz do not send `SameSite=Lax` Supabase session cookies; callback handlers never depend on the user session and redirect via `303 See Other` to `/payments/result?ref=...`.

Out of scope (not built in this slice):
- Milestone release requests, payer release approvals, and 72-hour auto-approval (S11b).
- Final-milestone completion integration, cancellation refund tiers, payee-cancellation strikes, refund/payout gateway execution, and payment ledger/receipt pages (S11b).
- Disputes (S12), manual bank deposits (`FR-PAY-009`), admin payment screens (S13), live production gateway keys, IPN IP allowlists, and the daily cron route (S14).

Planned phases (numbered list; during the work print "PHASE n/N started" and "PHASE n/N done" lines):
1. Save this slice header to `docs/slices/S11A-SUMMARY.md`, add `ErrorCode` (`PAYMENT_ALREADY_IN_PROGRESS`), update `src/env.ts`, `src/lib/utils/auth-routing.ts`, `src/proxy.ts`, and `src/lib/supabase/database.types.ts`
2. Write `supabase/migrations/0011_s11a_payments_funding.sql` and pasteable `docs/sql/tests/s11a-verify.sql`
3. Build server-only gateway clients & pure helpers (`src/lib/payments/helpers.ts`, `sslcommerz.ts`, `bkash.ts`, `process.ts`) and API route handlers (`src/app/api/payments/*`)
4. Build `src/features/payments/` (`schemas.ts`, `queries.ts`, `actions.ts`, UI components), `/payments/result` (with `loading.tsx`/`error.tsx`), update S10 subscription checkout/UI, Host/Company/Vendor milestone & booking UIs, chat/notification/email templates, and `messages/en.json` + `messages/bn.json`
5. Build the local mock gateway (`tests/e2e/mock-gateway`), write Vitest unit tests (`tests/unit/s11a-payments.test.ts` + hash vector fixture + updated S9 unit test), add `scripts/seed/s11a-payments.ts` & cleanup updates, and write/update Playwright specs (`payments.spec.ts`, `payments-security.spec.ts`, `layout.spec.ts`, `subscription-gating.spec.ts`, `simulateAdvanceFunded`)
6. Sync all affected docs (`docs/02`, `03`, `05`, `06`, `07`, `08`, `09`, `10`, `11`, `13`, `14`, `15` ADRs, `docs/sql/schema.sql`, `docs/sql/rls_policies.sql`, `.env.example`, `docs/setup/S11A-SETUP.md`)
7. Run `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm seed:dev -- --yes`, and `pnpm test:e2e`; update `docs/slices/S11A-SUMMARY.md` with final results and deliver the Slice Completion Report
=== END HEADER ===

---

## Final Status & Verification Results (2026-12-08)

- **Overall Status:** `Partial` — All TypeScript/ESLint/Vitest code, migrations, SQL verification, UI, docs, mock gateway, and Playwright specs complete; Hosted Supabase migration `0011_s11a_payments_funding.sql` not yet applied manually, so `pnpm seed:dev -- --yes` stopped at `s11a-payments` and `pnpm test:e2e` was not executed yet.
- **`pnpm typecheck` (`tsc --noEmit`):** PASS (exit code 0).
- **`pnpm lint` (`eslint`):** PASS (exit code 0, 0 errors, 0 warnings).
- **`pnpm test` (`vitest run`):** PASS — 21 test files, 224 tests passed (including `tests/unit/s11a-payments.test.ts`, `tests/unit/s9-chat-notifications.test.ts`, `tests/unit/i18n-parity.test.ts`).
- **`pnpm seed:dev -- --yes` (`tsx scripts/seed/index.ts seed --yes`):** Modules `s01`–`s10` succeeded against Hosted Supabase (`fkmfrryzdftuojxiafqc.supabase.co`); stopped in `[s11a-payments]` with:
  `Seed error: s11a-payments failed loading milestones: column escrow_milestones.funded_payment_id does not exist` (expected until `0011_s11a_payments_funding.sql` is executed in Supabase SQL Editor).
- **`pnpm test:e2e`:** Not run (blocked on `0011_s11a_payments_funding.sql` + `pnpm seed:dev -- --yes`).

### Next Actions Required from Developer
1. Execute `supabase/migrations/0011_s11a_payments_funding.sql` in Hosted Supabase SQL Editor.
2. Execute `docs/sql/tests/s11a-verify.sql` in Hosted Supabase SQL Editor and confirm all 8 checks `PASS`.
3. Run `pnpm seed:dev -- --yes` then `pnpm test:e2e` (against local mock gateway).
4. Complete real-sandbox manual checklist in `docs/setup/S11A-SETUP.md` (tunnel + 1 SSLCommerz sandbox + 1 bKash sandbox payment).
