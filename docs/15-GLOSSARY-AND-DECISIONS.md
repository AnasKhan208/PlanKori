# 15 — Glossary and Architecture Decision Log

> **Document Status:** Canonical Terminology & ADR Registry  
> **Rule:** Any new domain term or architectural change during implementation must be appended here.

---

## 1. Domain & Technical Glossary

| Term | Definition in PlanKori |
| :--- | :--- |
| **Host User (`host`)** | Individual, family, or corporate buyer who posts an event requirement (`events`), compares bids, awards one Event Management Company, and funds Track 1 escrow milestones. |
| **Event Management Company (`company`)** | Verified agency (`companies`) that bids on Host events, manages execution checklists (`event_tasks`), and sources/books Vendors via RFQs. |
| **Vendor / Service Provider (`vendor`)** | Verified specialist (`vendors`) offering Catering, Decoration, Venue, Photography, Sound/Lighting, or Transport packages (`vendor_services`). |
| **Admin (`admin`)** | PlanKori operator managing KYC verification, dispute mediation, subscription overrides, moderation, and `audit_logs`. |
| **Visitor (`visitor`)** | Unauthenticated public user (`anon` Postgres role) browsing directories and `/pricing`. |
| **Biye / Bou Bhat / Gaye Holud / Akht** | Traditional Bangladeshi wedding ceremonies: *Akht* (religious solemnization), *Gaye Holud* (pre-wedding turmeric/cultural night), *Biye* (main wedding), *Bou Bhat* (groom-side reception). |
| **BDT (`৳`)** | Bangladeshi Taka, the sole platform currency, stored as `NUMERIC(12, 2)` and formatted with South Asian grouping (e.g., `৳ 1,50,000`). |
| **NID / Trade License / TIN** | Bangladeshi KYC identity documents: National ID card (`nid_front`/`nid_back`), City Corporation/Municipality Trade License, and Tax Identification Number (`tin_certificate`). |
| **RFQ (Request for Quotation)** | Structured B2B request (`rfqs`) sent by a verified Company to a Vendor specifying event date, guest/unit count, target budget, and delivery location. |
| **Quotation** | Itemized price proposal (`quotations`) returned by a Vendor for an RFQ, supporting up to 5 counter-offer negotiation rounds. |
| **Booking** | Binding B2B contract (`bookings`) generated when a Company accepts a Vendor's quotation, locking `vendor_availability` upon Advance funding. |
| **Two-Track Escrow** | Separate milestone schedules (`escrow_milestones`) for Track 1 (`host_to_company`) and Track 2 (`company_to_vendor`), each split 30% Advance / 40% Mid / 30% Final. |
| **Commission Snapshot** | Recording the payee's subscription `commission_rate_pct` (`5.00%`, `3.00%`, `1.50%`) onto milestones at award/booking time so mid-contract plan changes don't retroactively alter agreed fees. |
| **SSLCommerz** | Bangladesh's leading payment aggregator supporting local Visa/Mastercard, bKash, Nagad, Rocket, and bank transfers; used in Sandbox mode in MVP. |
| **bKash Tokenized Checkout** | Official bKash merchant checkout flow (`grant` → `create` → `execute` → `query`) integrated directly alongside SSLCommerz. |
| **IPN (Instant Payment Notification)** | Server-to-server HTTP POST webhook sent by SSLCommerz to `/api/payments/sslcommerz/ipn`, always verified via `validationserverAPI.php`. |
| **RLS (Row Level Security)** | PostgreSQL row-level access policies enforced inside the database engine for every query, regardless of client code. |
| **`SECURITY DEFINER`** | PostgreSQL function attribute executing with owner privileges (`SET search_path = public`) to safely resolve helper lookups without RLS infinite recursion. |
| **Pre-Contract Contact Redaction** | Server-side sanitization masking BD mobile numbers (`01[3-9]...`) and emails in pre-award bids/chat to prevent off-platform circumvention. |
| **Vertical Slice** | End-to-end deliverable (`S1`–`S14`) bundling DB migration, RLS, Server Actions, UI, and tests for one user-facing capability. |

---

## 2. Architecture & Product Decision Log (ADRs)

