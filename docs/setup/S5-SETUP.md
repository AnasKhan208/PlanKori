# PlanKori — Slice S5 Hosted Supabase Setup & Verification Guide

> **Scope:** Hosted Supabase migration, SQL/RLS/privilege/math verification, dev seed, and Playwright E2E checks for Slice `S5` (Direct Invitations, Bid Comparison, Host Notes, Shortlist/Reject & Atomic Event Award).
> **Prerequisites:** Slices `S1`–`S4` (`0001`–`0004` migrations) and `T1` (`ALLOW_DEV_SEED=true` + `SEED_USER_PASSWORD` in `.env.local`) are already applied.

---

## 1. Apply the S5 Migration

1. Open **SQL Editor** in your Supabase Dashboard.
2. Click **New query**.
3. Copy the entire contents of [`supabase/migrations/0005_s05_invitations_award.sql`](../../supabase/migrations/0005_s05_invitations_award.sql) and paste it into the editor.
4. Click **Run** and confirm `"Success. No rows returned"`.

What this migration sets up (`Decisions D1–D8`, `ADR-043`–`ADR-046`):
- **`subscription_plans.max_invites_per_event` (`D3b`):** Adds `max_invites_per_event` (`host_free = 3`, `host_basic = 10`, `host_premium = NULL`, company/vendor plans `NULL`).
- **Enums & Tables (`D2`, `D4`):** Creates `invitation_status`, `escrow_track`, `milestone_type`, `milestone_status`, `public.event_invitations` (with redacted `message <= 500` and `decline_reason <= 300`), and `public.escrow_milestones` (`booking_id` plain nullable `uuid` without FK until `S8`; `payments` table deferred to `S11`), plus partial unique index `idx_escrow_milestones_host_to_company_unique` on `(bid_id, sequence_order) WHERE track = 'host_to_company'`.
- **SELECT-Only Client Privileges (`D1`):** `REVOKE ALL` on `event_invitations` and `escrow_milestones` from `PUBLIC`, `anon`, and `authenticated`; `GRANT SELECT` to `authenticated` with `SELECT`-only RLS policies (no client `INSERT`/`UPDATE`/`DELETE` policies). Keeps `bids.host_notes` revoked from clients.
- **Schedule & Visibility Helpers (`D3`, `D5`):** `calculate_milestone_schedule(...)` matching `src/lib/utils/currency.ts` `calculateMilestoneSchedule`, updated `is_company_invited_to_event(uuid)`, updated `company_open_events` view (appending `is_invite_only`, `is_invited`, `invitation_status`, `invitation_message`), and updated `submit_bid(...)` supporting non-declined invite-only invitations and transitioning invitations to `responded`.
- **Atomic `SECURITY DEFINER` RPCs (`D4`, `D6`, `D7`, `D8`):** `invite_company_to_event`, `mark_invitation_viewed`, `decline_invitation`, `save_bid_host_notes`, `get_event_bid_notes`, `shortlist_or_reject_bid`, and `award_event_to_bid` (with row locks, 7-day award window, `PHONE_REQUIRED` check, verified company check, commission snapshot, and 3 Track 1 milestones).

### Docs & Reference SQL Sync Notes
- Updated `docs/sql/schema.sql`, `docs/sql/rls_policies.sql`, `docs/02-USER-ROLES-AND-PERMISSIONS.md`, `docs/06-SUBSCRIPTION-AND-MONETIZATION.md`, `docs/08-DATABASE-SCHEMA.md`, `docs/09-RLS-AND-SECURITY.md`, `docs/10-API-AND-SERVER-ACTIONS.md`, `docs/14-ROADMAP.md`, and `docs/15-GLOSSARY-AND-DECISIONS.md` (`ADR-043`–`ADR-046`).

---

## 2. Run the Automated SQL Verification Suite (`s5-verify.sql`)

1. Open a **New query** in the Supabase **SQL Editor**.
2. Paste the entire contents of [`docs/sql/tests/s5-verify.sql`](../sql/tests/s5-verify.sql) and click **Run**.
3. Confirm every check prints `status = 'PASS'` (`0` `FAIL` rows). The script automatically cleans up all temporary `@s5-verify.plankori.local` rows (including `escrow_milestones` before `auth.users` deletion).

---

## 3. Seed & Run Automated Tests

```powershell
# 1. Seed S1–S5 Bangladeshi accounts, events, bids, invitations & awarded Gaye Holud Night
pnpm seed:dev -- --yes

# 2. Run TypeScript, ESLint, Vitest unit tests, and Playwright desktop + mobile E2E
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e
```
