# PlanKori — Slice S3 Hosted Supabase Setup & Verification Guide

> **Scope:** Hosted Supabase migration, SQL/RLS/privilege verification, dev seed, and Playwright E2E checks for Slice `S3` (Host Event Creation, Attachments, Publishing & Host Dashboard).
> **Prerequisites:** Slices `S1` (`0001_s01_auth_profiles.sql`), `S2` (`0002_s02_profiles_kyc.sql`), and `T1` (`ALLOW_DEV_SEED=true` + `SEED_USER_PASSWORD` in `.env.local`) are already set up.

---

## 1. Apply the S3 Migration

1. Open **SQL Editor** in your Supabase Dashboard.
2. Click **New query**.
3. Copy the entire contents of [`supabase/migrations/0003_s03_events.sql`](../../supabase/migrations/0003_s03_events.sql) and paste it into the editor.
4. Click **Run** and confirm `"Success. No rows returned"`.

What this migration sets up:
- Enum `public.event_status` (`draft`, `published`, `bidding_closed`, `awarded`, `in_progress`, `completed`, `cancelled`, `expired`, `disputed`).
- Tables `event_categories` (seeded with the 7 canonical Bangladeshi event categories), `events` (`winning_bid_id` deferred FK added in `S4`), `event_attachments`, and `subscription_usage`, plus search/trigram/host indexes and `updated_at` triggers.
- Native Postgres column-level privileges (`Decision D1`) blocking direct client writes to `status`, `is_invite_only`, `winning_bid_id`, `awarded_company_id`, `agreed_total_amount`, `cancellation_*`, `completed_at`, and `deleted_at`, and removing `DELETE` privilege on `events`.
- Hardened `consume_monthly_quota(p_user_id, p_quota_type)` (`Decision D2`) revoked from `PUBLIC`/`anon`/`authenticated` (`service_role` + internal `SECURITY DEFINER` RPCs only).
- Atomic `SECURITY DEFINER` lifecycle RPCs (`Decision D3`): `publish_event(p_event_id)`, `close_event_bidding(p_event_id)`, `cancel_event(p_event_id, p_reason)`, and `set_event_invite_only(p_event_id, p_value)`.
- `BEFORE INSERT OR UPDATE` triggers (`Decision D5`) enforcing draft-only/published-limited edits, the 20-draft cap per host, max 5 attachments per event, `{host_id}/{event_id}/` path prefix, 5 MB/MIME rules, and non-cancelled parent event check.
- Strict owner/admin `SELECT` RLS policies on `events` and `event_attachments` (`Decision D4`), plus private `event-attachments` storage bucket (`5 MB`, `image/webp`, `image/jpeg`, `image/png`, `application/pdf`) and folder-scoped policies.

---

## 2. Run the Automated SQL Verification Suite (`s3-verify.sql`)

1. Open a **New query** in the Supabase **SQL Editor**.
2. Paste the entire contents of [`docs/sql/tests/s3-verify.sql`](../sql/tests/s3-verify.sql) and click **Run**.
3. Confirm all **7 checks** print `status = 'PASS'` (`0` `FAIL` rows). The script automatically cleans up all temporary `@s3-verify.plankori.local` accounts and rows.

---

## 3. Seed & Run Automated Tests

```powershell
# 1. Seed S1 + S2 + S3 Bangladeshi accounts and events
pnpm seed:dev -- --yes

# 2. Run TypeScript, ESLint, Vitest unit tests, and Playwright desktop + mobile E2E
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e
```
