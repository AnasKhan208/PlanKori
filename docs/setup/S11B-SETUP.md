# PlanKori — Slice S11b Setup & Verification Guide

**Slice:** S11b — Milestone Release Requests, Payer Approval, 72-Hour Auto-Approval, Settlement, Final-Milestone Completion, Ledgers & Printable Receipts  
**Branch:** `slice/s11b-release-completion-ledger`  
**Prerequisites:** Slices **S1–S11a** and **T1** applied on Hosted Dev Supabase, `.env.local` configured (`ALLOW_DEV_SEED=true`, `SEED_USER_PASSWORD`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`).

---

## 1. Apply the S11b Database Migration

1. Open the Hosted Supabase **SQL Editor** for the PlanKori development project.
2. Paste and execute [`supabase/migrations/0012_s11b_release_completion_ledger.sql`](../../supabase/migrations/0012_s11b_release_completion_ledger.sql).
3. Verify it completes with zero errors. This migration creates/updates:
   - `notification_type` enum addition `'milestone_release_approved'` (in-app alert; `'milestone_released'` continues to send critical emails).
   - `public.escrow_milestones` columns: `release_requested_by`, `auto_approve_after`, `approved_at`, `approved_by`, `auto_approved`, `payout_payment_id`, plus `chk_escrow_milestones_release_note_len` (`<= 500` chars) and `idx_escrow_milestones_auto_approve`.
   - `public.payments` partial unique index `idx_payments_milestone_payout_unique` on `(milestone_id) WHERE purpose = 'payout'`, plus documented `metadata.direction` (`'in'` / `'out'`) backfill.
   - `public.platform_settings.value_text` (nullable `value_numeric`) with `payout_mode = 'sandbox_auto'` (`'sandbox_auto'` | `'admin_manual'`).
   - Updated `create_payment_session` and `complete_payment` allowing Track 2 final milestones to be funded while a booking is `'delivered'`.
   - Revoked client `EXECUTE` grants on superseded S8 RPCs `confirm_booking_completed` and `confirm_event_completed`.
   - Client RPCs (`get_payout_mode`, `request_milestone_release`, `approve_milestone_release`, admin-only `admin_log_payout`, `get_receipt`), internal/service-role RPCs (`complete_booking_internal`, `complete_event_internal`, `settle_milestone_release`, `approve_milestone_release_internal`, and **unscheduled** `process_auto_approvals`), `security_barrier` ledger views (`my_payment_ledger`, `my_escrow_milestones_ledger`), and `trg_s11b_escrow_milestones_notify`.

---

## 2. Run the Pasteable SQL Verification Script

1. Open a fresh tab in the Hosted Supabase **SQL Editor**.
2. Paste and execute [`docs/sql/tests/s11b-verify.sql`](../sql/tests/s11b-verify.sql).
3. Confirm all checks (`1..8`) in the output table return `PASS`:
   - Check 1: Zero client DML on `escrow_milestones`/`payments` (incl. new columns), `service_role`-only locks, revoked S8 completion RPCs, and `get_payout_mode()`.
   - Check 2: `request_milestone_release` (payee-only, funded-only, contact redaction, Track 1/Track 2 final guards, repeat block, and date-gated 72h `auto_approve_after`).
   - Check 3: `approve_milestone_release` in `sandbox_auto`, payout row (`payer_id = beneficiary`, `payee_id = NULL`, `direction = 'out'`), unique payout index, and commission math.
   - Check 4: `admin_manual` hold (`approved_for_release`), `admin_log_payout` admin-only enforcement, required reference, and `audit_logs` write.
   - Check 5: `process_auto_approvals()` is not executable by clients, not referenced by any trigger or cron job, skips undue requests, approves due requests, and is idempotent.
   - Check 6: Final-milestone completion of Track 2 bookings & Track 1 events, open-booking full rollback with `"the event still has open vendor bookings"`, plus auto-approval and admin release completion paths.
   - Check 7: `get_receipt` authorization, masked transaction ID, S9 safe party labels, hidden commission for payers, zero PII/raw payload, and `my_payment_ledger` / `my_escrow_milestones_ledger` isolation.
   - Check 8: Exception-isolated notifications (`milestone_release_requested`, `milestone_release_approved`, `milestone_released`) and chat system messages (`release_requested`, `release_approved`, `release_auto_approved`, `payout_recorded`, `booking_completed`, `event_completed`).
4. All `'s11bv-'` scratch rows are cleaned up automatically before and after running.

---

## 3. Switching `payout_mode` via SQL (Admin Settings UI Arrives in S13)

Until the S13 admin payment settings screen is built, toggle `payout_mode` in the Supabase SQL Editor:

```sql
-- Switch to manual admin bank payout logging:
UPDATE public.platform_settings
SET value_text = 'admin_manual', updated_at = now()
WHERE key = 'payout_mode';

-- Log a manual payout for an approved_for_release milestone (must run as an admin JWT):
-- SELECT public.admin_log_payout('<milestone-uuid>', 'BEFTN-20261209-1234', 'Settled via BRAC Bank');

-- Switch back to simulated sandbox payouts:
UPDATE public.platform_settings
SET value_text = 'sandbox_auto', updated_at = now()
WHERE key = 'payout_mode';
```

> **Note on `process_auto_approvals()`:** This function is intentionally **not scheduled** in S11b because payers cannot dispute or object until **Slice S12**. Daily cron scheduling belongs to **Slice S14** after S12 disputes are live.

---

## 4. Schema & RLS Sync Notes

- Updated `docs/sql/schema.sql` (`notification_type`, `escrow_milestones`, `idx_payments_milestone_payout_unique`, `platform_settings` seed, and section `6.16`).
- Updated `docs/sql/rls_policies.sql` (`my_payment_ledger`, `my_escrow_milestones_ledger`, and S11b RPC privilege summary).

---

## 5. Re-Seed & Run Automated Verification

```powershell
pnpm seed:dev -- --yes
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e
```
