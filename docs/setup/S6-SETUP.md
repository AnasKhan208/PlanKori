# PlanKori — Slice S6 Hosted Supabase Setup & Verification Guide

> **Scope:** Hosted Supabase migration, SQL/RLS/privilege/search verification, dev seed, and Playwright E2E checks for Slice `S6` (Vendor Service Packages, Availability Calendar, Public Vendor Directory & Vendor Dashboard).
> **Prerequisites:** Slices `S1`–`S5` (`0001`–`0005` migrations) and `T1` (`ALLOW_DEV_SEED=true` + `SEED_USER_PASSWORD` in `.env.local`) are already applied.

---

## 1. Apply the S6 Migration

1. Open **SQL Editor** in your Supabase Dashboard.
2. Click **New query**.
3. Copy the entire contents of [`supabase/migrations/0006_s06_vendor_services_availability.sql`](../../supabase/migrations/0006_s06_vendor_services_availability.sql) and paste it into the editor.
4. Click **Run** and confirm `"Success. No rows returned"`.

What this migration sets up (`Decisions D1–D5`, `ADR-047`–`ADR-050`):
- **Enums & Tables (`D1`, `D2`, `D3`):** Creates `public.pricing_unit`, `public.availability_status`, `public.vendor_services` (`is_active` default `false`, length/price/inclusion `CHECK` constraints), and `public.vendor_availability` (`booking_id` plain nullable `uuid` without FK until `S8`, `note <= 300`, `UNIQUE (vendor_id, available_date)`), plus indexes (including `pg_trgm` GIN on `vendor_services.title`) and `updated_at` triggers.
- **Native Column Privileges & Triggers (`D1`, `D2`, `D3`):**
  - `vendor_services`: `REVOKE ALL` from `PUBLIC`/`anon`/`authenticated`; `GRANT SELECT` to `anon`/`authenticated`; `GRANT INSERT`/`UPDATE` strictly on content columns (`is_active` and `deleted_at` excluded, zero `DELETE`); `enforce_vendor_services_rules()` trigger enforces text/inclusion/price bounds, max 30 non-deleted services, own `portfolio-media/{owner_id}/` URLs/paths, and plan `max_portfolio_images` (`4`/`6`/`10`).
  - `vendor_availability`: `REVOKE ALL` from `PUBLIC`/`anon`/`authenticated`; `GRANT SELECT` strictly to `authenticated` with owner/admin-only RLS policy (zero client write privileges).
- **Safe Public View (`D4`):** Creates owner-rights `public.public_vendor_availability` (`security_barrier = true`, `GRANT SELECT` to `anon`/`authenticated`) exposing only `(vendor_id, available_date, status)` for verified non-deleted vendors within `[today_dhaka, today_dhaka + 365]` (never `note` or `booking_id`).
- **`SECURITY DEFINER` RPCs (`D1`, `D3`, `D5`):**
  - `set_vendor_service_active(p_service_id, p_active)`: locks vendor row `FOR UPDATE`, checks `max_active_services` (`2`/`10`/Unlimited, `SERVICE_LIMIT_REACHED`).
  - `archive_vendor_service(p_service_id)`: soft-deletes (`deleted_at = now()`, `is_active = false`).
  - `set_vendor_availability(p_dates, p_status, p_note)`: enforces `available`/`tentative`/`blocked` only, max `366` dates in `today..+365d` (`Asia/Dhaka`), atomic `DATE_UNAVAILABLE` check if any requested date is `'booked'`.
  - `search_public_vendors(...)`: `STABLE SECURITY DEFINER` directory search over `public_vendors`, active services, and availability with `pg_trgm`/ILIKE keyword matching, date exclusion, featured-first sort, and clamped limit `1..50`.

### Docs & Reference SQL Sync Notes
- Updated `docs/sql/schema.sql`, `docs/sql/rls_policies.sql`, `docs/02-USER-ROLES-AND-PERMISSIONS.md`, `docs/09-RLS-AND-SECURITY.md`, `docs/10-API-AND-SERVER-ACTIONS.md`, `docs/14-ROADMAP.md`, and `docs/15-GLOSSARY-AND-DECISIONS.md` (`ADR-047`–`ADR-050`).

---

## 2. Run the Automated SQL Verification Suite (`s6-verify.sql`)

1. Open a **New query** in the Supabase **SQL Editor**.
2. Paste the entire contents of [`docs/sql/tests/s6-verify.sql`](../sql/tests/s6-verify.sql) and click **Run**.
3. Confirm every check prints `status = 'PASS'` (`0` `FAIL` rows). The script automatically cleans up all temporary `@s6-verify.plankori.local` rows.

---

## 3. Seed & Run Automated Tests

```powershell
# 1. Seed S1–S6 Bangladeshi accounts, events, bids, vendor services & availability
pnpm seed:dev -- --yes

# 2. Run TypeScript, ESLint, Vitest unit tests, and Playwright desktop + mobile E2E
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e
```
