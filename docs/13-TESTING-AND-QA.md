# 13 — Testing, QA Plan & Bangladeshi Seed Data

> **Document Status:** Canonical Quality Assurance & Seeding Plan  
> **Cost Constraint:** 100% free open-source tooling (Vitest + React Testing Library + Hosted Supabase SQL Verification + `tsx` Seed Scripts + Playwright).

---

## 1. Testing Strategy (3-Layer Pyramid)

| Layer | Tooling | Scope & Purpose | Execution Cadence |
| :--- | :--- | :--- | :--- |
| **1. Unit Tests** | `Vitest` + `@testing-library/react` (`pnpm test`) | Zod validation schemas, BDT currency/commission math (`30/40/30`), state-transition guards, BD phone redaction regex, pro-rata upgrade calculation. | Fast (`< 5s`); run on every slice edit. |
| **2. Integration & RLS Tests** | Hosted Supabase SQL Editor (`docs/sql/tests/*.sql`) + Playwright API Security Specs (`tests/e2e/security.spec.ts`) | Multi-role PostgreSQL RLS & trigger verification scripts (`s1-verify.sql`, `s2-verify.sql`) plus live PostgREST/`supabase-js` negative security assertions against the Hosted Supabase dev project. | Run SQL scripts when modifying DB/RLS; run API security specs on every slice. |
| **3. End-to-End (E2E) Tests** | `Playwright` (`chromium-desktop` `1280×800` + `mobile-chrome` Pixel 5 `393×851`) (`pnpm test:e2e`) | Golden paths, negative security checks, and responsive/touch-target checks against local Next.js (`http://localhost:3000`) + the **Hosted Supabase dev project** (`ADR-033`). Uses unique `*@plankori.test` data with run-id suffixes, cleans up in `afterAll`, and caches per-role `.auth/*.json` `storageState` for 30 minutes so the `10 / 15m` login rate limit stays intact. | **Every slice (`S1`–`S14`)** must add or update Playwright specs for its golden path and negative security checks (`Decision D4`). |

---

## 2. What to Test Per Slice (`S1`–`S14`)

> **Mandatory Per-Slice Automation Rule (`Decision D4`):** Every slice must add or update Playwright E2E + negative security specs in `tests/e2e/` and pass on both `chromium-desktop` and `mobile-chrome`. Manual QA items requested from the developer are strictly limited to what cannot be automated: visual polish/aesthetics, real physical mobile feel, real email delivery in inbox, and real hosted sandbox payment gateway pages (SSLCommerz / bKash UI).

