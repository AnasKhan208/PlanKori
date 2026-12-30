# 05 — Business Rules and State Machines

> **Document Status:** Canonical Domain Logic & State Transition Specification  
> **Single Source of Truth:** Enum values match `docs/sql/schema.sql` verbatim. All transitions are enforced inside Server Actions / Route Handlers / SQL functions—never solely in client React state.

---

## 1. Entity Lifecycle State Machines

### 1.1 Event Lifecycle (`public.event_status`)

```mermaid
stateDiagram-v2
    [*] --> draft
    draft --> published : Host publishes (quota check)
    draft --> cancelled : Host deletes or cancels
    published --> bidding_closed : Host closes early or deadline passes
    published --> awarded : Host accepts 1 winning bid
    published --> cancelled : Host cancels (0 funded escrow)
    published --> expired : Deadline + 7d award window elapsed
    bidding_closed --> awarded : Host accepts 1 winning bid
    bidding_closed --> cancelled : Host cancels
    bidding_closed --> expired : 7d award window elapsed
    awarded --> in_progress : Advance escrow milestone funded
    awarded --> cancelled : Cancelled before completion
    awarded --> disputed : Host or Company opens dispute
    in_progress --> completed : Event date passed & Host confirms
    in_progress --> cancelled : Emergency cancellation
    in_progress --> disputed : Host or Company opens dispute
    disputed --> in_progress : Dispute resolved / withdrawn
    disputed --> completed : Admin resolves in favor of completion
    disputed --> cancelled : Admin resolves with full refund
    completed --> [*]
    cancelled --> [*]
    expired --> [*]
```

| From | Event / Trigger | Actor | Guard Condition | Side Effects | To |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `draft` | Publish Event | Host | Valid dates (`bidding_deadline < event_date`), monthly quota ok | Increment `events_posted_count` | `published` |
| `published` | Deadline Reached / Manual Close | System / Host | `now() >= bidding_deadline` or Host action | Stop new bid submissions | `bidding_closed` |
| `published` / `bidding_closed` | Accept Winning Bid | Host | Target bid `status IN ('submitted', 'shortlisted')` | Reject other bids, set `winning_bid_id`, create 3 `host_to_company` milestones, open chat | `awarded` |
| `published` / `bidding_closed` | Award Window Expired | Cron | `now() > bidding_deadline + interval '7 days'` and no `winning_bid_id` | Expire remaining open bids, notify Host | `expired` |
| `awarded` | Advance Milestone Funded | Payment IPN | `advance` milestone `status = 'funded'` | Unlock Host/Company contact info, enable RFQ workspace | `in_progress` |
| `in_progress` | Mark Ready & Approve Final Milestone | Awarded Company (`mark_event_ready` + `request_milestone_release` on Track 1 final) → Host (`approve_milestone_release` on final; or Cron +72h `process_auto_approvals` in `S14`) | `COALESCE(event_end_date, event_date) <= today_dhaka`, all bookings `completed`/`cancelled`, `ready_for_completion_at IS NOT NULL`, final milestone `release_requested` | Internal `complete_event_internal()` sets `completed_at`, increments `companies.completed_events_count` once (`ADR-080`); settles final payout; unlocks reviews (`S12`) | `completed` |
| `awarded` / `in_progress` | Open Dispute | Host / Company | Linked milestone funded | Freeze targeted milestone (`disputed`) | `disputed` |

---

### 1.2 Bid Lifecycle (`public.bid_status`)

```mermaid
stateDiagram-v2
    [*] --> submitted : Verified Company submits bid
    submitted --> shortlisted : Host shortlists
    submitted --> accepted : Host awards event
    submitted --> rejected : Host rejects or awards another
    submitted --> withdrawn : Company withdraws before award
    submitted --> expired : valid_until passed or event expired
    shortlisted --> accepted : Host awards event
    shortlisted --> rejected : Host rejects or awards another
    shortlisted --> withdrawn : Company withdraws
    shortlisted --> expired : valid_until passed or event expired
    accepted --> [*]
    rejected --> [*]
    withdrawn --> [*]
    expired --> [*]
```

