# 06 — Subscription and Monetization Plan (Updated in Slice S10)

> **SUPERSEDED SPECIFICATION NOTICE (`S10` / `S11a`):** The original 3-tier (`Free` / `Basic` / `Premium`) plan tables, tiered commission rates (`5%`/`3%`/`1.5%`), monthly host caps (`2`/`8`/Unlimited), pro-rata Basic-to-Premium upgrade calculator, analytics paywalls, and featured-placement tier sync from earlier drafts are **SUPERSEDED / CANCELLED** by Slice S10 Decisions (`ADR-066`–`ADR-070`). Online SSLCommerz & bKash checkout on `/settings/subscription` is live as of Slice S11a (`ADR-071`–`ADR-076`).
>
> **Document Status:** Canonical S10 Pricing, Quotas, Commission & Server-Side Feature Gating Specification  
> **Currency:** Bangladeshi Taka (`BDT` / `৳`) | **Annual Discount:** `10 × monthly_price` (two months free) · Billing periods: `30 days` (monthly) / `365 days` (annual) + `3 days` grace.

---

## 1. Monetization Model Overview (D1)

PlanKori uses a **One-Paid-Plan-Per-Role Subscription + Configurable Platform Escrow Commission** model:
1. **Hosts (`host_free` → `host_monthly`):** A Host's **first 5 published events ever** (lifetime, not monthly) are **free** (`events.published_at IS NOT NULL`). After publishing 5 events, the Host needs **`host_monthly`** (`৳ 100 / month` or `৳ 1,000 / year`) to publish more events. Hosts can cancel anytime; existing events continue running after cancelling, and Hosts always pay **0% platform commission**. Invite-only mode and 10 invites per event are included for all hosts.
2. **Event Management Companies (`company_free` → `company_pro`):** Companies subscribe to **`company_pro`** (`৳ 3,000 / month` or `৳ 30,000 / year`) to browse the open job board (`company_open_events`), submit bids, receive direct invitations, and send new vendor RFQs. On `company_free`, existing already-awarded events, execution checklists, chat, bookings, bid updates/withdrawals, and invitation viewing/declining keep working normally. Company Pro carries **100 bids/month** and **200 RFQs/month** fair-use anti-spam caps.
3. **Service Vendors (`vendor_free` → `vendor_pro`):** Vendors subscribe to **`vendor_pro`** (`৳ 2,500 / month` or `৳ 25,000 / year`) to receive new RFQs, submit quotations (`200/month` fair-use anti-spam cap), list unlimited active service packages, and attach up to 10 photos per service. On `vendor_free`, vendors can list **up to 3 active service packages** (4 photos per service), maintain their 90-day calendar, complete existing bookings, revise/withdraw/decline already-open RFQs, and respond in chat.
4. **Configurable Commission (`platform_settings`, D4):** Commission is charged on confirmed **contract or booking milestone values** (`escrow_milestones`) for Companies (`commission_company_pct`) and Vendors (`commission_vendor_pct`), defaulting to **`3.00%`** each and admin-editable in `[3.00%, 5.00%]` (max 2 decimals). Legacy `subscription_plans.commission_rate_pct` is `0` and **DEPRECATED**.

---

## 2. Active Subscription Plans (6 Canonical Active Rows, D2)

Legacy plan codes (`host_basic`, `host_premium`, `company_basic`, `company_premium`, `vendor_basic`, `vendor_premium`) stay in `subscription_plans` with `is_active = false` solely for foreign-key history; paid plans reuse `tier = 'basic'` (where `'basic'` means *paid* and `'premium'` enum value is unused).

