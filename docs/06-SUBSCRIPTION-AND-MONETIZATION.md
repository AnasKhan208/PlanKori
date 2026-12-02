# 06 — Subscription and Monetization Plan

> **Document Status:** Canonical Pricing, Quotas & Server-Side Feature Gating Specification  
> **Currency:** Bangladeshi Taka (`BDT` / `৳`) | **Annual Discount:** Pay 10 months, get 12 months (`~16.7%` off).

---

## 1. Monetization Model Overview

PlanKori uses a **Hybrid SaaS Subscription + Tiered Escrow Commission** model tailored to Bangladesh's event economy:
1. **Hosts** use PlanKori **free for core event posting and bidding** (`host_free`), paying **0% platform surcharge** on escrow transactions, maximizing demand-side liquidity. Optional `host_basic` and `host_premium` plans serve wedding families running multi-event private briefs or corporate HR/marketing teams.
2. **Event Management Companies** and **Vendors** pay affordable monthly/annual subscriptions (`Free`, `Basic`, `Premium`) to unlock higher monthly bid/RFQ/quotation quotas, expanded portfolios, verified priority badges, featured search placement, analytics, and **lower escrow commission rates** (`5.00%` → `3.00%` → `1.50%`).

---

## 2. Plan Comparison Matrices (Exact Database Values)

### 2.1 Host Plans (`target_role = 'host'`)

| Feature / Limit | `host_free` (Free) | `host_basic` (Basic) | `host_premium` (Premium) |
| :--- | :---: | :---: | :---: |
| **Monthly Price (`price_monthly_bdt`)** | `৳ 0` | `৳ 499` | `৳ 1,499` |
| **Annual Price (`price_annual_bdt`)** | `৳ 0` | `৳ 4,990` | `৳ 14,990` |
| **Published Events / Month (`max_events_per_month`)** | `2` | `8` | `Unlimited` (`NULL`) |
| **Direct Company Invites / Event (`max_invites_per_event`)** | `3` | `10` | `Unlimited` (`NULL`) |
| **Invite-Only Private Events (`is_invite_only`)** | No | Yes | Yes |
| **Escrow Platform Surcharge** | `0.00%` | `0.00%` | `0.00%` |
| **Analytics Dashboard (`has_analytics_access`)** | Basic summary | Basic summary | Full spend breakdown & CSV export |
| **Priority Badge / Support (`has_priority_badge`)** | Standard (72h dispute SLA) | Priority (48h dispute SLA) | Corporate Host Badge (24h SLA) |

### 2.2 Event Management Company Plans (`target_role = 'company'`)

| Feature / Limit | `company_free` (Free) | `company_basic` (Basic) | `company_premium` (Premium) |
| :--- | :---: | :---: | :---: |
| **Monthly Price (`price_monthly_bdt`)** | `৳ 0` | `৳ 1,499` | `৳ 3,999` |
| **Annual Price (`price_annual_bdt`)** | `৳ 0` | `৳ 14,990` | `৳ 39,990` |
| **Bids / Month (`max_bids_per_month`)** | `3` | `20` | `Unlimited` (`NULL`) |
| **Vendor RFQs Sent / Month (`max_rfqs_per_month`)** | `10` | `60` | `Unlimited` (`NULL`) |
| **Portfolio Images (`max_portfolio_images`)** | `6` | `20` | `50` |
| **Escrow Commission Rate (`commission_rate_pct`)** | **`5.00%`** | **`3.00%`** | **`1.50%`** |
| **Featured Directory Placement (`is_featured_eligible`)** | No | No | **Yes** (Top search boost) |
| **Priority Pro Badge (`has_priority_badge`)** | No | Yes (`Verified Pro`) | Yes (`Featured Premier`) |
| **Analytics Access (`has_analytics_access`)** | Basic counts | Bid conversion funnel | Full revenue, margin & vendor cost analytics |

### 2.3 Vendor / Service Provider Plans (`target_role = 'vendor'`)

