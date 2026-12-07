# PlanKori — AI Coding Agent Project Rules

> **Scope:** Authoritative rules for every future implementation session in `c:\PlanKori`.  
> **Non-Negotiable:** Never improvise past `/docs`. Build **one vertical slice at a time** cleanly and securely.

---

## 1. Project Identity & Fixed Tech Stack

- **Product:** PlanKori — Three-sided Event Management Marketplace for Bangladesh (`host`, `company`, `vendor`, plus `admin`).
- **Currency & Locale:** `BDT` (`৳`), `Asia/Dhaka` (`UTC+6`), English UI with `next-intl` Bangla (`bn`) support.
- **Locked Stack (Do NOT swap or add competing frameworks):**
  - **Frontend:** Next.js (App Router) + TypeScript (`strict: true`) + Tailwind CSS + `shadcn/ui` + `next-intl`
  - **Backend / DB:** Supabase (PostgreSQL 15+, Auth via `@supabase/ssr`, Storage, Realtime, RLS, Edge Functions)
  - **Validation:** `zod` + `react-hook-form`
  - **Payments:** SSLCommerz Sandbox & bKash Tokenized Checkout Sandbox
  - **Email:** Resend (Free tier + Custom SMTP)
  - **Hosting:** Vercel (Hobby plan)
  - **Testing:** Vitest + React Testing Library + Hosted Supabase SQL Verification Scripts (`docs/sql/tests/*.sql`) + Playwright

---

## 2. Zero-Cost Free-Tier Law (`\$0 / month`)

1. **No Paid Services:** Never add Redis/Upstash, SMS OTP gateways, Algolia, Sentry paid plans, or paid email/storage APIs.
2. **Protect Supabase Limits (`500 MB` DB / `1 GB` Storage / `5 GB` Egress / `200` Realtime):**
   - Always compress uploaded images client-side to WebP before uploading to `avatars` (`≤ 1 MB`) or `portfolio-media` (`≤ 2 MB`).
   - **Never** open Supabase Realtime subscriptions in global layouts or dashboards—subscribe **only** inside `/messages/[conversationId]` and always `removeChannel()` on unmount.
3. **Protect Vercel Hobby Limits (`10s` timeout / `1` daily cron / `1,000` image optimizations):**
   - Keep all scheduled jobs inside `/api/cron/daily-maintenance` (once daily at `00:05 Asia/Dhaka`).
   - Pass `unoptimized` on pre-compressed WebP `<Image>` components pointing to Supabase Storage to avoid exhausting Vercel's Image Optimization cap.
4. **Protect Resend Free Limit (`100 emails/day`):** Send emails only for auth and critical transactional events (`03-FUNCTIONAL-REQUIREMENTS` §9).

---

## 3. Mandatory Pre-Session Reading Protocol

**Before writing any code**, read the relevant documentation in `/docs` for the slice you are executing:

| Work Area | Required Reading |
| :--- | :--- |
| **Starting ANY session** | `docs/14-ROADMAP.md` (target slice) + `docs/12-FOLDER-STRUCTURE-AND-CONVENTIONS.md` |
| **Database migrations / SQL** | `docs/08-DATABASE-SCHEMA.md` + `docs/sql/schema.sql` |
| **RLS, Storage, Auth, Webhooks** | `docs/09-RLS-AND-SECURITY.md` + `docs/sql/rls_policies.sql` + `docs/07-ARCHITECTURE.md` |
| **Server Actions / State Transitions** | `docs/10-API-AND-SERVER-ACTIONS.md` + `docs/05-BUSINESS-RULES-AND-STATE-MACHINES.md` |
| **Subscriptions & Quotas** | `docs/06-SUBSCRIPTION-AND-MONETIZATION.md` |
| **UI Pages, Routes, Copy & Colors** | `docs/11-UI-UX-GUIDELINES.md` + `docs/04-USER-STORIES-AND-ACCEPTANCE.md` |
| **Tests & Seed Data** | `docs/13-TESTING-AND-QA.md` |

---

## 4. One-Slice-at-a-Time Workflow

1. Implement **strictly one slice** (`S1` through `S14` in `docs/14-ROADMAP.md`) per working session on a dedicated branch (`slice/sXX-...`).
2. Do not start `S(N+1)` until every Acceptance Criterion and Test Checklist item in `S(N)` passes.
3. **Mandatory Per-Slice Playwright E2E & Negative Security Specs (`Decision D4`):** Every slice must add or update a Playwright spec under `tests/e2e/` covering its golden path and its negative security checks against the hosted dev Supabase project (using isolated `*@plankori.test` data + `afterAll` cleanup), and pass `pnpm test:e2e` on both `chromium-desktop` and `mobile-chrome`. Limit manual tests requested from the user strictly to what cannot be automated (visual quality, mobile feel, real email delivery, real payment gateway pages).
4. Never build speculative Phase 2 features (SMS OTP, live payouts, multi-seat agency accounts) unless explicitly instructed.

---

## 5. Non-Negotiable Security Rules

1. **Zero Trust Client:** Never trust client-passed `userId`, `role`, `amount`, `commissionRate`, or `verificationStatus`. Always derive identity on the server with `await supabase.auth.getUser()` (never `getSession()` alone).
2. **Defense in Depth:** Enforce every mutation with:
   - Zod `safeParse()` on the server
   - Role + ownership + `verification_status` + state-machine checks in the Server Action
   - Row Level Security (`ENABLE ROW LEVEL SECURITY`) on **every** table in `public`
   - Atomic quota checks via `consume_monthly_quota()` RPC
