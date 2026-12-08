# PlanKori — Slice S10 Setup & Verification Guide

**Slice:** S10 — One-Paid-Plan-Per-Role Subscriptions, Admin Commission & Server-Side Gating  
**Branch:** `slice/s10-subscriptions`  
**Prerequisites:** Slices **S1–S9** and **T1** merged, `.env.local` configured (`ALLOW_DEV_SEED=true`, `SEED_USER_PASSWORD`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`).

---

## 1. Apply the S10 Database Migration

1. Open the Hosted Supabase **SQL Editor** for the PlanKori development project.
2. Paste and execute [`supabase/migrations/0010_s10_subscription_model.sql`](../../supabase/migrations/0010_s10_subscription_model.sql).
3. Verify it completes with zero errors. This migration creates/updates:
   - `subscription_plans.can_transact`, `subscription_plans.max_events_lifetime`, and the **6 active canonical plans** (`host_free`, `host_monthly`, `company_free`, `company_pro`, `vendor_free`, `vendor_pro`), migrating legacy subscriptions cleanly and marking legacy tiers inactive (`commission_rate_pct = 0`, `DEPRECATED`).
   - `platform_settings` (`commission_company_pct = 3.00`, `commission_vendor_pct = 3.00`, RLS enabled, zero client privileges) and `events.published_at` (backfilled on non-draft events, excluded from client `INSERT`/`UPDATE` grants).
   - Cron-independent `effective_plan(p_user_id)` and `get_my_subscription_summary()` (`+3 days` grace honored live), plus `get_commission_rate(p_party)`, `admin_set_commission_rate(p_party, p_pct)` (`3.00%–5.00%`, max 2 decimals), and `get_public_pricing()`.
   - Server-side gating across `publish_event()` (5 lifetime free events with `profiles FOR UPDATE` lock), `company_open_events`, `submit_bid()`, `send_rfq()`, `submit_quotation()`, `award_event_to_bid()`, `accept_quotation()`, `set_vendor_service_active()` (cap 3 on `vendor_free`), `public_vendors.accepts_rfqs`, and `search_public_vendors()`.
   - Lifecycle RPCs: `schedule_cancel_at_period_end()`, `resume_subscription()`, `activate_subscription()` (service role only), `admin_grant_subscription()`, `admin_revoke_subscription()`, `admin_search_user_subscriptions()`, and `process_subscription_expiries()` (grace, fallback, oldest-3 active vendor service preservation, and idempotent `7d`/`1d`/`grace_start` expiry reminders).

---

## 2. Run the Pasteable SQL Verification Script

1. Open a fresh tab in the Hosted Supabase **SQL Editor**.
2. Paste and execute [`docs/sql/tests/s10-verify.sql`](../sql/tests/s10-verify.sql).
3. Confirm every check (`1..9`) in the output table returns `PASS`:
   - Check 1: 6 active S10 plans + inactive legacy plans + `platform_settings` seeded `3.00` & RLS locked.
   - Check 2: Cron-independent `effective_plan()` (active, trialing, `+3d` grace without cron, expired, cancelled).
   - Check 3: Host 5-lifetime publish block (`SUBSCRIPTION_REQUIRED`), drafts excluded, invite-only + 10 invites open to all hosts, client `published_at` tamper rejection.
   - Check 4: `company_open_events` & `submit_bid` `can_transact` gating, fair-use `100` cap (`QUOTA_EXCEEDED`), and lapsed awarded-event operations continuing.
   - Check 5: `public_vendors.accepts_rfqs`, `send_rfq` (`VENDOR_NOT_ACCEPTING_RFQS`), `submit_quotation` (`SUBSCRIPTION_REQUIRED`), `vendor_free` 3-service cap, and 4/10 portfolio image caps.
   - Check 6: `admin_set_commission_rate()` bounds (`3.00..5.00`), `audit_logs`, `get_commission_rate()` internal privilege check, and contract snapshot preservation.
   - Check 7: `activate_subscription()`, `schedule_cancel_at_period_end()`, and `resume_subscription()`.
   - Check 8: `process_subscription_expiries()` grace/fallback transitions, oldest-3 vendor service preservation, and deduplicated `7d`/`1d`/`grace_start` reminders.
   - Check 9: Admin grant/revoke overrides & zero client DML on billing tables.
4. All `@s10-verify.plankori.local` rows are cleaned up and `platform_settings` is restored to `3.00` automatically at the end.

---

## 3. Re-Seed Development Data (Idempotent)

```powershell
pnpm seed:dev -- --yes
```

Running it twice succeeds idempotently and configures:
- `host.dhaka@plankori.test`: `host_free` (4/5 lifetime published events used + 1 draft).
- `host.corp@plankori.test`: `host_monthly` (+20 days).
- `company.utsab@plankori.test`: `company_pro` (+4 days, triggers expiring-soon banner).
- `company.shonar@plankori.test`: `company_pro` (+20 days).
- `vendor.nawab@plankori.test`: `vendor_pro` (+20 days); `vendor.chaya`: `vendor_pro` (+30 days); `vendor.dhoni`: `vendor_pro` (+5 days); `vendor.poribohon`: `vendor_free` (`accepts_rfqs = false`).
- `platform_settings`: `commission_company_pct = 3.00`, `commission_vendor_pct = 3.00`.

---

## 4. Run Full Automated Verification

```powershell
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e
```

Wait to re-generate Playwright `.auth` cache after seeding if upgrading from S9: delete `tests/e2e/.auth/` before `pnpm test:e2e`.
