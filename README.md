PlanKori

A three-sided event management marketplace for Bangladesh connecting Event Hosts, verified Event Management Companies, and verified Vendors with structured bidding, RFQ negotiation, and two-track milestone escrow.

Overview

PlanKori digitises the end-to-end event planning workflow in Bangladesh (weddings, Gaye Holud, corporate events, birthdays, and concerts):

Hosts post structured event briefs in BDT, invite verified agencies, compare itemised bids side by side with private notes, and atomically award one company.

Event Management Companies browse masked job briefs, submit structured bids, source verified vendors via RFQs and multi-version quotations, and manage shared execution checklists.

Vendors maintain public verified profiles, BDT service packages, and a 90-day availability calendar with automatic booking date locks.

Admins verify business KYC documents (NID, Trade License, TIN) via short-lived signed URLs, configure platform commission rates (3%–5%), and monitor append-only audit logs.

Tech Stack

Frontend: Next.js (App Router), TypeScript (strict), Tailwind CSS, shadcn/ui, react-hook-form, next-intl (English & Bangla)

Validation: Zod (shared client and server schemas)

Backend & Database: Supabase (PostgreSQL 15+, @supabase/ssr, Row Level Security, SECURITY DEFINER RPCs, Storage, Realtime)

Payments: SSLCommerz Sandbox & bKash Tokenized Checkout Sandbox

Email & Hosting: Resend (transactional email & custom SMTP), Vercel

Testing & Tooling: Vitest, React Testing Library, PostgreSQL SQL verification scripts, Playwright (Desktop Chromium & Mobile Chrome), pnpm

Core Features

Implemented (Slices S1 – S11a / S11b)

Authentication & Role Isolation: Email/password auth via HTTP-only cookies (@supabase/ssr), one account per role (host, company, vendor, admin), blocked admin self-signup, and server-side route guards (src/proxy.ts).

Bilingual Support & Localisation: English and Bangla (next-intl), South Asian BDT formatting, and Asia/Dhaka (UTC+6) date logic.

Profiles & KYC Verification: Bangladesh 8-division / 64-district cascading selectors, +880 phone normalisation, client-side WebP image compression, private KYC document storage (60-second signed URLs), and audited Admin review.

Track 1 (Host → Company): 5-step event wizard, direct/invite-only company invitations, masked job board (company_open_events), structured itemised bidding with database-level contact redaction, private host notes, and atomic bid award generating a 30% / 40% / 30% escrow schedule.

Track 2 (Company → Vendor): Public verified vendor directory with date-availability filtering, 90-day calendar, structured RFQs, up to 5-version quotation negotiation, atomic booking creation, and host margin isolation.

Execution & Communication: Booking delivery lifecycle, execution checklists (host-visible and internal tasks), scoped Realtime chat (sockets opened only inside active conversations), pre-funding contact redaction, in-app notifications, and critical email dispatch.

Subscriptions & Payments: Checkout-driven subscriptions (Host: 5 free lifetime events then BDT 100/mo; Company Pro: BDT 3,000/mo; Vendor Pro: BDT 2,500/mo), admin-configurable 3%–5% commission snapshotted per contract, server-verified SSLCommerz/bKash checkout, idempotent IPN/callback/reconcile handling, milestone release requests, payer approval, ledgers, and printable HTML receipts.

Planned (Slices S11c – S14)

Cancellation tiers, refund processing, and payee-cancellation strikes (S11c)

Two-way reviews and Admin dispute mediation with exact BDT splits (S12)

Extended Admin moderation and platform KPIs (S13)

Consolidated daily maintenance cron and production deployment polish (S14)

Architecture & Security Highlights

Zero-Trust Database: Row Level Security (RLS) is enabled on all tables. Clients have SELECT-only or restricted column privileges; all state transitions run inside SECURITY DEFINER PostgreSQL RPCs with FOR UPDATE row locks.

Two-Track Milestone Escrow: Fixed 30% / 40% / 30% milestone split without holding a stored-value wallet. Payment callbacks and IPNs are verified server-to-server with idempotency.

Authoritative Contact Redaction: Bangladeshi phone numbers, Bengali digits, emails, and messaging links (wa.me, t.me) are redacted in the database before award/funding.

PostgreSQL-Native Rate Limiting: Auth, bidding, RFQ, chat, and payment initiation endpoints are rate-limited via a service-role database helper.

Getting Started

Prerequisites

Node.js 20+

pnpm

A Supabase project (PostgreSQL 15+, Auth, Storage, Realtime)

Installation

git clone https://github.com/AnasKhan208/PlanKori.git
cd PlanKori
pnpm install


Environment Variables

Create a .env.local file in the project root with the following variables (never commit secrets):

NEXT_PUBLIC_APP_URL=http://localhost:3000
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

RESEND_API_KEY=
RESEND_FROM_EMAIL=

SSLCOMMERZ_STORE_ID=
SSLCOMMERZ_STORE_PASSWORD=
SSLCOMMERZ_IS_LIVE=false

BKASH_APP_KEY=
BKASH_APP_SECRET=
BKASH_USERNAME=
BKASH_PASSWORD=
BKASH_BASE_URL=

CRON_SECRET=

# Development & testing only
ALLOW_DEV_SEED=true
SEED_USER_PASSWORD=


Database Setup

Apply the SQL migrations in supabase/migrations/ in order (0001 onward) using the Supabase SQL Editor or CLI. Per-slice setup instructions are available under docs/setup/.

Running Locally

pnpm dev


Open http://localhost:3000 in your browser.

Testing & Verification

# TypeScript & ESLint checks
pnpm typecheck
pnpm lint

# Unit tests (Vitest)
pnpm test

# End-to-End tests (Playwright — Desktop Chromium & Mobile Chrome)
pnpm test:e2e


Database RLS, privilege, and trigger verification scripts are located in docs/sql/tests/ (s1-verify.sql onward) and can be executed directly in the Supabase SQL Editor.

Project Structure

├── docs/                  # PRD, SRS, architecture, ADRs, setup guides, SQL verify scripts
├── messages/              # English (en.json) and Bangla (bn.json) localisation catalogues
├── scripts/seed/          # Development & E2E test seed scripts
├── src/
│   ├── app/               # Next.js App Router pages and API Route Handlers
│   ├── components/        # Shared UI components (shadcn/ui & domain primitives)
│   ├── features/          # Feature-sliced modules (auth, events, bidding, rfq, payments, etc.)
│   ├── lib/               # Supabase clients, payment helpers, formatting & validation utilities
│   └── proxy.ts           # Request proxy for session refresh and role route guards
├── supabase/migrations/   # Ordered PostgreSQL migrations
└── tests/e2e/             # Playwright E2E, security, concurrency, and layout specs


Documentation

Full planning, architecture, and decision records are maintained in docs/, including:

docs/01-PRD.md through docs/15-GLOSSARY-AND-DECISIONS.md

docs/setup/ (per-slice setup guides)

PROJECT_RULES.md