| Slice | Unit Checks | RLS & Server Integration Checks | Automated Playwright E2E Specs |
| :--- | :--- | :--- | :--- |
| **S1** Setup + Auth | Password & registration Zod schema; role whitelist rejects `'admin'`; `getDashboardPathForRole`; safe redirect helper; `en`/`bn` key parity | `docs/sql/tests/s1-verify.sql` + `security.spec.ts` (`check_rate_limit` anon block) | `auth.spec.ts` + `layout.spec.ts`: visitor landing, UI host signup→login, cross-role & anon redirects, logout, wrong password, neutral forgot-password, tampered `'admin'` signup→`'host'`, Bangla locale persistence |
| **S2** Profiles + KYC | BD phone regex (`01[3-9]...`), slug sanitizer, 5 MB file check, storage URL ownership | `docs/sql/tests/s2-verify.sql` + `security.spec.ts` (`companies` leak block, safe `public_*` views, `verification-docs` isolation, non-admin RPC/column-guard blocks, `portfolio-media` host block) | `profiles.spec.ts` + `kyc.spec.ts` + `layout.spec.ts`: host `+880` phone normalization & division/district cascade, avatar upload, company slug edit + duplicate/reserved rejection, `company_free` 6-photo cap, vendor category edit, full KYC approve & reject→reupload→approve flows |
| **S3** Host Events | Date rules (`bidding_deadline < event_date`), `budget_max >= budget_min` | Host B cannot update/delete Host A's event; Host Free blocked on 3rd publish | Mobile & desktop event creation + attachment upload + quota/RLS checks |
| **S4** Company Jobs & Bids | Bid schema (`proposed_amount > 0`), contact redaction | Unverified company blocked from bidding; Company B `SELECT bids` returns 0 competitor rows | Company filters Dhaka events → submits structured bid; competitor isolation check |
| **S5** Comparison & Award | 30/40/30 milestone split & commission rounding | Non-host cannot award; awarding atomically rejects other bids & locks event | Side-by-side comparison → invite → award event |
| **S6** Vendor Directory & Services | Service cap check, `pricing_unit` validation | `vendor_free` blocked activating 3rd service; `booked` date cannot be freed manually | Directory filter by division + category + available date |
| **S7** RFQ & Negotiation | Max 5 negotiation round limit, line-item total match | Unrelated vendor cannot read RFQ; accepting quote creates `bookings` + 3 milestones | Company sends RFQ → Vendor quotes → 1 counter-offer → Accept |
| **S8** Bookings & Checklist | Task status transitions, booking state guard | `vendor_availability` flips to `'booked'` on confirm; Host only sees `is_visible_to_host = true` | Company builds checklist → Vendor marks `delivered` |
| **S9** Chat & Notifications | BD phone/email redaction (`017...`, `+88018...`, email) | Non-participant cannot `SELECT`/`INSERT` messages; locked thread rejects messages | Two-context Realtime chat delivery + unread badge reset |
| **S10** Subscriptions & Gating | Annual (`10×`), `[3.00, 5.00]` commission bounds, cron-independent `effective_plan`, oldest-3 service pause | RLS/privilege probes on `platform_settings` & billing tables + 4 concurrency tests (host 4/5 publish race, parallel `activate_subscription`, parallel `process_subscription_expiries`, commission change vs `award_event_to_bid`) | `/pricing` EN/BN toggle, host 5/5 paywall + admin grant, company/vendor gating, `3.00%`→`4.25%` commission snapshot isolation (`docs/sql/tests/s10-verify.sql`) |
| **S11a** Payments & Funding | `s11a-payments.test.ts` (SSLCommerz MD5 vectors, `PKP-*` reference format, paisa comparison, whitelisting, contract & sequence helpers, subscription prices) | `docs/sql/tests/s11a-verify.sql` + `payments-security.spec.ts` (RLS/hidden columns/no direct DML, service-role RPC block, tampered signatures, replay block, auth/ownership on reconcile/status, 5 concurrency tests) | `payments.spec.ts` + `layout.spec.ts` + `subscription-gating.spec.ts` against local `tests/e2e/mock-gateway` (`s11a-payments.ts`): Track 1 & Track 2 SSLCommerz/bKash flows, fail/cancel/retry, slow-response reconcile, late-conflict refund obligation, monthly/annual subscription checkout, unauth callback + proxy bypass (real SSLCommerz/bKash sandbox pages verified manually) |
| **S11b** Escrow Release, Completion & Ledger | `s11b-release-ledger.test.ts` (release eligibility, Asia/Dhaka date-gated 72h auto-approval, `sandbox_auto`/`admin_manual` settlement states, 30/40/30 commission invariance, 6-condition completion readiness, paisa ledger totals, masked trx & receipt party labels, release note Zod bounds) + updated `s8-bookings`, `s9-chat-notifications`, `s11a-payments` unit specs | `docs/sql/tests/s11b-verify.sql` + `release-security.spec.ts` (non-payee/non-payer/non-admin blocks, `process_auto_approvals`/`settle_milestone_release`/revoked S8 RPC blocks, no direct DML on new columns, `get_receipt` & ledger privacy, note redaction, 5 concurrency races) + updated `bookings-security.spec.ts` | `release.spec.ts` + updated `bookings.spec.ts` & `layout.spec.ts` (`s11b-release.ts` seed): Track 1 & 2 release/approval, open-booking completion guard, 72h countdown & `process_auto_approvals`, `admin_manual` + `admin_log_payout`, `/host/payments`, `/company/payments`, `/vendor/payments`, printable `/payments/receipt/[paymentId]`, dashboard KPIs |
| **S11c** Cancellation Tiers, Refunds & Strikes *(Next Task)* | Cancellation refund-tier math & payee strike threshold bounds | Refund execution & payee strike security checks | Host/Company/Vendor cancellation tiers, late-conflict refund settlement, awarded-event cancellation |
| **S12** Reviews & Disputes | Rating bounds `1..5`, split sum `refund + release == gross` | Cannot review before `completed`; duplicate review blocked; dispute freezes milestone | Post-completion 2-way reviews + dispute filing with evidence |
| **S13** Admin Panel | Audit log payload formatting | Non-admin gets `FORBIDDEN` on `/admin/*` & admin actions | Admin approves KYC, resolves split dispute, inspects audit log |
| **S14** Analytics & Cron | Cron expiration date math (`Asia/Dhaka`) | Cron rejects requests missing valid `CRON_SECRET` | Full Playwright golden path (Host→Company→Vendor→Escrow→Review) |

