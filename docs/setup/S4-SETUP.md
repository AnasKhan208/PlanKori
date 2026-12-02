# PlanKori — Slice S4 Hosted Supabase Setup & Verification Guide

> **Scope:** Hosted Supabase migration, SQL/RLS/privilege/redaction verification, dev seed, and Playwright E2E checks for Slice `S4` (Company Job Board, Brief Viewer, Structured Bidding & Bid Tracker).
> **Prerequisites:** Slices `S1` (`0001_s01_auth_profiles.sql`), `S2` (`0002_s02_profiles_kyc.sql`), `S3` (`0003_s03_events.sql`), and `T1` (`ALLOW_DEV_SEED=true` + `SEED_USER_PASSWORD` in `.env.local`) are already set up.

---

## 1. Apply the S4 Migration

1. Open **SQL Editor** in your Supabase Dashboard.
2. Click **New query**.
3. Copy the entire contents of [`supabase/migrations/0004_s04_bids.sql`](../../supabase/migrations/0004_s04_bids.sql) and paste it into the editor.
4. Click **Run** and confirm `"Success. No rows returned"`.

What this migration sets up:
- Enum `public.bid_status` (`submitted`, `shortlisted`, `accepted`, `rejected`, `withdrawn`, `expired`), table `public.bids` (`UNIQUE (event_id, company_id)` plus JSONB shape/length/size `CHECK` constraints), indexes, `updated_at` trigger, and deferred FK `events.winning_bid_id -> bids(id) ON DELETE SET NULL`.
- Native Postgres privileges (`D1`): `REVOKE ALL` on `public.bids` from `anon`/`authenticated`; `GRANT SELECT` strictly on all columns **except** `host_notes`; zero direct `INSERT`/`UPDATE`/`DELETE` for clients.
- Authoritative DB contact redaction (`D3`): `redact_contact_info(text)` and recursive `redact_jsonb_strings(jsonb)` handling BD mobiles (ASCII & Bengali digits `০-৯`, `+88`/`88`, spaces/dashes), emails, `wa.me`, and `t.me` links while preserving BDT amounts, dates, and guest counts.
- `SECURITY DEFINER` RPCs (`D2`): `submit_bid`, `update_bid`, and `withdraw_bid` with row locking, verification/state/deadline/invite-only enforcement, atomic `consume_monthly_quota(auth.uid(), 'bid')` after insert, and `DUPLICATE_BID` / `QUOTA_EXCEEDED` error mapping.
- Safe masked views (`D4`, `D9`): `public.company_open_events` and `public.company_bidded_events` (owner-rights views returning rows solely to verified companies, omitting `host_id` and `address_line`), plus `event_attachments` and `storage.objects` policies allowing verified companies to read attachments of visible open events via user-scoped 60s signed URLs.
- Host D6 updates: `enforce_events_rules()` blocks non-admin content edits on published events once any active (`submitted`/`shortlisted`) bid exists, and `cancel_event()` atomically expires active bids.

---

## 2. Run the Automated SQL Verification Suite (`s4-verify.sql`)

1. Open a **New query** in the Supabase **SQL Editor**.
2. Paste the entire contents of [`docs/sql/tests/s4-verify.sql`](../sql/tests/s4-verify.sql) and click **Run**.
3. Confirm all **8 checks** print `status = 'PASS'` (`0` `FAIL` rows). The script automatically cleans up all temporary `@s4-verify.plankori.local` accounts and rows.

---

## 3. Seed & Run Automated Tests

```powershell
# 1. Seed S1 + S2 + S3 + S4 Bangladeshi accounts, events, and bids
pnpm seed:dev -- --yes

# 2. Run TypeScript, ESLint, Vitest unit tests, and Playwright desktop + mobile E2E
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e
```