- **Guard:** Only companies with `companies.verification_status = 'verified'` and available `max_bids_per_month` quota can create a bid via `submit_bid()` on a `published` event before `bidding_deadline` (`is_invite_only = false` in `S4`; `S5` extends to invited companies).
- **Quota & Finality Rules:**
  - Withdrawing a bid does **not** restore the monthly bid quota slot (prevents spam-bid-and-withdraw gaming).
  - A withdrawn bid is **final** for that `(event_id, company_id)` pair; the row stays and the company cannot re-bid on the same event.
  - Cancelling an event via `cancel_event()` atomically transitions active (`submitted` / `shortlisted`) bids to `expired`.
  - A `submitted` bid whose `valid_until` has passed displays a derived `"Expired"` label in the UI until the `S14` daily cron updates its DB status.
- **Bid Payload Rules:**
  - `proposed_amount > 0` (`NUMERIC(12,2)`, max 2 decimals; separate required field — UI auto-fills line-item subtotal until edited).
  - `cover_letter`: 50–3,000 chars; `package_details`: JSON array of 1–30 items (`{title, description, quantity, unit_price}`, `<= 20,000` chars); `proposed_timeline`: JSON array of 0–15 items (`{title, due_date?, notes}`, `<= 20,000` chars).
  - `valid_until`: strictly later than `bidding_deadline` and not later than `00:00 Asia/Dhaka` of `event_date` (UI defaults to `min(bidding_deadline + 7 days, 00:00 Asia/Dhaka of event_date)`).

---

### 1.3 RFQ Lifecycle (`public.rfq_status`)

```mermaid
stateDiagram-v2
    [*] --> sent : Company dispatches RFQ via send_rfq() (quota check; no draft UI in S7)
    sent --> quoted : Vendor submits quotation (quota check)
    sent --> declined : Vendor declines RFQ
    sent --> cancelled : Company cancels RFQ
    sent --> expired : response_deadline elapsed
    quoted --> negotiating : Company sends counter-offer
    quoted --> accepted : Company accepts quotation
    quoted --> declined : Vendor withdraws quotation
    quoted --> cancelled : Company cancels RFQ (quotation -> rejected)
    quoted --> expired : Quotation valid_until elapsed
    negotiating --> accepted : Company accepts revised quote
    negotiating --> declined : Vendor withdraws quotation
    negotiating --> cancelled : Company cancels RFQ (quotation -> rejected)
    negotiating --> expired : Quotation valid_until elapsed
    accepted --> [*]
    declined --> [*]
    cancelled --> [*]
    expired --> [*]
```

- **S7 RFQ Window & Anti-Spam Rules (`ADR-054`):**
  - `service_date` must be `>= today_dhaka` and within the 3-day setup window `[GREATEST(today_dhaka, event_date - 3), COALESCE(event_end_date, event_date)]`.
  - `response_deadline` must fall within `[now + 24h, now + 14d]` and strictly before `00:00:00 Asia/Dhaka` on `service_date` (UI default `72h`, clamped).
  - Active RFQs per event (`status IN ('sent', 'quoted', 'negotiating', 'accepted')`) are capped at `30`, and partial unique index enforces at most one active RFQ per `(event_id, vendor_id, category_id)`.
  - Draft RFQs (`draft`) stay unused in S7; RFQs/quotations past deadline display a derived `"Expired"` badge and reject late actions until S14 cron updates rows.

---

### 1.4 Quotation Lifecycle (`public.quotation_status`)

```mermaid
stateDiagram-v2
    [*] --> submitted : Vendor submits initial quote (v1; quota check)
    submitted --> countered_by_company : Company counters (revision_number < 5)
    submitted --> accepted : Company accepts -> creates Booking (v1)
    submitted --> rejected : Company cancels parent RFQ
    submitted --> withdrawn : Vendor withdraws (RFQ -> declined)
    submitted --> expired : valid_until passed
    countered_by_company --> revised_by_vendor : Vendor revises price/items (rev + 1; 0 quota)
    countered_by_company --> withdrawn : Vendor withdraws (RFQ -> declined)
    countered_by_company --> rejected : Company cancels parent RFQ
    countered_by_company --> expired : valid_until passed
    revised_by_vendor --> countered_by_company : Company counters (if revision_number < 5)
    revised_by_vendor --> accepted : Company accepts -> creates Booking
    revised_by_vendor --> rejected : Company cancels parent RFQ
    revised_by_vendor --> withdrawn : Vendor withdraws (RFQ -> declined)
    revised_by_vendor --> expired : valid_until passed
    accepted --> [*]
    rejected --> [*]
    withdrawn --> [*]
    expired --> [*]
```