| ADR ID | Decision | Context & Rationale | Consequences / Trade-offs |
| :--- | :--- | :--- | :--- |
| **ADR-001** | **One Account = One Role (MVP)** | Allowing one user to act simultaneously as Host, Company, and Vendor complicates RLS, sidebar navigation, and subscription billing. | Users needing dual roles register with separate emails. Multi-role workspace switching deferred to Phase 2. |
| **ADR-002** | **Server Actions for Mutations + Route Handlers for Webhooks/Cron** | Next.js Server Actions colocate Zod validation with React forms cleanly; Route Handlers are required for external POST/GET callbacks (SSLCommerz, bKash, Vercel Cron). | Keep all mutations in `src/features/*/actions.ts` returning `ActionResult<T>`. |
| **ADR-003** | **Email Auth + Resend Custom SMTP Instead of Phone SMS OTP** | Bangladesh SMS OTP costs `৳ 0.25–0.40/SMS`, violating the `\$0` free-tier constraint; Supabase's built-in SMTP caps at 2 emails/hr. | Resend Free (`100/day`) via Custom SMTP keeps auth `\$0`. Phone OTP remains `Could` (`FR-AUTH-008`). |
| **ADR-004** | **Two-Track Milestone Escrow (No Stored-Value Wallet)** | Holding open user wallet balances in Bangladesh triggers Bangladesh Bank PSO/PSP licensing requirements. | `escrow_milestones` tracks per-contract 30/40/30 state transitions without unbacked wallet balances. Live payouts require merchant aggregator split-settlement in prod. |
| **ADR-005** | **Fixed 30% / 40% / 30% Default Milestone Split** | Custom percentage builders create rounding and dispute-edge-case bugs. | All contracts use 30% Advance / 40% Pre-Event / 30% Final in MVP, keeping UI and math predictable. |
| **ADR-006** | **Commission Deducted From Payee (`5%`/`3%`/`1.5%`), 0% Host Surcharge** | Hosts in Bangladesh abandon checkouts when hit with surprise buyer convenience fees. | Encourages Host adoption while incentivizing Companies/Vendors to upgrade to Basic/Premium for lower commission. |
| **ADR-007** | **Checkout-Driven Subscription Renewal + 3-Day Grace Period** | Bangladeshi MFS/debit rails do not reliably support silent recurring auto-debit in Sandbox. | Daily cron sends 7d/1d email reminders, grants 3 days `past_due` grace, then safely falls back to `free` without deleting data. |
| **ADR-008** | **`NUMERIC(12, 2)` BDT Storage** | Floating-point `float8` introduces rounding drift in financial splits and `gross = commission + net` constraints. | Exact decimal arithmetic enforced in Postgres and rounded to 2 decimals in TypeScript. |
| **ADR-009** | **PostgreSQL-Native Rate Limiting (`rate_limit_buckets`)** | Paid Redis (Upstash) or extra external services add operational overhead/cost risk. | Single `check_rate_limit()` RPC in Postgres handles MVP traffic at `\$0` with daily cron cleanup. |
| **ADR-010** | **Strict Chat-Only Supabase Realtime Subscriptions** | Supabase Free allows max `200` concurrent Realtime connections. | Never open sockets globally; subscribe only inside `/messages/[conversationId]` and clean up on unmount. |
| **ADR-011** | **Client-Side WebP Compression Before Upload** | Supabase Free caps Storage at `1 GB` and monthly Egress at `5 GB`. | Compressing images in browser to WebP (`≤ 300 KB`) protects storage and bandwidth quotas on 4G mobile. |
| **ADR-012** | **Single Consolidated Daily Cron on Vercel Hobby** | Vercel Hobby allows max `1` Cron Job running at most once per day and caps execution at `10s`. | `/api/cron/daily-maintenance` runs once at `00:05 Asia/Dhaka`, keeping Supabase Free active (preventing 7-day pause) and processing all expiries. |
| **ADR-013** | **Local `next-intl` JSON Catalogs (`en.json` / `bn.json`)** | English MVP launch with Bangla support planned requires clean key separation from Slice 1 without paid translation SaaS. | All UI strings live in `messages/en.json` and `messages/bn.json` from `S1`. |
| **ADR-014** | **Verification Gate Required Before Transacting (Not Before Signup)** | Blocking profile creation until Admin KYC approval hurts onboarding completion. | Providers sign up, build profiles, and upload KYC (`unsubmitted` → `pending`), while bidding/RFQ/booking strictly require `verified`. |
| **ADR-015** | **72-Hour Uncontested Milestone Auto-Approval** | Payees suffer cashflow stalls when a Host/Company forgets to click "Approve Release" after a successful event. | Daily cron auto-approves `release_requested` milestones 72h post-event if no dispute is filed. |
| **ADR-016** | **Vercel Hobby Non-Commercial Boundary** | Vercel Hobby is `\$0` for student/portfolio/sandbox validation but prohibits live commercial revenue. | Run full MVP & Sandbox on Vercel Hobby (`\$0`); upgrade to Vercel Pro (`\$20/mo`) prior to enabling live commercial merchant keys. |
| **ADR-017** | **Hosted Supabase SQL Workflow (No Local Docker Requirement)** | Solo Windows developer workflow targets a hosted Supabase Free project rather than running local Docker containers via `supabase start`. | Numbered SQL migrations live in `supabase/migrations/` and are pasted into the Supabase SQL Editor (`docs/setup/S1-SETUP.md`). |
| **ADR-018** | **Dual-Mode Email Confirmation (`ON` / `OFF`) + `resendVerificationEmail` & `resetPassword`** | During local development `"Confirm email"` is toggled `OFF` in Supabase Auth, while production turns it `ON`. | `registerUser` returns `{ requiresEmailConfirm: boolean }` (`!session` after `signUp`), `loginUser` surfaces `VERIFICATION_REQUIRED` for unconfirmed accounts with a rate-limited `resendVerificationEmail` (`5/15m`, non-enumerating) button, and `/reset-password` completes via `resetPassword`. |
| **ADR-019** | **Strict Owner/Admin `profiles` `SELECT` Policy & Extended Column Guard** | Baseline `profiles_select` allowed any authenticated user to read active `profiles` rows, exposing `email` and `phone` PII. | `profiles_select` now restricts `SELECT` strictly to `id = auth.uid() OR public.is_admin()`, and `protect_profile_sensitive_columns()` also blocks non-admin edits to `deleted_at` and `email`. Cross-user display data comes from `companies`, `vendors`, or safe views. |
| **ADR-020** | **Service-Role-Only Execution for `check_rate_limit()`** | Exposing `SECURITY DEFINER` `check_rate_limit()` to `anon`/`authenticated` would let clients exhaust other users' rate-limit buckets. | `EXECUTE` on `check_rate_limit()` (and non-helper `SECURITY DEFINER` trigger functions) is revoked from `PUBLIC`, `anon`, and `authenticated` and granted solely to `service_role`. Server Actions call it via `src/lib/utils/rate-limit.ts` (`import 'server-only'`) using `createAdminClient()` with hashed IP + email keys. |
| **ADR-021** | **Authoritative Server Role Lookup From `public.profiles`** | Supabase users can update their own `auth.users.raw_user_meta_data` via client SDKs, making `user_metadata` and JWT custom user claims untrusted for authorization. | `user_metadata` is read only once by the validated `handle_new_auth_user()` signup trigger; `src/proxy.ts`, role layouts, and Server Actions always read `role` and `is_active` from `public.profiles`. |
| **ADR-022** | **Cookie-Based `next-intl` Locale (`NEXT_LOCALE`) Without URL Prefixes** | Adding `/en` and `/bn` `[locale]` route prefixes complicates App Router auth callbacks, webhook URLs, and role paths. | Locale is resolved from the `NEXT_LOCALE` cookie (falling back to `profiles.preferred_locale` for signed-in users) and persisted via `updateLocalePreference`. |
| **ADR-023** | **Next.js 16 `src/proxy.ts` Convention Replacing `src/middleware.ts`** | Next.js `16.x` deprecates the `middleware.ts` file convention and renames it to `proxy.ts` exporting `proxy(request: NextRequest)`. | Session cookie refresh and coarse route guards live in `src/proxy.ts` with identical `@supabase/ssr` `getUser()` behavior. |
| **ADR-024** | **SQL Editor Verification Scripts (`docs/sql/tests/s1-verify.sql`) + Pure Vitest Unit Suite** | Because local Docker (`supabase start`) is not used (`ADR-017`), database triggers, RLS policies, and function privileges need deterministic verification directly on hosted Postgres. | Each DB slice ships a self-cleaning SQL verification script (`docs/sql/tests/s1-verify.sql`) that prints `PASS`/`FAIL` per check in the Supabase SQL Editor, while Vitest runs fast pure TypeScript unit tests locally. |
