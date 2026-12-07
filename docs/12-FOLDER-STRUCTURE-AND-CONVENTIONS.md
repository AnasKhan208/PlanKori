# 12 — Folder Structure and Coding Conventions

> **Document Status:** Canonical Engineering Standards  
> **Target Stack:** Next.js App Router + TypeScript (Strict) + Tailwind CSS + shadcn/ui + Zod + `@supabase/ssr`.

---

## 1. Repository Folder Structure

```text
c:\PlanKori\
├── PROJECT_RULES.md                  # AI coding agent workspace rules
├── docs/                             # Complete planning documentation + SQL
│   ├── 01-PRD.md ... 15-GLOSSARY-AND-DECISIONS.md
│   └── sql/
│       ├── schema.sql
│       └── rls_policies.sql
├── messages/                         # next-intl localization catalogs
│   ├── en.json
│   └── bn.json
├── public/
│   └── images/                       # Static brand logos & empty-state SVGs
├── supabase/
│   ├── config.toml                   # Supabase CLI local config
│   ├── migrations/                   # Numbered incremental SQL migrations (0001_s01_..., etc.)
│   ├── seed.sql                      # Realistic Bangladeshi sample data
│   └── functions/                    # Optional Deno Edge Functions
├── tests/
│   ├── unit/                         # Vitest unit tests (Zod schemas, BDT math, state machines)
│   ├── integration/                  # Vitest + Supabase local RLS & Server Action tests
│   └── e2e/                          # Playwright desktop & mobile E2E specs
├── src/
│   ├── env.ts                        # Zod-validated runtime environment variables
│   ├── proxy.ts                      # Next.js 16 request proxy (replaces middleware.ts): session refresh & route guards
│   ├── i18n/
│   │   ├── request.ts                # next-intl cookie-based locale loader (NEXT_LOCALE + profiles.preferred_locale)
│   │   └── navigation.ts
│   ├── app/
│   │   ├── layout.tsx                # Root layout (fonts, Theme/Toaster, NextIntlClientProvider)
│   │   ├── globals.css               # Tailwind v4/v3 CSS theme tokens
│   │   ├── (public)/                 # /, /companies, /vendors, /pricing
│   │   ├── (auth)/                   # /login, /register, /forgot-password, /reset-password
│   │   ├── (dashboard)/              # Authenticated shell (Sidebar + Mobile Bottom Nav)
│   │   │   ├── host/...
│   │   │   ├── company/...
│   │   │   ├── vendor/...
│   │   │   ├── admin/...
│   │   │   ├── messages/
│   │   │   │   ├── page.tsx
│   │   │   │   └── [conversationId]/page.tsx
│   │   │   ├── notifications/page.tsx
│   │   │   ├── payments/result/
│   │   │   └── settings/...
│   │   └── api/
│   │       ├── auth/callback/route.ts
│   │       ├── cron/daily-maintenance/route.ts
│   │       ├── internal/dispatch-emails/route.ts
│   │       ├── notifications/unread-count/route.ts
│   │       └── payments/...
│   ├── components/
│   │   ├── ui/                       # shadcn/ui generated primitives
│   │   ├── layout/                   # Navbar, Sidebar, MobileBottomNav, LocaleSwitcher
│   │   └── shared/                   # CurrencyDisplay, VerificationBadge, LocationSelector, ImageUploaderWebP
│   ├── features/                     # Feature-sliced domain modules
│   │   ├── auth/                     # actions.ts, schemas.ts, components/
│   │   ├── profiles/                 # actions.ts, queries.ts, schemas.ts, components/
│   │   ├── events/
│   │   ├── bidding/
│   │   ├── vendors/
│   │   ├── rfq/
│   │   ├── bookings/
│   │   ├── chat/
│   │   ├── notifications/
│   │   ├── subscriptions/
│   │   ├── payments/
│   │   ├── reviews/
│   │   ├── disputes/
│   │   └── admin/
│   ├── lib/
│   │   ├── constants/
│   │   │   ├── bd-locations.ts       # 8 Bangladesh Divisions + 64 Districts
│   │   │   └── state-transitions.ts  # Allowed state machine transition maps
│   │   ├── payments/
│   │   │   ├── sslcommerz.ts         # server-only SSLCommerz API client
│   │   │   └── bkash.ts              # server-only bKash Tokenized API client
│   │   ├── email/
│   │   │   ├── cron-auth.ts          # timingSafeEqual Bearer verifier
│   │   │   ├── dispatcher.ts         # claim + Resend dispatch + after() scheduler
│   │   │   ├── resend.ts             # server-only Resend REST fetch client (no SDK)
│   │   │   └── templates.ts          # EN/BN HTML & plain-text email renderer
│   │   ├── supabase/
│   │   │   ├── client.ts             # Browser client singleton (createBrowserClient)
│   │   │   ├── server.ts             # Cookie-aware RSC/Server Action client
│   │   │   ├── admin.ts              # import 'server-only' Service Role client
│   │   │   └── database.types.ts     # Generated/maintained Supabase TypeScript types
│   │   └── utils/
│   │       ├── currency.ts           # formatBdt(), calculateCommission()
│   │       ├── date.ts               # Asia/Dhaka formatters
│   │       ├── sanitize.ts           # Pre-award phone/email redaction regex
│   │       ├── rate-limit.ts         # import 'server-only' rate limiter calling check_rate_limit via admin.ts
│   │       ├── auth-routing.ts       # getDashboardPathForRole(), sanitizeRedirectPath()
│   │       └── action-result.ts      # ActionResult<T> helpers
│   └── types/
│       └── index.ts
├── next.config.ts
├── tsconfig.json
└── package.json
```

