# PlanKori — Slice S7 Setup Guide (`RFQs, Quotations, Negotiation & Bookings`)

> **Scope:** Manual Hosted Supabase SQL Editor setup and verification steps for `supabase/migrations/0007_s07_rfqs_quotations_bookings.sql`.
> **Canonical Docs:** [`14-ROADMAP.md`](../14-ROADMAP.md) (`S7`), [`09-RLS-AND-SECURITY.md`](../09-RLS-AND-SECURITY.md), [`10-API-AND-SERVER-ACTIONS.md`](../10-API-AND-SERVER-ACTIONS.md) (`§2.6`), [`15-GLOSSARY-AND-DECISIONS.md`](../15-GLOSSARY-AND-DECISIONS.md) (`ADR-051`–`ADR-055`).

---

## 1. Prerequisites

1. Slices `S1`–`S6` and `T1` are applied on your Hosted Supabase project (`0001` through `0006` migrations applied and passing).
2. Local `.env.local` contains valid `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ALLOW_DEV_SEED=true`, and `SEED_USER_PASSWORD`.
3. Development dependencies are installed (`pnpm install`).

---

## 2. Apply Slice S7 Migration (Hosted Supabase SQL Editor)

1. Open your **Supabase Dashboard -> SQL Editor -> New Query**.
2. Copy the entire contents of [`supabase/migrations/0007_s07_rfqs_quotations_bookings.sql`](../../supabase/migrations/0007_s07_rfqs_quotations_bookings.sql) and click **Run**.
3. Confirm it succeeds cleanly. It is **idempotent** (`IF NOT EXISTS`, `CREATE OR REPLACE`, `DROP ... IF EXISTS`) and provisions:
   - Enumerated types `public.rfq_status`, `public.quotation_status`, and `public.booking_status`
   - Sequence `public.booking_ref_seq` (`BK-YYMMDD-00001` in `Asia/Dhaka`)
   - Tables `public.rfqs` (including `decline_reason`), `public.quotations`, and `public.bookings`
   - Deferred FKs `fk_vendor_avail_booking` and `fk_escrow_milestones_booking`
   - Partial unique indexes `idx_rfqs_unique_active` and `idx_escrow_milestones_company_to_vendor_unique`
   - `ENABLE ROW LEVEL SECURITY` + **`SELECT`-only** grants to `authenticated` on `rfqs`, `quotations`, and `bookings` (`ADR-051`)
   - Margin-leak fixes on `bookings_select` and `escrow_milestones_select` (`track = 'host_to_company'`) (`ADR-052`)
   - `security_barrier` view `public.company_awarded_events` + awarded-company read policies on `event_attachments` and `storage.objects` (`ADR-055`)
   - Validation/math helpers `calculate_line_items_total` & `_validate_and_redact_quotation_payload` and all `SECURITY DEFINER` RPCs (`send_rfq`, `cancel_rfq`, `decline_rfq`, `submit_quotation`, `counter_quotation`, `revise_quotation`, `withdraw_quotation`, `get_quotation_commission_rate`, `accept_quotation`).

---

## 3. Run SQL Integration Verification (`s7-verify.sql`)

1. Open a new SQL Editor tab in **Supabase Dashboard -> SQL Editor**.
2. Paste [`docs/sql/tests/s7-verify.sql`](../sql/tests/s7-verify.sql) and click **Run**.
3. Verify that **all 12 checks (`check_no` 1–12)** print `status = 'PASS'` and `0` rows print `'FAIL'`.
4. All synthetic `@s7-verify.plankori.local` accounts and test rows are automatically deleted at the end of the script.

---

## 4. Seed & Local Test Verification

Run from `c:\PlanKori`:

```powershell
# 1. Seed S1-S7 Bangladeshi dev data (twice to confirm idempotency)
pnpm seed:dev -- --yes
pnpm seed:dev -- --yes

# 2. Static checks & Vitest unit suite
pnpm typecheck
pnpm lint
pnpm test

# 3. Full Playwright desktop + mobile suite (golden path, security & 6 concurrency races, layout)
pnpm test:e2e
```

---

## 5. `schema.sql` & `rls_policies.sql` Sync Notes

In accordance with `ADR-017` and Decisions `D1`–`D12`, the reference SQL and design docs have been synchronized in the same Slice S7 commit:
- [`docs/sql/schema.sql`](../sql/schema.sql): added `booking_ref_seq`, `rfqs.decline_reason`, `CHECK` constraints (`chk_rfqs_*`, `chk_quotations_*`, `revision_number BETWEEN 1 AND 5`), partial unique indexes (`idx_rfqs_unique_active`, `idx_escrow_milestones_company_to_vendor_unique`), `fk_escrow_milestones_booking`, `company_awarded_events`, and §6.11 S7 RPC summary.
- [`docs/sql/rls_policies.sql`](../sql/rls_policies.sql): replaced client write policies on `rfqs`, `quotations`, and `bookings` with `REVOKE ALL` / `GRANT SELECT` (`ADR-051`), removed Host access from `bookings_select` & Track 2 `escrow_milestones_select` (`ADR-052`), and extended `event_attachments_select_company` & `storage_event_attachments_read_company` with `company_awarded_events` (`ADR-055`).