- **Max 5 Rounds Interpretation (`ADR-054`):** `revision_number` counts quotation versions (`1..5`), starting at `1` (`submitted`) and allowing at most **4 company counters + 4 vendor revisions** (`v2..v5`). Company can call `counter_quotation` only while `revision_number < 5`; at version `5`, Company can only accept or cancel, and Vendor can only withdraw.
- **Exact Line-Item Sum:** In `submit_quotation` and `revise_quotation`, `quoted_amount` must strictly equal $\sum \text{ROUND}(\text{quantity} \times \text{unit\_price}, 2)$ over 1–30 itemized entries (`<= 20,000` serialized chars). `valid_until` defaults to `+7 days` (max `+30 days`).

---

### 1.5 Booking Lifecycle (`public.booking_status`)

```mermaid
stateDiagram-v2
    [*] --> pending_advance : Quotation accepted (Track 2 30/40/30 milestones created)
    pending_advance --> confirmed : Advance milestone funded (S8/S11 locks date)
    pending_advance --> cancelled : Cancelled before advance paid
    confirmed --> in_delivery : Vendor starts setup / dispatch
    confirmed --> cancelled : Cancelled (policy refund rules)
    confirmed --> disputed : Party opens dispute
    in_delivery --> delivered : Vendor marks delivered
    in_delivery --> disputed : Party opens dispute
    delivered --> completed : Company approves final Track 2 milestone release (S11b)
    delivered --> disputed : Party opens dispute
    disputed --> confirmed : Dispute resolved / withdrawn
    disputed --> completed : Admin resolves release
    disputed --> cancelled : Admin resolves full refund
    completed --> [*]
    cancelled --> [*]
```

- **Double-Booking & `pending_advance` Rules (`ADR-053`, `ADR-058`):** Creating a `pending_advance` booking upon quotation acceptance does **not** lock `vendor_availability` (`status = 'booked'`) and does not block other companies from accepting quotations on that date. Another booking conflicts with `accept_quotation()` only when its status is already `'confirmed'`, `'in_delivery'`, or `'delivered'`. When `confirm_booking()` (service-role only; wired into `S11` payment handler) runs, it locks the booking & vendor row, overwrites existing `'tentative'` or `'blocked'` availability rows across `service_date .. COALESCE(service_end_date, service_date)` (clearing their private notes), and raises `DATE_UNAVAILABLE` atomically if any date is already `'booked'` by another booking.
- **S8 / S11b Lifecycle Transitions & Cancel Scope (`ADR-057`, `ADR-080`):** `start_delivery()` opens when `today_dhaka >= service_date - 1`. `mark_delivered()` stores contact-redacted `bookings.delivery_note` (max 1,000 chars). In `S11b`, S8's standalone `confirm_booking_completed()` and `confirm_event_completed()` RPCs are superseded and revoked from clients: `approve_milestone_release()` (and `process_auto_approvals()`) on a `final` milestone atomically invokes `complete_booking_internal()` / `complete_event_internal()` (rejecting if any Track 2 booking is open or milestone is `disputed`) and increments `completed_bookings_count` / `completed_events_count` once. Also in `S11b`, `'delivered'` Track 2 bookings allow funding remaining unpaid milestones. `cancel_booking()` still supports `pending_advance` only until `S11c` cancellation tiers & refunds ship.

---

### 1.6 Escrow Milestone (`public.milestone_status`) & Payment (`public.payment_status`)