---

## 3. Automated & Manual QA Checklist (Per Slice)

### Automated Gate (Must Pass Before Completing Any Slice)
- [ ] **Types & Lint:** `pnpm typecheck` and `pnpm lint` pass with 0 errors.
- [ ] **Unit Suite:** `pnpm test` passes all Vitest unit tests.
- [ ] **Migrations & SQL Verification:** New SQL migrations in `supabase/migrations/` and SQL checks in `docs/sql/tests/` pass in the Hosted Supabase SQL Editor (when DB/RLS changes). SQL verify fixtures must satisfy all `CHECK` constraints, `NOT NULL` columns, `UNIQUE`/partial unique indexes, FKs, and triggers across migrations `0001` through the latest slice, clean up by fixed markers before and after execution (including on failure), and be mentally dry-run against the latest migrations before delivery.
- [ ] **Seed & Playwright E2E (`chromium-desktop` + `mobile-chrome`):** `pnpm seed:dev -- --yes` and `pnpm test:e2e` pass with zero horizontal overflow, `≥ 44px` mobile primary touch targets, golden path coverage, and negative RLS/API security assertions.

### Manual Developer QA (Strictly Non-Automatable Checks Only)
- [ ] **Visual & Mobile Feel:** Typography, spacing, Bangla font rendering aesthetics, and touch ergonomics on a real device/viewport.
- [ ] **Real Email Delivery:** Actual Resend SMTP inbox delivery & link rendering (when `"Confirm email"` is toggled `ON` or testing `S9` transactional emails).
- [ ] **External Sandbox Payment Pages:** Real SSLCommerz Sandbox and bKash Tokenized Checkout hosted pages (`S10`/`S11`).

### Test & Seed Commands Reference
| Command | Purpose |
| :--- | :--- |
| `pnpm test` | Run Vitest unit tests (`tests/unit/`) |
| `pnpm seed:dev -- --yes` | Idempotently seed/update `@plankori.test` accounts & data (requires `ALLOW_DEV_SEED=true`) |
| `pnpm seed:reset -- --yes` | Delete **only** `*@plankori.test` accounts, storage objects, and rows (requires `ALLOW_DEV_SEED=true`) |
| `pnpm test:e2e` | Run Playwright setup + `chromium-desktop` + `mobile-chrome` suites |
| `pnpm test:e2e:ui` | Open Playwright interactive UI runner |
| `pnpm test:e2e:headed` | Run Playwright in visible Chromium windows |

---

## 4. Realistic Bangladeshi Seed Data Plan (`scripts/seed/`)

> **Implementation (`ADR-033`):** Seed and reset scripts live strictly in `scripts/seed/` (never imported by `src/`), read `SUPABASE_SERVICE_ROLE_KEY` and `SEED_USER_PASSWORD` from `.env.local` (never hard-coded or printed), print the target Supabase project URL host, and require `ALLOW_DEV_SEED=true` + `--yes`. Each slice registers its own seed module in `scripts/seed/index.ts` (starting with `s01-s02-accounts-profiles.ts`; future slices add `s03-events.ts`, `s06-vendor-services.ts`, etc.).

### 4.1 Seeded Test Accounts (Hosted Dev Project — Password from `SEED_USER_PASSWORD` in `.env.local`)
| Role | Email | Persona / Entity Name | Division / District | Plan & Verification |
| :--- | :--- | :--- | :--- | :--- |
| `admin` | `admin@plankori.test` | Nusrat Jahan (Platform Admin) | Dhaka / Dhaka | Admin (`profiles.role = 'admin'`) |
| `host` | `host.dhaka@plankori.test` | Farhana Rahman | Dhaka / Dhaka (Dhanmondi) | `host_free` (4/5 lifetime published events used) |
| `host` | `host.corp@plankori.test` | Grameen Tech Events Team | Chattogram / Chattogram | `host_monthly` (+20d active) |
| `company` | `company.utsab@plankori.test` | Utsab Architects BD | Dhaka / Dhaka (Banani) | `company_pro` (+4d expiring-soon banner), `verified` |
| `company` | `company.shonar@plankori.test` | Shonar Bangla Events | Dhaka / Gazipur | `company_pro` (+20d active), `verified` |
| `company` | `company.pending@plankori.test` | Sylhet Royal Planners | Sylhet / Sylhet | `company_free`, `pending` + 3 generated KYC PNGs (`nid_front`, `nid_back`, `trade_license`) |
| `vendor` | `vendor.nawab@plankori.test` | Nawab Catering & Shahi Decor (`catering`) | Chattogram / Chattogram | `vendor_pro` (+20d active), `verified` |
| `vendor` | `vendor.chaya@plankori.test` | Chaya Chobi Wedding Films (`photography-cinema`) | Dhaka / Dhaka (Mirpur) | `vendor_pro` (+30d active), `verified` |
| `vendor` | `vendor.dhoni@plankori.test` | Dhoni Pro Sound & LED (`sound-lighting`) | Dhaka / Dhaka | `vendor_pro` (+5d active), `verified` |
| `vendor` | `vendor.poribohon@plankori.test` | Royal Wedding Fleet BD (`transport-fleet`) | Sylhet / Sylhet | `vendor_free` (`accepts_rfqs = false`), `verified` |