| Feature / Limit | `host_free` | `host_monthly` (Paid) | `company_free` | `company_pro` (Paid) | `vendor_free` | `vendor_pro` (Paid) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **`tier` Enum** | `'free'` | `'basic'` | `'free'` | `'basic'` | `'free'` | `'basic'` |
| **`can_transact`** | `false` | `true` | `false` | `true` | `false` | `true` |
| **Monthly Price (`price_monthly_bdt`)** | `৳ 0` | **`৳ 100`** | `৳ 0` | **`৳ 3,000`** | `৳ 0` | **`৳ 2,500`** |
| **Annual Price (`price_annual_bdt`)** | `৳ 0` | **`৳ 1,000`** | `৳ 0` | **`৳ 30,000`** | `৳ 0` | **`৳ 25,000`** |
| **Lifetime Published Events (`max_events_lifetime`)** | **`5`** | Unlimited (`NULL`) | n/a | n/a | n/a | n/a |
| **Invites / Event (`max_invites_per_event`)** | `10` | `10` | n/a | n/a | n/a | n/a |
| **Invite-Only Events (`is_invite_only`)** | Allowed | Allowed | n/a | n/a | n/a | n/a |
| **Bids / Month (`max_bids_per_month`)** | n/a | n/a | `0` (gating blocks) | **`100`** *(fair-use)* | n/a | n/a |
| **Vendor RFQs / Month (`max_rfqs_per_month`)** | n/a | n/a | `0` *(200 allowed only on existing awarded events)* | **`200`** *(fair-use)* | n/a | n/a |
| **Active Services (`max_active_services`)** | n/a | n/a | n/a | n/a | **`3`** | Unlimited (`NULL`) |
| **Quotations / Month (`max_quotations_per_month`)** | n/a | n/a | n/a | n/a | `0` | **`200`** *(fair-use)* |
| **Portfolio Images (`max_portfolio_images`)** | `0` (n/a) | `0` (n/a) | `6` | `20` | `4` | `10` |
| **Commission Source** | `0.00%` | `0.00%` | `platform_settings` (`3.00–5.00%`) | `platform_settings` (`3.00–5.00%`) | `platform_settings` (`3.00–5.00%`) | `platform_settings` (`3.00–5.00%`) |

---

## 3. Cron-Independent Effective Plan Resolution & Grace Period (D3, D7)

1. **Single Source of Truth (`public.effective_plan(p_user_id)`):**
   - `STABLE SECURITY DEFINER` SQL function (clients read via `get_my_subscription_summary()` using `auth.uid()`).
   - Resolves to the paid plan of the user's current `subscriptions` row **if and only if**:
     - `status IN ('active', 'trialing') AND now() <= current_period_end`, **OR**
     - `status IN ('active', 'trialing', 'past_due') AND now() <= COALESCE(grace_period_end, current_period_end + interval '3 days')` (`is_in_grace = true`).
   - In every other case (missing row, expired past grace, `cancelled`, or `'free'`), `effective_plan()` immediately resolves to the user's role `'free'` plan **even before daily cron executes** (protecting correctness on Vercel Hobby's once-daily cron).
2. **Activation & Renewal Periods (`activate_subscription`, service role only):**
   - Duration: `30 days` (`monthly`) or `365 days` (`annual`), `grace_period_end = period_end + interval '3 days'`.
   - Renewals while an existing paid subscription is still active or in grace **extend from `existing.current_period_end`** so paid days are never lost.
3. **Cancellation & Resume (`schedule_cancel_at_period_end`, `resume_subscription`):**
   - Sets or clears `cancel_at_period_end`. Paid privileges stay intact until `current_period_end`; existing events, bids, bookings, tasks, and chat threads never break.
4. **Downgrade / Expiry Cron (`process_subscription_expiries`, service role only):**
   - Transitions paid `active`/`trialing` rows past `current_period_end` (`cancel_at_period_end = false`) into `past_due` (granting `+3 days` grace).
   - Moves rows past `grace_period_end` (or `cancel_at_period_end = true` past `current_period_end`) to `expired` / `cancelled` and switches the user to their role `'free'` plan (`status = 'active'`).
   - **Vendor Free Service Pause:** When a vendor falls back to `vendor_free`, keeps the **oldest 3** active services (`created_at ASC, id ASC`) active and pauses newer overflow services (`is_active = false`) without deleting any data or images.
   - **Idempotent Expiry Reminders:** Sends `subscription_expiring` (`email_required = true`) once per window (`7d`, `1d`, `grace_start`) checked via `notifications.params->>'window'`.

---

## 4. Platform Commission Settings (D4)