```mermaid
stateDiagram-v2
    [*] --> pending : Generated on Bid Award or Booking Created
    pending --> funded : Gateway IPN/Callback validates payment
    funded --> release_requested : Payee submits delivery/completion request
    funded --> disputed : Payer or Payee opens dispute
    funded --> refunded : Approved cancellation refund
    release_requested --> approved_for_release : Payer approves OR 72h uncontested cron
    release_requested --> disputed : Payer disputes before approval
    approved_for_release --> released : Sandbox settlement / Admin payout logged
    disputed --> released : Admin resolves release_payee or split
    disputed --> refunded : Admin resolves refund_payer or split
    released --> [*]
    refunded --> [*]
```

**Payment Transaction State (`public.payment_status`):**
`initiated` → `processing` → `succeeded` (terminal) | `failed` (terminal) | `cancelled` (terminal); `succeeded` → `refunded` (on refund settlement).

---

### 1.7 Subscription Lifecycle (`public.subscription_status`)

```mermaid
stateDiagram-v2
    [*] --> active : Free plan at signup OR Paid plan checkout succeeded
    [*] --> trialing : Optional promo trial (if granted by Admin)
    trialing --> active : Paid checkout succeeded
    trialing --> past_due : Trial end passed without payment
    active --> past_due : current_period_end passed without renewal
    active --> cancelled : User cancels (remains active until period end)
    past_due --> active : Renewal checkout succeeded within 3d grace
    past_due --> expired : 3-day grace elapsed -> fallback to free plan
    cancelled --> expired : current_period_end reached -> fallback to free plan
    expired --> active : User purchases plan again
```

---

### 1.8 Dispute Lifecycle (`public.dispute_status`)

```mermaid
stateDiagram-v2
    [*] --> open : Party files dispute + freezes milestone
    open --> awaiting_response : System notifies counterparty (48h window)
    open --> closed_cancelled : Raising party withdraws before review
    awaiting_response --> under_review : Counterparty responds OR 48h elapsed
    awaiting_response --> closed_cancelled : Raising party withdraws
    under_review --> resolved_refund_payer : Admin refunds 100% to payer
    under_review --> resolved_release_payee : Admin releases 100% to payee
    under_review --> resolved_split : Admin splits exact BDT amounts
    resolved_refund_payer --> [*]
    resolved_release_payee --> [*]
    resolved_split --> [*]
    closed_cancelled --> [*]
```

---

### 1.9 Provider Verification Lifecycle (`public.verification_status`)

```mermaid
stateDiagram-v2
    [*] --> unsubmitted : Company or Vendor row created at signup
    unsubmitted --> pending : Provider uploads docs & submits for review
    pending --> under_review : Admin opens review case
    pending --> verified : Admin approves directly
    pending --> rejected : Admin rejects with reason
    under_review --> verified : Admin approves
    under_review --> rejected : Admin rejects with reason
    rejected --> pending : Provider uploads corrected docs & resubmits
    verified --> suspended : Admin suspends for policy/fraud violation
    suspended --> verified : Admin reinstates after appeal
```

---

## 2. Core Business Rules

### 2.1 Allowance, Quota & Fair-Use Reset Rules (Updated in S10)
- **Host Lifetime Publishing Allowance (`events.published_at`):** Transitioning a host's event from `draft` → `published` stamps `published_at = now()` inside `publish_event()` (under a `FOR UPDATE` lock on the host's `profiles` row). `host_free` allows **5 total published events over a lifetime** (`SUBSCRIPTION_REQUIRED` on the 6th unless subscribed to `host_monthly`); drafts do not consume this allowance, and cancelling a published event never refunds a published slot.
- **Monthly Fair-Use Counters (`Asia/Dhaka`):** Stored per calendar month (`period_month`) inside `subscription_usage` and reset automatically on the 1st at `00:00:00 Asia/Dhaka`. Unused fair-use slots do not roll over:
  - Published Event Edits (`FR-EVT-006`): While `published`, only `title`, `description`, `venue_name`, `address_line`, and `start_time` may change (and locked on ALL content columns once at least one active `submitted` or `shortlisted` bid exists).
  - Company Bids: Creating a bid (`bids_submitted_count`; requires `company_pro` `can_transact = true`, fair-use cap `100/month`). Editing or withdrawing existing bids always works without extra quota.
  - Company RFQs: Transitioning an RFQ to `sent` (`rfqs_sent_count`; `200/month` fair-use cap for `company_pro` OR lapsed companies operating on already-awarded events).
  - Vendor Quotations: Initial quotation on a sent RFQ (`quotations_submitted_count`; requires `vendor_pro` `can_transact = true`, fair-use cap `200/month`). Revising (`rev 2..5`), withdrawing, or declining does not consume quota and works on `vendor_free`.
  - Vendor Active Services: Hard cap on concurrent `vendor_services` where `is_active = true AND deleted_at IS NULL` (`3` on `vendor_free`, Unlimited on `vendor_pro`).