### 4.2 Planned Seed Modules for Upcoming Slices (`S3+`)
1. **Biye & Reception — Dhanmondi/Sena Malancha, Dhaka (`s03-events.ts`):** 450 guests, Budget `৳ 8,00,000 – ৳ 12,00,000`, status `published` (open for bidding QA).
2. **Gaye Holud Night — Banani, Dhaka:** 250 guests, Budget `৳ 2,50,000 – ৳ 3,50,000`, status `awarded` (awarded to *Utsab Architects BD*, ready for RFQ/Escrow QA).
3. **Corporate Annual Gala & Awards — Agrabad, Chattogram:** 300 guests, Budget `৳ 5,00,000 – ৳ 7,00,000`, status `in_progress` (with active vendor bookings & execution checklist).
4. **Tea-Garden Executive Retreat — Sreemangal, Sylhet:** 120 guests, Budget `৳ 3,00,000 – ৳ 4,50,000`, status `published` (`is_invite_only = true`).
5. **1st Birthday Celebration — Uttara Sector 7, Dhaka:** 90 guests, Budget `৳ 80,000 – ৳ 1,20,000`, status `completed` (with seeded 2-way reviews).
6. **University Open-Air Concert — Gazipur:** 1,200 guests, Budget `৳ 6,00,000 – ৳ 9,00,000`, status `published`.

### 4.3 Planned Bangladeshi Vendor Services (`S6+`, BDT Pricing)
- *Nawab Catering:* `"Royal Old Dhaka Kacchi & Borhani Package"` (`per_plate`, `৳ 750`, min 150, max 2,000); `"Shahi Floral Biye Stage & Palki"` (`per_event`, `৳ 85,000`).
- *Chaya Chobi Wedding Films:* `"Full Biye + Holud 2-Day Drone & Cinema"` (`per_event`, `৳ 1,10,000`); `"Corporate Conference Coverage"` (`per_day`, `৳ 35,000`).
- *Dhoni Pro Sound & LED:* `"Outdoor Concert Line-Array + P3 LED Wall"` (`per_day`, `৳ 95,000`).
- *Royal Wedding Fleet BD:* `"Vintage Bride Car + 2x Hiace Guest Shuttle"` (`per_day`, `৳ 28,000`).

## S11c Verification Coverage
- **Unit (`tests/unit/s11c-cancellation-refunds.test.ts`):** All 22 vectors in `tests/fixtures/cancellation-refund-vectors.json`, paisa sum exactness, eligibility matrix, cascade planner, 90-day 3-strike window, ledger totals (incl. 0% refund at 1–6d and settled vs pending retention payouts), localized EN/BN parity, email templates.
- **SQL Editor (`docs/sql/tests/s11c-verify.sql`):** Self-cleaning (`'s11cv-'` marker) 10-check verification covering privileges/RLS, tier boundaries, preview parity, 45/20/10/3d host cancels + cascade + date release + RFQ cancel + live session close + chat lock, idempotency, blocked states, company withdrawal, booking cancels + 3-strike alert, `admin_strike_review`, `admin_manual` + `admin_log_refund`, math CHECKs, late-conflict + `settle_pending_refunds`.
- **Playwright:** `tests/e2e/cancellation.spec.ts` (desktop), `tests/e2e/cancellation-security.spec.ts` (API/RLS + 6 concurrency races), `tests/e2e/layout.spec.ts` (360px overflow + >=44px tap targets), updated `tests/e2e/bookings.spec.ts`.
