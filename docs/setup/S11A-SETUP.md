# PlanKori — Slice S11a Setup & Verification Guide

**Slice:** S11a — Payments Foundation, SSLCommerz & bKash Sandbox Gateways, Milestone Funding & Subscription Checkout  
**Branch:** `slice/s11a-payments-funding`  
**Prerequisites:** Slices **S1–S10** and **T1** merged, `.env.local` configured (`ALLOW_DEV_SEED=true`, `SEED_USER_PASSWORD`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`).

---

## 1. Apply the S11a Database Migration

1. Open the Hosted Supabase **SQL Editor** for the PlanKori development project.
2. Paste and execute [`supabase/migrations/0011_s11a_payments_funding.sql`](../../supabase/migrations/0011_s11a_payments_funding.sql).
3. Verify it completes with zero errors. This migration creates/updates:
   - `notification_type` enum addition `'payment_refund_pending'` (also added to `notification_requires_email()`).
   - `payment_gateway`, `payment_purpose`, and `payment_status` enums + `public.payments` table (`metadata jsonb`, `idx_payments_gateway_trx_unique`, `idx_payments_milestone_live_unique`, `idx_payments_subscription_live_unique`, and `escrow_milestones.funded_payment_id`).
   - Column-scoped `SELECT` privileges on `public.payments` excluding `gateway_raw_payload`, `gateway_session_key`, `gateway_val_id`, and `failure_reason` (zero client `INSERT`/`UPDATE`/`DELETE`).
   - Client RPCs (`create_payment_session`, `create_subscription_payment_session`, `record_payment_session`), service-role-only RPCs (`get_payment_for_gateway`, `complete_payment`, `fail_payment`), and exception-isolated S11a notification/system-message triggers.

---

## 2. Run the Pasteable SQL Verification Script

1. Open a fresh tab in the Hosted Supabase **SQL Editor**.
2. Paste and execute [`docs/sql/tests/s11a-verify.sql`](../sql/tests/s11a-verify.sql).
3. Confirm all checks (`1..8`) in the output table return `PASS`:
   - Check 1: Enums, `payments` table, `funded_payment_id`, indexes, and `'payment_refund_pending'` present.
   - Check 2: Column-level `SELECT` exclusion (`42501` on hidden columns), zero client DML, and service-role-only RPC enforcement.
   - Check 3: `create_payment_session` sequential locking (`1 -> 2 -> 3`), `PAYMENT_ALREADY_IN_PROGRESS`, and 30-minute stale session cancellation.
   - Check 4: `complete_payment` on Track 1 advance transitions `events.status` -> `'in_progress'`, unlocks chat + system message, links `funded_payment_id`, and stays idempotent.
   - Check 5: `complete_payment` on Track 2 advance calls `confirm_booking` (`'confirmed'`, `'booked'` dates locked, vendor notification).
   - Check 6: Track 2 late-conflict double-booking auto-cancels losing booking, records `purpose = 'refund'`, and alerts payer + admins (`payment_refund_pending`).
   - Check 7: `create_subscription_payment_session` + `complete_payment` activates monthly and extends annual (`10×`) periods.
   - Check 8: `fail_payment` transitions (`failed` / `cancelled`) preserve `'succeeded'` immutability and strip sensitive fields in `whitelist_gateway_payload`.
4. All `'s11v-'` scratch rows are cleaned up automatically before and after running.

---

## 3. Environment Configuration (`.env.local`)

Copy the new S11a variables from [`.env.example`](../../.env.example) into `.env.local`:

```env
PAYMENT_GATEWAYS_ENABLED=sslcommerz,bkash

# Local mock gateway ONLY for pnpm test:e2e (DO NOT set in production or when SSLCOMMERZ_IS_LIVE=true)
GATEWAY_MOCK_BASE_URL=http://127.0.0.1:4100

# Replace with real credentials when manually testing live SSLCommerz / bKash sandboxes:
SSLCOMMERZ_STORE_ID=your_sslcommerz_sandbox_store_id
SSLCOMMERZ_STORE_PASSWORD=your_sslcommerz_sandbox_store_password
SSLCOMMERZ_IS_LIVE=false

BKASH_APP_KEY=your_bkash_sandbox_app_key
BKASH_APP_SECRET=your_bkash_sandbox_app_secret
BKASH_USERNAME=your_bkash_sandbox_username
BKASH_PASSWORD=your_bkash_sandbox_password
BKASH_BASE_URL=https://tokenized.sandbox.bka.sh/v1.2.0-beta
```

Note: `src/env.ts` (`validateGatewayMockGuard()`) intentionally refuses to run if `GATEWAY_MOCK_BASE_URL` is set alongside `NODE_ENV=production` or `SSLCOMMERZ_IS_LIVE=true`.

---

## 4. Re-Seed & Run Automated Verification

```powershell
pnpm seed:dev -- --yes
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e
```

`playwright.config.ts` automatically launches the local Next.js dev server **and** the mock gateway (`tests/e2e/mock-gateway/server.ts` on port `4100`).

---

## 5. REQUIRED Manual Real-Sandbox Checklist (SSLCommerz + bKash)

Automated Playwright tests verify against the local mock gateway. Before deploying to production, test **real** SSLCommerz Sandbox and bKash Sandbox pages manually:

1. **Expose localhost via a tunnel (required for SSLCommerz IPN callbacks):**
   - Start `pnpm dev` cleanly with real sandbox credentials in `.env.local` and **NO** `GATEWAY_MOCK_BASE_URL` set.
   - Expose port `3000` with Cloudflare Tunnel (`cloudflared tunnel --url http://localhost:3000`) or ngrok (`ngrok http 3000`) and set `NEXT_PUBLIC_APP_URL` to the HTTPS tunnel URL (restart `pnpm dev` afterward).
2. **SSLCommerz Sandbox:**
   - Sign in as Host (`host.dhaka@plankori.test` or a fresh awarded host), click **Pay Milestone** -> **SSLCommerz**.
   - Confirm redirect to real `sandbox.sslcommerz.com`, pick any sandbox card/mobile banking test button -> **Success**.
   - Confirm SSLCommerz IPN (`POST /api/payments/sslcommerz/ipn`) + Callback (`POST /api/payments/sslcommerz/callback`) redirect cleanly to `/payments/result?ref=PKP-...` showing **Payment Confirmed**, milestone status **Funded**, and `gateway_trx_id` stored without sensitive card data.
   - Repeat canceling on SSLCommerz hosted page and confirm `/payments/result` shows **Cancelled** + Retry button works.
3. **bKash Tokenized Checkout Sandbox:**
   - Click **Pay Milestone** or **Pay Subscription** -> **bKash**.
   - Confirm redirect to real `tokenized.sandbox.bka.sh`, enter the official bKash sandbox test wallet/OTP/PIN provided in your bKash Developer Portal.
   - Confirm return to `/api/payments/bkash/callback` -> `/payments/result?ref=PKP-...` showing **Payment Confirmed** and subscription or milestone activated.
4. **Slow Validation / Reconcile Check:**
   - Simulate closing the tab before redirect finishes and open `/payments/result?ref=PKP-...` directly -> verify **Check payment status now** button reconciles with gateway and updates to **Succeeded**.