### 2.2 Visibility & Anti-Circumvention Rules
- **Invite-Only Events:** Visible exclusively to the `host`, `admin`, and companies listed in `event_invitations`.
- **Pre-Contract Contact Masking:**
  - Before `events.status = 'awarded'`, Host email, phone, and exact street address are withheld from Company views (`my_conversations` shows `'Host'` pre-award and host first name only to the awarded company post-award per `S9` D9).
  - Before `bookings` exists, Vendor/Company phone and email are withheld in RFQ views.
  - Bid text fields (`cover_letter`, nested strings inside `package_details` and `proposed_timeline`) and pre-unlock chat messages run through **authoritative database sanitization** (`redact_contact_info(text)` and `redact_jsonb_strings(jsonb)`, mirrored in `src/lib/utils/sanitize.ts`) that normalizes Bengali digits (`০-৯`) and replaces BD mobile regexes (`+88`/`88`, spaces/dashes), email addresses, and `wa.me`/`t.me` links with `[Contact shared automatically after booking/award]`, without redacting BDT prices, dates, or guest counts. In contextual chat (`S9` Decision D4), redaction stays active until advance escrow is funded (`events.status IN ('in_progress', 'completed')` for `host_company`; `bookings.status IN ('confirmed', 'in_delivery', 'delivered', 'completed')` for `company_vendor`).

### 2.3 Two-Track Escrow & Commission Calculation Rules
PlanKori operates **two independent escrow tracks** (`escrow_track`):
1. **Track 1 (`host_to_company`):** Host funds milestones → Company receives net payout after Company's plan commission.
2. **Track 2 (`company_to_vendor`):** Company funds milestones → Vendor receives net payout after Vendor's plan commission.

- **Default 3-Milestone Split & Sequential Funding (`S5`, `S7`, `S11a`):**
  - **Milestone 1 (`advance`):** `30%` of `agreed_amount`, due immediately to activate contract (`events.status = 'in_progress'` on Track 1) / lock vendor date (`bookings.status = 'confirmed'` + `vendor_availability` `'booked'` on Track 2) and unlock chat contacts.
  - **Milestone 2 (`milestone`):** `40%` of `agreed_amount`, due `7 days` before `event_date` / `service_date` (or on `event_date - 1 day` if booked within 7 days); unlocked once Milestone 1 is funded (`sequence_order` `1 -> 2 -> 3`).
  - **Milestone 3 (`final`):** `30%` of `agreed_amount`, due upon event/service delivery completion; unlocked once Milestone 2 is funded.
- **Track 2 Late-Conflict Rule (`S11a`):** If two `pending_advance` bookings share the same vendor and overlapping dates and both attempt payment completion concurrently, `complete_payment()` serializes via `confirm_booking()`. When `confirm_booking()` rejects the second booking with `DATE_UNAVAILABLE`, `complete_payment()` keeps the verified incoming `payments` row `'succeeded'`, auto-cancels that second booking and its pending milestones, inserts a follow-up `payments` row (`purpose = 'refund'`, `status = 'initiated'`, exact amount, no client payout yet), and alerts both payer and admins (`payment_refund_pending`).