3. **Service Role Isolation:** `SUPABASE_SERVICE_ROLE_KEY` and payment gateway secrets (`SSLCOMMERZ_STORE_PASSWORD`, `BKASH_APP_SECRET`) inside `src/` may **only** exist in modules marked with `import 'server-only'` (`src/lib/supabase/admin.ts`, `src/lib/utils/rate-limit.ts`, `src/lib/email/dispatcher.ts`, `src/lib/payments/*`) and used only in verified webhooks, cron, server-side rate limiting (`check_rate_limit()`), the transactional email dispatcher (`claim_pending_email_notifications()` / `mark_notification_emailed()`), and `isAdmin()`-verified actions. Dev seed/cleanup helpers in `scripts/seed/` may read `SUPABASE_SERVICE_ROLE_KEY` from `.env.local` behind `ALLOW_DEV_SEED=true`, and must **never** be imported by `src/`.
4. **Payment Webhook Verification:** Never mark a payment `succeeded` from browser redirect query params alone. Always call SSLCommerz `validationserverAPI.php` or bKash `executePayment` server-to-server, verify `currency === 'BDT'` and exact `amount`, and guard idempotency with `gateway_trx_id`.
5. **Pre-Contract Anti-Circumvention:** Never leak Host/Vendor/Company phone numbers or emails prior to bid award or booking creation; apply contact redaction sanitization in pre-award chat and bids.
6. **Admin Protection:** Public signup must **never** accept `role = 'admin'`. All Admin routes and actions must verify `profiles.role === 'admin'`.

---

## 6. Code, Naming & Schema Fidelity

- Use exact table names, enum values, column names, and `ActionResult<T>` error codes defined in `docs/sql/schema.sql` and `docs/10-API-AND-SERVER-ACTIONS.md`.
- TypeScript `strict: true` and `noUncheckedIndexedAccess: true` — **zero `any`**, zero `@ts-ignore`.
- Store all money values in BDT as `NUMERIC(12, 2)`; never use unrounded floats for escrow splits.
- Add all user-visible text to both `messages/en.json` and `messages/bn.json` (never hardcode raw strings that bypass `next-intl`).

---

## 7. Documentation Sync & Secrets Hygiene

- **Docs Sync Rule:** If a requirement, schema column, enum, state transition, or API contract must change during implementation, update the corresponding `/docs/*.md` + `/docs/sql/*.sql` files **in the same commit/PR** and append an ADR entry in `docs/15-GLOSSARY-AND-DECISIONS.md`.
- **Secrets Rule:** Never commit `.env`, `.env.local`, sandbox merchant passwords, `SEED_USER_PASSWORD`, or real user PII. Never print secrets, tokens, or passwords in terminal output or logs. Only commit `.env.example` with placeholder keys.
- **Testing Rule:** Every slice must include Vitest unit tests (Zod/business math/state helpers), SQL/RLS verification (when DB changes), Playwright E2E golden-path + negative security specs (`pnpm test:e2e` on `chromium-desktop` and `mobile-chrome`), and passing `pnpm typecheck` + `pnpm lint`. Never weaken or disable rate limiters for tests; reuse cached `tests/e2e/.auth/` storage states (`< 30m` old). Every SQL verify script in `docs/sql/tests/` must satisfy all `CHECK` constraints, `NOT NULL` columns, `UNIQUE`/partial unique indexes, FKs, and triggers across migrations `0001` through the latest slice, clean up by fixed markers both before and after execution (including on error/failure), and be mentally dry-run against the latest migrations before delivery.

---

## 8. Required End-of-Slice Report Format

At the end of every coding session, conclude with this exact summary structure:

```markdown
## Slice Completion Report: S<XX> — <Slice Name>

- **Status:** Complete / Partial (explain blockers)
- **Branch / Files Changed:** List migrations, routes, Server Actions, components, scripts, and tests created/modified.
- **Product Bugs Found & Fixed (if any):** List any existing product bugs uncovered by tests and the minimal fixes applied (or "None").
- **Database & RLS Verification:** Confirm `ENABLE ROW LEVEL SECURITY` and policies tested for new/modified tables.
- **Free-Tier Impact Check:** Confirm image compression, Realtime unmount cleanup, Resend usage, and zero paid services added.
- **Checks Executed:**
  - `pnpm typecheck`: PASS / FAIL
  - `pnpm lint`: PASS / FAIL
  - `pnpm test` (Vitest unit): X passed, 0 failed
  - `pnpm seed:dev -- --yes`: PASS / FAIL
  - `pnpm test:e2e` (Playwright `chromium-desktop` + `mobile-chrome`): X passed, 0 failed
- **How to Run:** Commands to run the slice, seed, and automated tests.
- **Manual Tests Remaining (Non-Automatable Only):** List strictly what cannot be automated (visual quality, mobile feel, real email delivery, real payment gateway pages).
- **Docs Updated & Assumptions:** List `/docs` files updated and any explicit assumptions.
- **Next Slice & Open Notes:** State `S<XX+1>` readiness and any follow-ups.
```

### Standing Chat Header Rule (Pre-Work Summary)

Before doing **any** work on a slice session:
1. Print the plain, beginner-friendly `=== SLICE HEADER === ... === END HEADER ===` summary in chat (covering Slice/Branch/Date, one-sentence goal, 5–8 "what it is: why it matters" bullets, plain-word DB changes, pages added/changed, security rules, doc-override decisions `D1, D2, ...`, automated tests, manual steps, assumptions/risks, out-of-scope, and numbered planned phases).
2. Save the identical header text to `docs/slices/S<XX>-SUMMARY.md` (creating `docs/slices/` if needed).
3. During execution, print `PHASE n/N started` and `PHASE n/N done` lines as each phase begins and finishes.
4. At the end of the session, update `docs/slices/S<XX>-SUMMARY.md` with the final status and exact test/command results alongside the Slice Completion Report above.