| Feature / Limit | `vendor_free` (Free) | `vendor_basic` (Basic) | `vendor_premium` (Premium) |
| :--- | :---: | :---: | :---: |
| **Monthly Price (`price_monthly_bdt`)** | `৳ 0` | `৳ 999` | `৳ 2,499` |
| **Annual Price (`price_annual_bdt`)** | `৳ 0` | `৳ 9,990` | `৳ 24,990` |
| **Concurrent Active Services (`max_active_services`)** | `2` | `10` | `Unlimited` (`NULL`) |
| **Quotations Sent / Month (`max_quotations_per_month`)** | `5` | `30` | `Unlimited` (`NULL`) |
| **Portfolio Images per Service (`max_portfolio_images`)** | `4` | `6` | `10` |
| **Escrow Commission Rate (`commission_rate_pct`)** | **`5.00%`** | **`3.00%`** | **`1.50%`** |
| **Featured Directory Placement (`is_featured_eligible`)** | No | No | **Yes** (Top category boost) |
| **Priority Pro Badge (`has_priority_badge`)** | No | Yes (`Verified Pro`) | Yes (`Featured Premier`) |
| **Analytics Access (`has_analytics_access`)** | Basic counts | Quote win rate & calendar views | Full demand trends & revenue analytics |

---

## 3. Billing Cycle, Expiry & Grace Period Rules

1. **Checkout-Driven Billing (Bangladesh Gateway Reality):**
   - Subscriptions run on `30-day` (`monthly`) or `365-day` (`annual`) periods anchored to `current_period_start` → `current_period_end`.
   - Because SSLCommerz and bKash Sandbox do not guarantee universal tokenized auto-debit across all local MFS/debit cards, renewals are **checkout-driven** with proactive alerts.
2. **Pre-Expiry Notifications:**
   - Daily cron (`/api/cron/daily-maintenance`) checks active paid subscriptions expiring in **7 days** and **1 day** and sends an in-app notification + Resend reminder email with a direct 1-click renewal link.
3. **3-Day `past_due` Grace Period:**
   - When `now() > current_period_end` on a paid plan without renewal, status transitions to `'past_due'` and `grace_period_end = current_period_end + interval '3 days'`.
   - During the 3-day grace period, the user retains paid quotas and badges while a high-visibility warning banner prompts immediate renewal.
4. **Automatic Fallback to Free Tier (Day 4):**
   - If unpaid past `grace_period_end`, status becomes `'expired'` and the system switches `subscriptions.plan_id` to the user's role `'free'` plan (`host_free`, `company_free`, or `vendor_free`, `status = 'active'`)—or applies `scheduled_downgrade_plan_id` if one was pending.
   - **Zero-Data-Loss Downgrade Policy:** Existing portfolio images and services are **never deleted**. However:
     - Excess `vendor_services` beyond `max_active_services = 2` (ordered oldest-created kept active, newest paused) are automatically marked `is_active = false` so they pause in public search until the vendor upgrades or manually swaps which 2 stay active.
     - Existing `escrow_milestones` already generated keep their original snapshotted `commission_rate_pct`; only *newly* awarded bids or *newly* accepted quotations use the current plan's `5.00%` rate.

---

## 4. Upgrade & Downgrade Behavior

| Action | Timing | Financial & Quota Handling |
| :--- | :--- | :--- |
| **Free → Basic / Premium** | **Immediate** upon payment IPN success | `current_period_start = now()`, `current_period_end = now() + 30d/365d`. Existing `subscription_usage` counts for the current month remain intact, immediately unlocking the higher limit delta (e.g., if `bids_submitted_count = 3`, upgrading to `company_basic` immediately gives `17` more bids this month). |
| **Basic → Premium (Mid-Cycle Upgrade)** | **Immediate** upon checkout | Remaining unused whole days on `basic` are credited pro-rata against the `premium` price: `credit = ROUND(remaining_days / total_days * paid_basic_price, 2)` (minimum payable `৳ 10` gateway floor). Period resets for 30d/365d from upgrade timestamp. |
| **Monthly ↔ Annual Switch** | Scheduled at `current_period_end` (or immediate if upgrading tier simultaneously) | Applied seamlessly on renewal checkout. |
| **Premium → Basic / Free (Downgrade)** | **End of Current Billing Cycle** | Sets `scheduled_downgrade_plan_id` and `cancel_at_period_end = true` (if moving to Free). User keeps all paid perks they already paid for until `current_period_end`. |
| **Cancel Paid Plan** | **End of Current Billing Cycle** | Sets `cancel_at_period_end = true` and `cancelled_at = now()`. Reverts to role's Free plan at period end. No partial cash refunds for unused days in MVP. |

