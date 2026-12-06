# PlanKori — Slice S8 Setup & Verification Guide

**Slice:** S8 — Booking Lifecycle, Date Locking, Execution Checklist (`event_tasks`), Masked Host Views & Event Completion Sign-Off  
**Branch:** `slice/s08-bookings-checklist`  
**Prerequisites:** Slices **S1–S7** and **T1** merged, `.env.local` configured (`ALLOW_DEV_SEED=true`, `SEED_USER_PASSWORD`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`).

---

## 1. Apply the S8 Database Migration

1. Open the Hosted Supabase **SQL Editor** for the PlanKori development project.
2. Paste and execute [`supabase/migrations/0008_s08_tasks_lifecycle.sql`](../../supabase/migrations/0008_s08_tasks_lifecycle.sql).
3. Verify it completes with zero errors. Notice:
   - `ALTER TYPE public.milestone_status ADD VALUE IF NOT EXISTS 'cancelled'` runs at top level (PostgreSQL requirement outside `DO $$`).
   - Adds `bookings.delivery_note`, `events.ready_for_completion_at`, `task_status` enum, `event_tasks` (SELECT-only for `authenticated`; RPC-only writes), and masked views `public.host_event_tasks` & `public.host_event_booking_status`.
   - Fixes S1/S2 guard triggers (`protect_profile_sensitive_columns`, `protect_company_sensitive_columns`, `protect_vendor_sensitive_columns`) to `SECURITY INVOKER` checking `current_user IN ('authenticated', 'anon') AND NOT public.is_admin()`.
   - Grants `confirm_booking(uuid)` and `release_booking_dates(uuid)` ONLY to `service_role`.

---

## 2. Run the Pasteable SQL Verification Script

1. Open a fresh tab in the Hosted Supabase **SQL Editor**.
2. Paste and execute [`docs/sql/tests/s8-verify.sql`](../sql/tests/s8-verify.sql).
3. Confirm every row (`1..8`) in the output table returns `PASS`:
   - Check 1: `event_tasks` SELECT-only privileges, client write denial & S8 columns/enums.
   - Check 2: No-host base table policy, party RLS & masked host views (`host_event_tasks`, `host_event_booking_status`) safety.
   - Check 3: Service-role-only `confirm_booking` / `release_booking_dates`, `tentative`/`blocked` overwrite + note clearing, atomic conflict guard (`DATE_UNAVAILABLE`), and vendor lock protection.
   - Check 4: `start_delivery` Asia/Dhaka window, `mark_delivered` `delivery_note` contact redaction, disputed Track 2 milestone block, and `vendors.completed_bookings_count` increment.
   - Check 5: `cancel_booking` on `pending_advance` (cancels Track 2 milestones, writes `audit_logs`, redacts reason) + S11 funded cancellation block.
   - Check 6: D5 guard triggers still deny direct `authenticated` owner tampering of sensitive columns.
   - Check 7: `mark_event_ready` & `confirm_event_completed` guards and `companies.completed_events_count` increment.
   - Check 8: Checklist RPC ownership, redaction, vendor bounds, 100-task cap, and `reorder_event_tasks`.
4. All `@s8-verify.plankori.local` rows are cleaned up automatically at the end of the script.

---

## 3. Seed Development Data (Idempotent)

```powershell
pnpm seed:dev -- --yes
```

Running it a second time should complete idempotently without duplicating tasks, bookings, or incrementing `completed_events_count` / `completed_bookings_count`.

Seeded S8 fixtures:
- **Event 2** (`Gaye Holud Night — Banani, Dhaka`, `awarded`): 8 execution tasks (6 host-visible, 2 internal-only; 1 linked to Fleet `pending_advance` booking).
- **Event 3** (`Corporate Annual Gala & Awards — Agrabad, Chattogram`, `in_progress`): Track 1 advance `funded`, 2 bookings (`Nawab Catering` `confirmed`, `Dhoni Pro Sound & LED` `in_delivery` with locked availability dates), mixed + vendor-assigned checklist tasks.
- **Event 5** (`1st Birthday Celebration — Uttara Sector 7, Dhaka`, `completed`): past date `-14d` Dhaka, `ready_for_completion_at` & `completed_at` set, Track 1 & Track 2 milestones `released`, 1 `completed` booking (`Chaya Chobi`), completed tasks, zero reviews.

---

## 4. Automated Checks

```powershell
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e
```

---

## 5. Manual Checks (Only Non-Automatable Items)

- Visual & responsive layout feel on real mobile hardware (`360px`–`390px` viewport) in both English (`/en`) and Bangla (`/bn`) font rendering for bookings cards, checklist builder dialog, and host progress timeline.
- Actual external payment webhook integration for `confirm_booking` / `release_booking_dates` (arrives in **Slice S11**).
