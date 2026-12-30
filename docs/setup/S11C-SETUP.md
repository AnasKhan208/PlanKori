# PlanKori — Slice S11c Setup & Verification Guide

**Slice:** S11c — Event & Booking Cancellations, Refund Tiers, Retention Payouts, Cascade & Provider Strikes  
**Branch:** `slice/s11c-cancellation-refunds`  
**Prerequisites:** Slices **S1–S11b** and **T1** applied on Hosted Dev Supabase, `.env.local` configured (`ALLOW_DEV_SEED=true`, `SEED_USER_PASSWORD`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`).

---

## 1. Apply the S11c Database Migrations (Two Files, In Order)

1. Open the Hosted Supabase **SQL Editor** for the PlanKori development project.
2. Paste and execute [`supabase/migrations/0013a_s11c_enum_additions.sql`](../../supabase/migrations/0013a_s11c_enum_additions.sql) **first**. This safely commits `'cancelled'` on `milestone_status` and `'contract_cancelled'`, `'refund_settled'`, `'strike_threshold'` on `notification_type`.
3. In the same or a new tab, paste and execute [`supabase/migrations/0013_s11c_cancellation_refunds.sql`](../../supabase/migrations/0013_s11c_cancellation_refunds.sql). This creates/updates:
   - `public.escrow_milestones`: `retained_amount`, `retained_commission_amount`, `retained_net_payout_amount`, `cancelled_at`, `cancellation_ref`, and `chk_escrow_milestones_refunded_math`.
   - `public.provider_strikes`: RLS enabled, zero direct client access, unique indexes preventing duplicate strikes per cancellation.
   - `public.platform_settings`: `refund_mode` seeded to `'sandbox_auto'` (`'sandbox_auto'` | `'admin_manual'`), plus `get_refund_mode()`.
   - `public.payments`: partial unique index `idx_payments_milestone_cancel_refund_unique` preventing duplicate cancellation refund rows per milestone.
   - Functions: `cancellation_refund_pct`, `preview_cancellation`, extended `cancel_event` & `cancel_booking` (replacing 2-arg overloads), `company_withdraw_from_event`, `service_role`-only `settle_pending_refunds`, admin-only `admin_log_refund`, updated `admin_log_payout`, updated `complete_payment` (late-conflict recovery for `contract_cancelled` sessions), and updated `get_receipt` ("Refund advice" & retention payout breakdown).
   - Views: admin-only `admin_strike_review`, updated `company_awarded_events` (includes `'cancelled'`), `my_payment_ledger` (`refunded_total`, `payment_kind`, `refund_mode`, `original_payment_reference`), and `my_escrow_milestones_ledger` (retention columns).
   - Triggers: S11a late-conflict triggers scoped away from normal cancellations, S9 event/booking/bid triggers updated to append `cancelled_by_payer`/`cancelled_by_payee` before locking and emit `contract_cancelled`, plus `trg_s11c_payments_refund_settled_notify`.

---

## 2. Run the Pasteable SQL Verification Script

1. Open a fresh tab in the Hosted Supabase **SQL Editor**.
2. Paste and execute [`docs/sql/tests/s11c-verify.sql`](../sql/tests/s11c-verify.sql).
3. Confirm every check prints `PASS`. All `'s11cv-'` scratch rows are cleaned up automatically before and after running (even on error).

---

## 3. Switching `refund_mode` via SQL (Admin Settings UI Arrives in S13)

Until the S13 admin settings screen is built, toggle `refund_mode` in the Supabase SQL Editor:

```sql
-- Switch to manual admin refund logging:
UPDATE public.platform_settings
SET value_text = 'admin_manual', updated_at = now()
WHERE key = 'refund_mode';

-- Settle an initiated refund row manually (must run as an admin JWT):
-- SELECT public.admin_log_refund('<refund-payment-uuid>', 'SSL-REF-20261226-001', 'Refunded via gateway portal');

-- Switch back to simulated sandbox auto-settlement:
UPDATE public.platform_settings
SET value_text = 'sandbox_auto', updated_at = now()
WHERE key = 'refund_mode';
```

> **Note on `settle_pending_refunds()`:** This function is `service_role`-only, idempotent, and intentionally **not scheduled** in S11c (daily cron scheduling belongs to **Slice S14**). Calling it manually via `service_role` in `sandbox_auto` mode also settles S11a late-conflict refund obligations.

---

## 4. Schema & RLS Sync Notes

- Synced `docs/sql/schema.sql` (`milestone_status`, `notification_type`, `escrow_milestones`, `provider_strikes`, `platform_settings.refund_mode`, `idx_payments_milestone_cancel_refund_unique`, section `6.17`).
- Synced `docs/sql/rls_policies.sql` (`provider_strikes`, `admin_strike_review`, updated views, and S11c RPC privilege summary).

---

## 5. Re-Seed & Run Automated Verification

```powershell
pnpm seed:dev -- --yes
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e
```