---

## 2. Naming & Coding Conventions

| Target | Convention | Example |
| :--- | :--- | :--- |
| **Routes & Directories** | `kebab-case` | `/host/events/[id]`, `src/features/vendors/` |
| **React Components** | `PascalCase.tsx` | `BidComparisonTable.tsx`, `EscrowTimeline.tsx` |
| **Utilities, Schemas, Actions** | `kebab-case.ts` with `'use server'` at top of `actions.ts` | `submit-bid.ts`, `actions.ts`, `schemas.ts` |
| **Functions & Variables** | `camelCase` | `formatBdtAmount`, `awardEventToBid` |
| **Database Tables & Columns** | `snake_case` (exact match to `schema.sql`) | `escrow_milestones`, `commission_rate_pct` |
| **Constants & Env Vars** | `UPPER_SNAKE_CASE` | `BD_DIVISIONS`, `MAX_NEGOTIATION_ROUNDS` |

---

## 3. TypeScript & Validation Rules

1. **Strict Compiler Options (`tsconfig.json`):** `"strict": true`, `"noUncheckedIndexedAccess": true`, `"noImplicitAny": true`.
2. **Zero `any` Policy:** Never use `any` or `@ts-ignore`. Use `unknown` + Zod parsing or generated `Database['public']['Tables'][...]` types from `database.types.ts`.
3. **Single Source of Truth Validation (Zod):** Every form schema lives in `src/features/<module>/schemas.ts` and is imported by **both** the client `react-hook-form` resolver and the Server Action `safeParse()` call.
4. **Money Arithmetic:** Never use floating-point math for BDT currency splits without rounding to integer paisa (`Math.round(amount * 100)`) or explicit `round2(num)` helpers matching PostgreSQL `NUMERIC(12, 2)`.

---

## 4. Data Fetching & State Management Approach

- **Server Components First:** All initial page loads and directory searches run inside React Server Components (`page.tsx`) calling `src/features/<module>/queries.ts` using `createServerSupabase()`.
- **Explicit Column Selection on Column-Restricted Tables:** Because `public.bids` restricts `SELECT` via column-level privileges (omitting `host_notes`), application queries on `bids` **must always list columns explicitly** (never `.select('*')`).
- **No Global Client State Store:** Avoid Redux/Zustand bloat. Filter/sort/pagination state lives in URL `searchParams`; form state lives in `react-hook-form`; mutations execute via Server Actions + `revalidatePath()` / `redirect()`.
- **Client Components (`'use client'`) Only When Needed:** Keep `'use client'` pushed down to leaf interactive controls (forms, calendar pickers, image compressor, active Realtime chat window).

---

## 5. Supabase Client Usage Rules

| Client Helper | File | Where Allowed | RLS Status |
| :--- | :--- | :--- | :---: |
| **`createBrowserClient`** | `src/lib/supabase/client.ts` | Client Components **ONLY** for Realtime chat subscriptions (`messages`) and Storage direct signed/bucket uploads | Enforced (`anon`/user JWT) |
| **`createServerSupabase`** | `src/lib/supabase/server.ts` | Server Components, Server Actions, Route Handlers | Enforced (`authenticated` user JWT) |
| **`createAdminClient`** | `src/lib/supabase/admin.ts` (`import 'server-only'`) | **STRICTLY** inside `/api/payments/*` webhooks, `/api/cron/daily-maintenance`, `src/lib/utils/rate-limit.ts` (`check_rate_limit()` RPC), and explicitly `isAdmin()`-verified Admin Server Actions | **Bypassed** (Service Role) |

> **Never** import `admin.ts` into any `'use client'` file or normal user Server Component/Action.

---

## 6. Environment Handling, Commits & Git Branching

- **Env Validation (`src/env.ts`):** Validate required server and `NEXT_PUBLIC_*` environment variables on startup using Zod so missing secrets fail loudly instead of silently passing `undefined`. Never commit `.env.local` or `.env`.
- **Commit Convention (Conventional Commits):**
  - `feat(s03): add host event creation form and draft publishing`
  - `fix(s09): redact BD mobile numbers in pre-award chat`
  - `test(s10): add RLS and quota concurrency tests for bids`
  - `docs(adr): update milestone auto-approval window in 05-BUSINESS-RULES`
- **Branching Strategy (One Slice at a Time):**
  - `main` stays deployable and green at all times.
  - Create one branch per roadmap slice: `slice/s01-setup-auth`, `slice/s02-profiles-kyc`, ..., `slice/s14-polish-deploy`.
  - Merge via PR/squash only after all slice Acceptance Criteria and Test Checklist items pass.