- Stored in `public.platform_settings` (`commission_company_pct`, `commission_vendor_pct`, default `3.00`, RLS enabled, **zero** `anon`/`authenticated` table grants).
- Read internally by `get_commission_rate(p_party)` inside `award_event_to_bid()` (Track 1) and `accept_quotation()` (Track 2), snapshotting the live rate onto `escrow_milestones` and `bookings` so existing contracts preserve their original rate.
- Updated strictly by Admins via `admin_set_commission_rate(p_party, p_pct)` (`3.00 <= p_pct <= 5.00`, max 2 decimals), logging old and new values in `audit_logs`.
- Public pricing & live commission rates are returned anonymously by `get_public_pricing()`.

---

## 5. Server-Side Gating Matrix (D5 / D6)

**Error Codes:** Subscription/plan eligibility blocks return **`SUBSCRIPTION_REQUIRED`**; sending an RFQ to a non-subscribed vendor returns **`VENDOR_NOT_ACCEPTING_RFQS`** (never leaking vendor plan details publicly); fair-use anti-spam caps return **`QUOTA_EXCEEDED`** (`100` bids / `200` RFQs / `200` quotations / month).

1. **Host (`publish_event`):**
   - Locks Host's `profiles` row (`FOR UPDATE`), checks `effective_plan()` (`max_events_lifetime`), counts `events` with `host_id = v_uid AND published_at IS NOT NULL`, raises `SUBSCRIPTION_REQUIRED` if count >= `5` on `host_free`, and sets `published_at = now()` inside the same transaction. Drafts do not count. `invite-only` and `10 invites/event` are open to all hosts.
2. **Company (`company_open_events`, `submit_bid`, `send_rfq`):**
   - `company_open_events` requires `can_transact` (from `effective_plan`) to show public/open events (always still showing directly invited events).
   - `submit_bid` requires `can_transact` (`SUBSCRIPTION_REQUIRED`), then checks fair-use `100/mo` cap (`QUOTA_EXCEEDED`). Editing/withdrawing existing bids always works.
   - `send_rfq` allows `company_pro` (`200/mo`) OR a lapsed company finishing already-awarded work (`awarded`/`in_progress`, fair-use `200/mo`).
3. **Vendor (`public_vendors.accepts_rfqs`, `search_public_vendors`, `send_rfq`, `submit_quotation`, `set_vendor_service_active`):**
   - `public_vendors` and `search_public_vendors` expose boolean `accepts_rfqs` (from `effective_plan().can_transact`) with zero subscription/tier metadata.
   - `send_rfq` checks target vendor's `effective_plan().can_transact` -> rejects with `VENDOR_NOT_ACCEPTING_RFQS` if false.
   - `submit_quotation` checks calling vendor's `effective_plan().can_transact` -> rejects with `SUBSCRIPTION_REQUIRED` if false, else fair-use `200/mo` (`QUOTA_EXCEEDED`). Revisions, withdrawals, declines, and active booking workflows stay open.
   - `set_vendor_service_active` checks `effective_plan().max_active_services` (`3` on `vendor_free`, `NULL` on `vendor_pro`).

---

## 6. Pages & Admin Overrides (D8 / D9)

- **`/pricing` (Public EN/BN):** Displays all 6 active plans, Monthly/Annual toggle (`10×` prices), live `CommissionExplainer` (`get_public_pricing()`), and 4-item FAQ.
- **`/settings/subscription` (All Authenticated Users):** Shows `SubscriptionStatusCard`, `FreeEventsMeter` / `FairUseMeter`, schedule-cancel & resume controls, live SSLCommerz & bKash Monthly/Annual (`10×`) `SubscriptionCheckoutPanel` (`initiateSubscriptionCheckout`), and `SubscriptionPaymentHistory` rows from `payments`.
- **`/admin/subscriptions` (Admin Only):** Configures `commission_company_pct` / `commission_vendor_pct` (`3.00%–5.00%`), searches users via `admin_search_user_subscriptions()`, grants temporary/trial subscriptions (`admin_grant_subscription`), revokes paid plans (`admin_revoke_subscription`), and shows audit history.