**Commission Snapshot & BDT Arithmetic (Updated in S10 — `platform_settings`):**
- At the moment `escrow_milestones` rows are generated (`award_event_to_bid` or `accept_quotation`), `get_commission_rate(p_party)` reads the live rate from `public.platform_settings` (`commission_company_pct` for `'company'`, `commission_vendor_pct` for `'vendor'`; default `3.00%`, admin-configurable in `[3.00%, 5.00%]`) and snapshots it onto each milestone (and `bookings.commission_rate_pct`):
  - **Host pays `0.00%` platform fee on escrow** (commission is deducted from the provider's gross milestone payout).
  - Existing awarded events and bookings always retain their original snapshotted commission rate when platform settings change later.
- Formula (all values rounded to 2 decimal places in `NUMERIC(12,2)`):
  $$\text{commission\_amount} = \text{ROUND}\left(\text{gross\_amount} \times \frac{\text{commission\_rate\_pct}}{100}, 2\right)$$
  $$\text{net\_payout\_amount} = \text{gross\_amount} - \text{commission\_amount}$$

- **Settlement & Payout Recording (`S11b`):** The commission (`commission_amount` and `net_payout_amount`) remains locked at the milestone snapshot created on bid award or quotation acceptance; release settlement only records it. Under `payout_mode = 'sandbox_auto'` (`platform_settings`), `approve_milestone_release()` transitions `release_requested -> approved_for_release -> released` in one transaction and inserts a `payments` row (`purpose = 'payout'`, `payer_id = beneficiary profile`, `payee_id = NULL`, `gateway = 'manual_bank'`, `amount = net_payout_amount`, `metadata.direction = 'out'`, `metadata.mode = 'sandbox_simulated'`). Under `payout_mode = 'admin_manual'`, approval leaves the milestone in `approved_for_release` until an admin logs the BEFTN/bank transfer via `admin_log_payout()`.

**Worked BDT Example (Default `3.00%` Rate):**
- Host awards Company (`3.00%` platform setting) a `৳ 5,00,000` wedding contract:
  - Advance (30%): `gross_amount = ৳ 1,50,000.00`, `commission_amount = ৳ 4,500.00`, `net_payout_amount = ৳ 1,45,500.00`.
  - Pre-Event Milestone (40%): `gross = ৳ 2,00,000.00`, `commission = ৳ 6,000.00`, `net = ৳ 1,94,000.00`.
  - Final Milestone (30%): `gross = ৳ 1,50,000.00`, `commission = ৳ 4,500.00`, `net = ৳ 1,45,500.00`.
- That Company then books a Catering Vendor (e.g., at `3.00%` default or `5.00%` max admin setting) for `৳ 2,00,000`:
  - At `3.00%` Advance (30%): `gross = ৳ 60,000.00`, `commission = ৳ 1,800.00`, `net = ৳ 58,200.00`.
  - At `5.00%` Advance (30%): `gross = ৳ 60,000.00`, `commission = ৳ 3,000.00`, `net = ৳ 57,000.00`.

### 2.4 Cancellation & Refund Policy *(S11c Canonical Rules)*

All date comparisons use `Asia/Dhaka` (`days_before = target_date - today_dhaka`). New payer cancellations and company withdrawals require `days_before >= 1`; on or after the target date the RPC refuses with `INVALID_STATE_TRANSITION` pointing to disputes (`S12`). Any milestone in `release_requested`, `approved_for_release`, or `disputed` blocks cancellation; already-`released` milestones are never clawed back.

**Important:** Payer tiers apply to the **funded advance milestone only**. Any other funded unreleased milestone (`milestone` / `final`) is refunded **100%**. Unfunded `pending` milestones are set to `cancelled`. For every refunded milestone, `refunded_amount = ROUND(gross_amount * refund_pct / 100, 2)`, `retained_amount = gross_amount - refunded_amount`, `retained_commission_amount = ROUND(retained_amount * commission_rate_pct / 100, 2)` (using the snapshotted rate on the milestone), and `retained_net_payout_amount = retained_amount - retained_commission_amount`.

| Scenario | Timing Before `event_date` / `service_date` | Refund to Payer (on Funded Milestones) | Retention / Fee to Payee | Side Effects |
| :--- | :--- | :---: | :---: | :--- |
| **Payer Cancels** (Host cancels `awarded`/`in_progress` event OR Company cancels `confirmed` booking) | **≥ 31 days** (`> 30d`) | **90%** of funded Advance (100% of mid/final) | **10%** of funded Advance (minus commission) | Availability unlocked; live sessions closed; chat locked |
| | **15 – 30 days** before date | **50%** of funded Advance (100% of mid/final) | **50%** of funded Advance (minus commission) | Availability unlocked |
| | **7 – 14 days** before date | **25%** of funded Advance (100% of mid/final) | **75%** of funded Advance (minus commission) | Availability unlocked |
| | **1 – 6 days** before date *(0d refused → S12)* | **0%** of funded Advance (100% of mid/final) | **100%** of funded Advance (minus commission) | No refund row created when `refunded_amount = 0` |
| **Payee Cancels** (Company withdraws from `awarded`/`in_progress` event `days_before >= 1`, OR Vendor cancels `confirmed`/`in_delivery` booking any time) | Any allowed time | **100%** of all funded unreleased milestones refunded to Payer | **0%** | 1 strike in `provider_strikes` (not for vendor `pending_advance`); 3 strikes in 90d notifies admins (`strike_threshold`, no email, no auto-suspend); accepted bid marked `withdrawn` on company withdrawal; backup-provider invite is future work (host posts a new event) |
| **Event Cancellation Cascade** | Triggered atomically on Host cancel or Company withdrawal | Company-as-payer tier per booking's `service_date` | Same payer retention per booking | Cancels `pending_advance`/`confirmed`/`in_delivery` bookings (0 strikes), releases vendor dates, cancels open RFQs (`sent`/`quoted`/`negotiating`), locks conversations after system message; `delivered`/`completed` bookings left untouched |
| **Refund Settlement Modes** (`platform_settings.refund_mode`) | Immediate (`sandbox_auto`) or manual (`admin_manual`) | `purpose = 'refund'`, `payer_id = recipient`, `metadata.direction = 'out'` | Retention payout `purpose = 'payout'`, `metadata.kind = 'cancellation_fee'` | Partial refund keeps original inbound payment `'succeeded'` (ledger exposes `refunded_total`); becomes `'refunded'` only when settled refunds equal original amount. `settle_pending_refunds(p_limit)` (`service_role` only, unscheduled until `S14`) also settles `S11a` late-conflict obligations |
| **Mutual Cancellation / Force Majeure** *(S12/S13)* | Any time | Per mutually agreed split or Admin resolution | Per mutually agreed split | Deferred to `S12` and `S13` |

### 2.5 Expiry & Auto-Approval Windows
- **Bid Default Validity:** `14 days` from submission or `bidding_deadline + 7 days`, whichever is later (editable by Company on submission).
- **Event Award Window:** `7 days` after `bidding_deadline`; if Host takes no action, daily cron sets `events.status = 'expired'` and expires remaining bids.
- **RFQ Default Response Deadline:** `72 hours` from dispatch (Company may set 24h–14 days).
- **Quotation Default Validity:** `7 days` from latest revision.
- **Dispute Counterparty Rebuttal Window:** `48 hours` after dispute opened (`awaiting_response` → `under_review`).
- **Uncontested Milestone Release Auto-Approval (`S11b` D3/D4):** `72 hours` after payee marks `release_requested`, **`auto_approve_after = release_requested_at + 72 hours` is recorded ONLY if the request is submitted on or after `service_date` (Track 2) or `event_date` (Track 1) in `Asia/Dhaka`**; otherwise `auto_approve_after` remains `NULL` and manual payer approval is required. `process_auto_approvals()` (`service_role` only, idempotent) is built in `S11b` but intentionally **NOT scheduled yet** because payers cannot open disputes until `S12`; `S14` cron schedules it after `S12` disputes launch (`ADR-079`).

---

## 3. Assumptions

1. **Fixed 30/40/30 Milestone Split for MVP:** Custom milestone percentage builders add edge-case complexity; MVP standardizes `30% Advance / 40% Mid-Milestone / 30% Final` across all contracts (with Admin split-override during disputes).
2. **Last-Minute Bookings (< 7 Days Out):** If a booking is created within 7 days of `service_date`, Milestone 1 (`30%`) and Milestone 2 (`40%`) share `due_date = service_date - 1 day` so funds are secured before execution begins.
3. **Gateway Transaction Fees:** Payment gateway MDR fees are absorbed from PlanKori's platform commission or passed transparently at checkout in Phase 2; in Sandbox MVP, `payments.amount` equals exact `escrow_milestones.gross_amount`.