---

## 5. Server-Side Feature Gating Architecture

**Golden Rule:** Client UI badges, disabled buttons, and upgrade modals are **UX conveniences only**. Every quota, commission rate, featured flag, and invite-only gate **MUST** be enforced server-side.

### 5.1 Enforcement Layers
1. **Shared Quota Loader (`src/features/subscriptions/queries.ts`):**
   - Server utility `getActiveSubscriptionWithUsage(userId)` fetches the user's active `subscriptions JOIN subscription_plans` row (falling back cleanly to the role's `'free'` plan if missing) and current month's `subscription_usage` row (`Asia/Dhaka` month start).
2. **Atomic Quota Assertion & Increment (Single-RPC Transactional Pattern — `ADR-035`):**
   - `consume_monthly_quota(p_user_id, p_quota_type)` has `EXECUTE` revoked from `PUBLIC`, `anon`, and `authenticated` and granted solely to `service_role`, plus an internal guard rejecting `auth.uid() IS NOT NULL AND auth.uid() <> p_user_id`.
   - Clients and Server Actions never call `consume_monthly_quota()` directly. Instead, each Server Action (`publishEvent`, `submitBid`, `sendRfq`, `submitQuotation`) calls **one** `SECURITY DEFINER` lifecycle RPC (e.g. `publish_event(p_event_id)`) that validates ownership, state, rules, and plan gating with row locks (`SELECT ... FOR UPDATE`), calls `consume_monthly_quota(v_uid, ...)` internally in the same transaction, and writes the state transition atomically:
     - Locks `subscription_usage` for `(p_user_id, v_month)` and reads the user's active `subscription_plans` limit (`max_events_per_month`, `max_bids_per_month`, `max_rfqs_per_month`, `max_quotations_per_month`).
     - If limit is `NULL` (Unlimited), increments `subscription_usage` and returns `TRUE`.
     - Otherwise executes `UPDATE subscription_usage SET <col> = <col> + 1 WHERE subscriber_id = p_user_id AND period_month = v_month AND <col> < v_limit RETURNING id` (with `INSERT ... ON CONFLICT DO NOTHING` first).
     - If 0 rows updated → raises `QUOTA_EXCEEDED`, preventing race-condition double-clicks or parallel calls from bypassing monthly caps!
3. **Boolean & Count Gates:**
   - **Invite-only Events:** `publishEvent` / `createEvent` checks `plan.tier IN ('basic', 'premium')` when `is_invite_only = true`.
   - **Active Vendor Services:** `toggleVendorServiceActive` counts `SELECT count(*) FROM vendor_services WHERE vendor_id = ... AND is_active = true AND deleted_at IS NULL` inside the Server Action / DB trigger before allowing activation.
   - **Analytics Route Protection:** `/company/analytics`, `/vendor/analytics`, and `/host/analytics` Server Components check `plan.has_analytics_access` server-side before querying detailed revenue/margin aggregates, rendering an upgrade paywall card instead of leaking raw financial data.
   - **Featured Search Boost:** `companies.is_featured` and `vendors.is_featured` are synchronized strictly server-side when a `premium` subscription activates or expires—never writable by the provider.

---

## 6. Assumptions

1. **Launch Promotional Flexibility:** Admin can grant a user a temporary `trialing` or `active` Basic/Premium subscription via the Admin Panel (`FR-ADM-004`) without requiring a Sandbox payment, aiding initial Dhaka/Chattogram onboarding demos.
2. **Minimum Gateway Checkout Amount:** SSLCommerz & bKash require transactions `>= ৳ 10.00`; any pro-rata upgrade calculation resulting in `< ৳ 10.00` floors to `৳ 10.00`.
