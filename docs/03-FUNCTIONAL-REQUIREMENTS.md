# 03 — Functional Requirements

> **Document Status:** Canonical Functional Specification  
> **Format:** `FR-<MODULE>-<NNN>` | **Priority Scale (MoSCoW):** `Must` (MVP Critical), `Should` (MVP Target), `Could` (Nice-to-Have / Post-MVP if time/cost constrained).

---

## 1. Authentication & Locale (`AUTH`)

| ID | Title | Actor(s) | Requirement Specification | Priority |
| :--- | :--- | :--- | :--- | :---: |
| `FR-AUTH-001` | Email/Password Registration with Role Selection | Visitor | Users must register using a valid email, password (min 8 chars, mixed case + digit), full name, and explicit single role choice (`host`, `company`, or `vendor`). Self-registration as `admin` must be rejected server-side. | **Must** |
| `FR-AUTH-002` | Email Verification & Dual-Mode Dev Support | Visitor, System | When Supabase "Confirm email" is `ON`, registration sends a confirmation email and unconfirmed accounts cannot log into protected dashboards (showing a verify-your-email notice with Resend option). When `OFF` in development, registration completes immediately and prompts the user to log in. | **Must** |
| `FR-AUTH-003` | Login, Logout & Session Refresh | Host, Company, Vendor, Admin | Users log in with email/password using HTTP-only cookie sessions (`@supabase/ssr`), automatically refreshed in `src/proxy.ts` (Next.js 16 replacement for `middleware.ts`). Logout clears session cookies and redirects to `/login`. | **Must** |
| `FR-AUTH-004` | Password Reset Flow | Visitor | Users can request a password reset link by email and set a new password via `/api/auth/callback` PKCE exchange. | **Must** |
| `FR-AUTH-005` | Role-Based Route Guards | System | Authenticated users accessing a workspace belonging to another role (e.g., `vendor` visiting `/host/...`) are redirected to their own role dashboard. | **Must** |
| `FR-AUTH-006` | Account Deactivation (Soft Delete) | Host, Company, Vendor | Users with no active/funded escrow milestones or open disputes can soft-delete (`deleted_at`) their account and disable login. | **Should** |
| `FR-AUTH-007` | Bilingual Language Switcher (`en` / `bn`) | All Users | Users can toggle UI language between English and Bangla from header/settings; preference persists in `profiles.preferred_locale` and cookie. | **Should** |
| `FR-AUTH-008` | Bangladesh Phone Number OTP Login | Visitor | Optional SMS OTP login/verification for `+880 1[3-9]XXXXXXXX` numbers. **Deferred from MVP** to keep infrastructure cost at \$0/month (requires paid BD SMS gateway). | **Could** |

---

## 2. Profiles & Verification (`PROF`)

| ID | Title | Actor(s) | Requirement Specification | Priority |
| :--- | :--- | :--- | :--- | :---: |
| `FR-PROF-001` | Host Profile Management | Host | Host can edit `full_name`, `phone` (BD format `01[3-9]\d{8}`), `division`, `district`, and avatar image (WebP ≤ 1 MB). | **Must** |
| `FR-PROF-002` | Company Profile & Portfolio Setup | Company | Company edits `company_name`, URL `slug`, `tagline`, `description`, `established_year`, `team_size`, `division`, `district`, `service_areas[]`, `trade_license_no`, `tin_no`, logo, and cover image. | **Must** |
| `FR-PROF-003` | Vendor Profile Setup | Vendor | Vendor edits `business_name`, URL `slug`, `primary_category_id`, `tagline`, `description`, `division`, `district`, `service_areas[]`, `nid_or_trade_license_no`, logo, and cover image. | **Must** |
| `FR-PROF-004` | Verification Document Upload | Company, Vendor | Providers upload `nid_front`, `nid_back`, `trade_license`, `tin_certificate`, or `portfolio_proof` (PDF/JPEG/PNG/WebP ≤ 5 MB) to private `verification-docs` bucket and submit for review (`verification_status = 'pending'`). | **Must** |
| `FR-PROF-005` | Verification Status Banner & Re-submission | Company, Vendor | Unverified, pending, or rejected providers see a persistent dashboard banner showing current status, admin `rejection_reason` (if rejected), and a button to upload corrected documents. | **Must** |
| `FR-PROF-006` | Public Company & Vendor Profile Pages | Visitor, Host, Company | Verified companies (`/companies/[slug]`) and verified vendors (`/vendors/[slug]`) have SEO-friendly public profile pages displaying verified badge, ratings, completed count, service areas, and portfolio. | **Must** |
| `FR-PROF-007` | Provider Portfolio Gallery Cap | Company, Vendor | Portfolio media uploads enforce the provider's active subscription `max_portfolio_images` limit server-side. | **Should** |

---

## 3. Event Posting & Invitations (`EVT`)

| ID | Title | Actor(s) | Requirement Specification | Priority |
| :--- | :--- | :--- | :--- | :---: |
| `FR-EVT-001` | Create & Save Event Draft | Host | Host creates an event selecting `category_id` (Biye, Gaye Holud, Corporate, Birthday, Concert, etc.), `title`, `description`, `event_date`, `event_end_date`, `division`, `district`, `venue_name`, `guest_count`, `budget_min`, `budget_max`, and `bidding_deadline`, saving as `draft`. | **Must** |
| `FR-EVT-002` | Event Inspiration Attachments | Host | Host uploads up to 5 reference files (moodboards, venue floorplans; images/PDF ≤ 5 MB each) to private `event-attachments` bucket. | **Must** |
| `FR-EVT-003` | Publish Event with Allowance Check | Host | *(Updated in S10)* Publishing (`draft` → `published`) validates required fields, ensures `event_date > today` and `bidding_deadline < event_date`, sets `events.published_at`, and checks Host's 5-event lifetime free allowance (`SUBSCRIPTION_REQUIRED` past 5 unless subscribed to `host_monthly`). | **Must** |
| `FR-EVT-004` | Invite-Only Private Event Mode | Host | *(Updated in S10)* All Hosts (including `host_free`) can flag `is_invite_only = true` so only explicitly invited verified companies can view and bid on the event. | **Should** |
| `FR-EVT-005` | Direct Company Invitations | Host | *(Updated in S10)* Host can browse verified companies and send direct invitations (`event_invitations`) up to `10` invites per event across all host plans. Invited companies receive an in-app + email notification. | **Must** |
| `FR-EVT-006` | Edit Published Event Before Bids | Host | Host can edit non-financial details of a `published` event if 0 bids have been submitted; once ≥ 1 bid exists, structural changes require posting an addendum or cancelling. | **Should** |
| `FR-EVT-007` | Close Bidding Manually | Host | Host can transition an open event from `published` → `bidding_closed` early without waiting for `bidding_deadline` to finalize review of existing bids. | **Should** |
| `FR-EVT-008` | Cancel Event with Policy Enforcement | Host | *(S3 pre-award, S11c post-award)* Host can cancel `draft`, `published`, `bidding_closed`, `awarded`, or `in_progress` events (`awarded`/`in_progress` require `days_before >= 1` in `Asia/Dhaka`, mandatory reason `10..500`, `preview_hash`). Post-award cancellation applies advance-only payer tiers (`05-BUSINESS-RULES`), cascades to `pending_advance`/`confirmed`/`in_delivery` vendor bookings & open RFQs, releases vendor dates, closes live sessions, and locks conversations. | **Must** |
| `FR-EVT-009` | Host Dashboard Overview | Host | Host dashboard displays active events count, bids awaiting review, upcoming event countdown, funded escrow summary, and direct CTAs. | **Must** |

---

## 4. Bidding & Company Selection (`BID`)

| ID | Title | Actor(s) | Requirement Specification | Priority |
| :--- | :--- | :--- | :--- | :---: |
| `FR-BID-001` | Eligible Company Job Board | Company | Verified companies browse `published` public events (plus their own `event_invitations`) filtered by division, event category, budget range, event date, and guest count. | **Must** |
| `FR-BID-002` | Submit Structured Bid | Company | Verified companies submit 1 bid per event containing `proposed_amount` (BDT), `cover_letter`, itemized `package_details` JSON array, `proposed_timeline`, and `valid_until`. Enforces monthly `max_bids_per_month` server-side. | **Must** |
| `FR-BID-003` | Edit or Withdraw Bid | Company | Company can update a `submitted` bid (while not shortlisted and before `bidding_deadline`) or withdraw (`withdrawn`) at any time before acceptance. Withdrawing does **not** refund the monthly bid quota slot. | **Must** |
| `FR-BID-004` | Decline Direct Invitation | Company | An invited company can explicitly mark an `event_invitations` row as `declined` with an optional short reason. | **Should** |
| `FR-BID-005` | Side-by-Side Bid Comparison Matrix | Host | Host views all active bids on their event in a structured comparison table/drawer (Price in BDT, Company rating, Completed events, Verified badge, Package line items, Proposed timeline) and saves private `host_notes`. | **Must** |
| `FR-BID-006` | Shortlist or Reject Bids | Host | Host can mark promising bids as `shortlisted` (notifying company and unlocking Q&A chat) or `rejected`. | **Must** |
| `FR-BID-007` | Award Event to Winning Bid | Host | Host selects one winning bid (`accepted`), atomically: transitioning event to `awarded`, setting `winning_bid_id` and `awarded_company_id`, marking remaining open bids `rejected`, generating `host_to_company` escrow milestones, and opening a `host_company` chat thread. | **Must** |
| `FR-BID-008` | Bid Validity Expiry | System | Daily cron transitions bids past `valid_until` (or whose parent event closed/expired without award) to `expired`. | **Should** |

---

## 5. Vendor Directory & Services (`VND`)

| ID | Title | Actor(s) | Requirement Specification | Priority |
| :--- | :--- | :--- | :--- | :---: |
| `FR-VND-001` | Manage Vendor Service Listings | Vendor | Verified (or onboarding) vendors create/edit/deactivate `vendor_services` with `category_id`, `title`, `description`, `pricing_unit` (`per_event`, `per_day`, `per_plate`, `per_hour`, `custom`), `base_price` (BDT), `min_order_qty`, `max_capacity`, `inclusions[]`, and `portfolio_images[]`. | **Must** |
| `FR-VND-002` | Active Service Plan Cap | Vendor | Activating a service checks the vendor's active subscription `max_active_services` (`2` Free / `10` Basic / Unlimited Premium). | **Must** |
| `FR-VND-003` | Vendor Availability Calendar | Vendor | Vendor marks specific dates as `available`, `tentative`, or `blocked` with optional internal notes; `booked` dates cannot be manually freed while linked to an active booking. | **Must** |
| `FR-VND-004` | Public Vendor Directory Search | Visitor, Host, Company | Users browse verified vendors by `vendor_categories`, `division`/`district`, available `date`, `price` range, `min_rating`, and keyword (`pg_trgm`). Featured/Premium providers appear above standard listings with clear `"Featured"` labels. | **Must** |
| `FR-VND-005` | Vendor Service Detail & Instant Availability Check | Company, Host | Viewing a vendor profile shows all active packages and a read-only calendar preview of `available` vs `booked`/`blocked` dates for the next 90 days. | **Must** |
| `FR-VND-006` | Vendor Dashboard Overview | Vendor | Vendor dashboard displays open RFQs awaiting quotation, active bookings for next 30 days, pending milestone releases, monthly quotation quota usage, and average rating. | **Must** |
| `FR-VND-007` | Save Favorite Vendors (Shortlist) | Company | Companies can bookmark preferred vendors for faster repeat RFQ sending during event planning. | **Could** |

---

## 6. RFQ, Quotation & Negotiation (`RFQ`)

| ID | Title | Actor(s) | Requirement Specification | Priority |
| :--- | :--- | :--- | :--- | :---: |
| `FR-RFQ-001` | Send Structured RFQ to Vendor | Company | A verified company working on an awarded/in-progress event sends an RFQ (`rfqs`) referencing `event_id`, `vendor_id`, optional `vendor_service_id`, `service_date`, `guest_or_unit_count`, `target_budget`, `delivery_location`, and `response_deadline`. Enforces `max_rfqs_per_month` server-side. | **Must** |
| `FR-RFQ-002` | Multi-Vendor RFQ Broadcast Helper | Company | From a vendor search view, Company can send a similar RFQ template to up to 5 selected vendors in one form submission (consuming 1 RFQ quota unit per vendor sent). | **Should** |
| `FR-RFQ-003` | Vendor Submit Itemized Quotation | Vendor | Verified vendor responds to a `sent` RFQ by submitting a `quotations` record with `quoted_amount`, `line_items[]`, `inclusions`, `exclusions`, `terms_and_conditions`, and `valid_until`. Enforces `max_quotations_per_month` server-side and updates `rfqs.status = 'quoted'`. | **Must** |
| `FR-RFQ-004` | Vendor Decline RFQ | Vendor | Vendor can decline an RFQ (`rfqs.status = 'declined'`) if date/capacity doesn't fit, notifying the company immediately. | **Must** |
| `FR-RFQ-005` | Counter-Offer & Revision Negotiation | Company, Vendor | Company can propose a counter-offer (`quotation.status = 'countered_by_company'`, `rfq.status = 'negotiating'`) with a target price & note; Vendor can respond with a revised quote (`revised_by_vendor`, incrementing `revision_number` and appending to `negotiation_history` JSONB). Maximum 5 negotiation rounds per RFQ. | **Must** |
| `FR-RFQ-006` | Accept Quotation & Create Booking | Company | Company accepts a quotation (`submitted` or `revised_by_vendor`), atomically updating `quotation.status = 'accepted'`, `rfq.status = 'accepted'`, creating a `bookings` row (`pending_advance`), generating `company_to_vendor` escrow milestones, and creating a `company_vendor` conversation. | **Must** |
| `FR-RFQ-007` | Reject Quotation / Cancel RFQ | Company | Company can reject a quotation or cancel an open RFQ before acceptance. | **Must** |
| `FR-RFQ-008` | RFQ Comparison View per Event | Company | Inside an awarded event's workspace, Company sees all sent RFQs and received quotations grouped by vendor category (e.g., Catering, Decor, Sound) to track total vendor cost vs Host award budget. | **Should** |

---

## 7. Bookings & Event Execution Checklist (`BKG`)

| ID | Title | Actor(s) | Requirement Specification | Priority |
| :--- | :--- | :--- | :--- | :---: |
| `FR-BKG-001` | Vendor Availability Auto-Lock on Booking Confirmation | System | When a booking transitions from `pending_advance` to `confirmed` (upon advance milestone funding), `vendor_availability` for `service_date`..`service_end_date` is atomically set to `booked` with `booking_id`. Prevents double-booking the same vendor on that date. | **Must** |
| `FR-BKG-002` | Booking Lifecycle Status Progression | Vendor, Company | Vendor marks booking `in_delivery` (on event/setup day) and `delivered` (with optional setup completion note); Company approves the final Track 2 milestone release (`approve_milestone_release`), which atomically transitions `delivered` -> `completed` (`S11b` D5). | **Must** |
| `FR-BKG-003` | Booking Cancellation & Date Release | Company, Vendor | *(S8 pending_advance, S11c funded)* Company may cancel `pending_advance` always or `confirmed` (`days_before >= 1` in `Asia/Dhaka`, payer advance-only tiers, no strike); refuses `in_delivery`/`delivered`/`completed`. Vendor may cancel `pending_advance` (no strike) or `confirmed`/`in_delivery` any date (100% refund to company, 0 retention, 1 strike); refuses `delivered`/`completed`. Releases `vendor_availability` back to available and locks conversation. | **Must** |
| `FR-BKG-004` | Event Execution Checklist (`event_tasks`) | Company | Awarded company creates, orders, assigns, and updates execution checklist tasks for the event, optionally linking tasks to a specific `booking_id` and toggling `is_visible_to_host`. | **Must** |
| `FR-BKG-005` | Host Read-Only Execution Tracker | Host | Host sees a real-time progress bar and milestone/task timeline for all tasks where `is_visible_to_host = true`, plus high-level booking status badges per vendor category (without seeing private company-vendor margins). | **Must** |
| `FR-BKG-006` | Event Completion Sign-Off | Company, Host | Once `event_date` has passed and all active bookings are `completed` or `cancelled`, Company marks event ready (`mark_event_ready`) and requests final Track 1 milestone release; Host approves final milestone release (`approve_milestone_release`), atomically completing the event (`events.status = 'completed'`, `S11b` D5). | **Must** |
| `FR-BKG-007` | Vendor Assigned Task Updates | Vendor | Vendors can mark tasks directly linked to their `booking_id` as `in_progress` or `done`. | **Should** |
| `FR-BKG-008` | Booking Reference Printable Summary | Company, Vendor | Generate a clean print-friendly HTML summary view of booking terms, line items, delivery address, and milestone schedule (`window.print()`). | **Could** |

---

## 8. Contextual Chat (`CHAT`)

| ID | Title | Actor(s) | Requirement Specification | Priority |
| :--- | :--- | :--- | :--- | :---: |
| `FR-CHAT-001` | Scoped Conversation Creation | System | Conversations are created automatically by DB triggers: Host shortlists/awards a bid (`host_company`), Company sends an RFQ (`company_vendor`, attaching `booking_id` on accept), or a Dispute opens (`dispute_mediation` in `S12`). Users cannot arbitrarily DM uninvolved users. | **Must** |
| `FR-CHAT-002` | Real-Time Messaging via Supabase Realtime | Host, Company, Vendor, Admin | Active chat thread (`/messages/[conversationId]`) subscribes to `postgres_changes` (`INSERT` on `messages` filtered by `conversation_id`), delivering messages immediately and unsubscribing on route unmount (`S9` D8). | **Must** |
| `FR-CHAT-003` | Chat File & Image Attachments | Participants | Participants can attach WebP/JPEG/PNG images (client-compressed to WebP) or PDFs (<= 3 MB) uploaded to private `chat-attachments` bucket and rendered via 300s user-scoped signed URLs. | **Should** |
| `FR-CHAT-004` | Pre-Contract Contact Redaction | System | Following the stricter `docs/05` escrow-unlock rule (`S9` Decision D4), before `events.status IN ('in_progress', 'completed')` (for `host_company`) or before `bookings.status IN ('confirmed', 'in_delivery', 'delivered', 'completed')` (for `company_vendor`), `send_chat_message()` runs DB contact redaction on `body` and `attachment_name` (`is_redacted = true`) with a pre-unlock banner. | **Must** |
| `FR-CHAT-005` | Unread Counts & Read Receipts | Participants | `mark_conversation_read()` updates `conversation_participants.last_read_at` and clears unread `chat_message` notifications for that conversation, driving unread badge counters via `my_conversations`. | **Must** |
| `FR-CHAT-006` | System Event Log Messages | System | Key workflow triggers (e.g., bid shortlisted/accepted/rejected, RFQ created, quotation submitted/countered/revised/accepted, booking delivered/completed/cancelled) append an immutable `is_system_message = true` bubble (`system_key`, `system_params`) into the thread. | **Should** |

---

## 9. Notifications (`NOTIF`)

| ID | Title | Actor(s) | Requirement Specification | Priority |
| :--- | :--- | :--- | :--- | :---: |
| `FR-NOTIF-001` | In-App Notification Center | All Authenticated | Bell icon shows unread count; dropdown/page lists chronological notifications (`notifications` table) with clickable `action_url` deep-links. | **Must** |
| `FR-NOTIF-002` | Mark Read / Mark All Read | All Authenticated | Users can mark individual notifications or all notifications as read (`is_read = true`, `read_at = now()`). | **Must** |
| `FR-NOTIF-003` | Critical Transactional Emails via Resend | System | High-priority events (Direct Event Invitation, Bid Accepted, Booking Confirmed, Escrow Funded/Released, Dispute Opened/Resolved, Subscription Expiring) send clean HTML emails via Resend within the 100/day free limit. | **Must** |
| `FR-NOTIF-004` | Daily Email Digest Conservation Mode | System | Non-critical notifications (new chat message while offline, new public bid when >3 already received) are stored in-app immediately and batched or skipped for email when daily Resend quota > 80%. | **Should** |
| `FR-NOTIF-005` | Notification Preferences Toggle | All Authenticated | Users can opt out of non-mandatory email alerts (keeping security & dispute emails mandatory). | **Could** |

---

## 10. Subscriptions & Feature Gating (`SUB`)

| ID | Title | Actor(s) | Requirement Specification | Priority |
| :--- | :--- | :--- | :--- | :---: |
| `FR-SUB-001` | Automatic Free Plan Assignment | System | Every new user automatically receives the `free` plan matching their role (`host_free`, `company_free`, `vendor_free`) at signup. | **Must** |
| `FR-SUB-002` | Public Pricing & Plan Comparison Page | All Users | *(Updated in S10 — 3-tier model SUPERSEDED)* `/pricing` displays transparent BDT Monthly (`100`/`3,000`/`2,500`) and Annual (`10×`, 2 months free) plans plus live `platform_settings` commission (`3.00%–5.00%`). | **Must** |
| `FR-SUB-003` | Subscription Checkout & Admin Grant | Host, Company, Vendor, Admin | *(Updated in S10/S11a — Basic/Premium/Pro-rata SUPERSEDED)* One paid plan per role (`host_monthly`, `company_pro`, `vendor_pro`). Online SSLCommerz/bKash checkout (`Monthly` / `Annual` 10×) launches in S11a; Admins can grant/revoke plans via `/admin/subscriptions` and service-role calls `activate_subscription()`. | **Must** |
| `FR-SUB-004` | Scheduled Cancellation & Resume | Host, Company, Vendor | *(Updated in S10)* Paid users can schedule cancellation (`cancel_at_period_end = true`) and resume before period end; existing work continues unaffected. | **Must** |
| `FR-SUB-005` | Usage Meters & Server Gating | Host, Company, Vendor | *(Updated in S10)* `effective_plan()` enforces lifetime host publish cap (`5` on `host_free`), `can_transact` gating (`SUBSCRIPTION_REQUIRED` / `VENDOR_NOT_ACCEPTING_RFQS`), `3` active service cap on `vendor_free`, and monthly fair-use caps (`100` bids, `200` RFQs, `200` quotations -> `QUOTA_EXCEEDED`). | **Must** |
| `FR-SUB-006` | Cron-Independent Effective Plan, Grace & Fallback | System | *(Updated in S10)* `effective_plan()` evaluates live timestamps (`+3d` grace) independent of daily cron; `process_subscription_expiries()` updates labels, pauses excess vendor services keeping oldest `3`, and sends deduplicated `7d`/`1d`/`grace_start` reminders. | **Must** |
| `FR-SUB-007` | Featured Listing & Priority Badge | Company, Vendor | *(CANCELLED / SUPERSEDED in S10)* Tiered featured-placement boost and analytics paywalls removed (`is_featured_eligible = false`, `has_priority_badge = false`). | **Cancelled** |

---

## 11. Payments & Two-Track Escrow (`PAY`)

| ID | Title | Actor(s) | Requirement Specification | Priority |
| :--- | :--- | :--- | :--- | :---: |
| `FR-PAY-001` | Default Milestone Schedule Generation | System | Awarding a bid (`host_to_company`) or accepting a quotation (`company_to_vendor`) generates 3 default `escrow_milestones`: **Advance (30%)**, **Pre-Event / Mid Milestone (40%)**, and **Final Completion (30%)**, with `commission_rate_pct` snapshotted from the S10 admin `platform_settings` (`3.00%–5.00%`, default `3.00%`). Milestones must be funded sequentially (`1 -> 2 -> 3`). | **Must** |
| `FR-PAY-002` | Initiate SSLCommerz Sandbox Checkout | Host, Company | *(S11a)* Payer clicks "Pay Milestone" (or "Pay Subscription") → server creates `payments` (`initiated`, `PKP-YYYYMMDD-XXXXXXXX`), calls SSLCommerz Session API, stores `gateway_session_key`, and redirects user to hosted sandbox checkout. | **Must** |
| `FR-PAY-003` | Initiate bKash Tokenized Checkout Sandbox | Host, Company | *(S11a)* Payer selects bKash → server obtains grant token, calls Create Payment API (`mode: "0011"`), stores `paymentID`, and redirects to bKash sandbox URL. | **Must** |
| `FR-PAY-004` | Idempotent Server-to-Server Payment Verification | System | *(S11a)* Cookie-independent IPN/callback route handlers + `/api/payments/reconcile` validate transaction directly with SSLCommerz `validationserverAPI.php` / `merchantTransIDvalidationAPI.php` or bKash `execute` / `payment/status`, verify exact `amount` and `BDT` currency, enforce `gateway_trx_id` uniqueness, store a safe whitelisted payload, mark `payments.status = 'succeeded'`, and transition milestone to `funded` (with Track 2 late-conflict auto-cancel + refund recording) or activate subscription. | **Must** |
| `FR-PAY-005` | Request Milestone Release | Company, Vendor | *(S11b)* Payee submits a release request (`funded` → `release_requested`) with an optional delivery proof note (`release_note <= 500`, contact-redacted). Final milestones require `bookings.status = 'delivered'` (Track 2) or `events.ready_for_completion_at IS NOT NULL` (Track 1). | **Must** |
| `FR-PAY-006` | Approve Milestone Release & Calculate Net Payout | Host, Company | *(S11b)* Payer approves release (`release_requested` → `approved_for_release` → `released` in `sandbox_auto` or queued for `admin_log_payout` in `admin_manual`), recording snapshotted `commission_amount` and `net_payout_amount` (`payout` payment row). Approving a final milestone atomically completes its booking/event. | **Must** |
| `FR-PAY-007` | 72-Hour Uncontested Release Auto-Approval | System | *(S11b function / S14 cron)* If a payee requests release (`release_requested`) on or after `event_date`/`service_date` in `Asia/Dhaka`, `auto_approve_after = +72h` is set (else `NULL`). `process_auto_approvals()` (`service_role` only, unscheduled in S11b until S12 disputes exist) transitions due milestones identically to manual approval (`auto_approved = true`). | **Should** |
| `FR-PAY-008` | Payment History, Ledgers & Printable Receipts UI | Host, Company, Vendor | *(S11b, S11c)* Users view chronological `my_payment_ledger` & `my_escrow_milestones_ledger` ledgers (`/host/payments`, `/company/payments`, `/vendor/payments`) including Refunds sections, cancellation retention payouts, `RefundStatusBadge`, sandbox payout/refund banners, real dashboard KPIs, and safe printable HTML receipts (`/payments/receipt/[paymentId]`, incl. `"Refund Advice"` & `"Cancellation Retention Payout Advice"`). | **Must** |
| `FR-PAY-009` | Offline Manual Bank Deposit Request | Host, Company | Optional post-MVP fallback (`S11b`+) for large BDT contracts (`> ৳ 2,00,000`) where payer uploads bank transfer reference for Admin verification (`gateway = 'manual_bank'`). | **Could** |

---

## 12. Reviews & Ratings (`REV`)

| ID | Title | Actor(s) | Requirement Specification | Priority |
| :--- | :--- | :--- | :--- | :---: |
| `FR-REV-001` | Two-Way Post-Completion Reviews | Host, Company, Vendor | After `events.status = 'completed'`, Host reviews Company and Company reviews Host. After `bookings.status = 'completed'`, Company reviews Vendor and Vendor reviews Company. One review per direction per transaction. | **Must** |
| `FR-REV-002` | Multi-Criteria Star Ratings | Host, Company, Vendor | Review includes overall `rating` (1–5), sub-ratings (`communication_rating`, `quality_rating`, `value_rating`), and written `comment`. | **Must** |
| `FR-REV-003` | Automatic Rating Aggregation | System | PostgreSQL trigger `refresh_entity_ratings()` recalculates `avg_rating` and `review_count` on `companies` and `vendors` whenever public reviews change. | **Must** |
| `FR-REV-004` | Public Review Display & Filtering | Visitor, Host, Company | Company and Vendor public profiles show verified review cards linked to event category and date, sortable by newest or rating. | **Must** |
| `FR-REV-005` | Flag Inappropriate Review | Company, Vendor, Host | Reviewee can flag an abusive/defamatory review (`flagged_for_moderation = true`) for Admin inspection. | **Should** |

---

## 13. Disputes & Mediation (`DISP`)

| ID | Title | Actor(s) | Requirement Specification | Priority |
| :--- | :--- | :--- | :--- | :---: |
| `FR-DISP-001` | File Formal Dispute & Freeze Escrow | Host, Company, Vendor | Either party on an awarded event or confirmed booking can open a dispute (`disputes`), selecting `reason_category`, `description`, `milestone_id`, and uploading evidence files (`dispute-evidence` bucket). Automatically sets targeted milestone to `disputed`, pausing any release. | **Must** |
| `FR-DISP-002` | Counterparty Rebuttal & Evidence | Host, Company, Vendor | Counterparty receives notification and has 48 hours (`awaiting_response`) to submit `counterparty_response` and counter-evidence files. | **Must** |
| `FR-DISP-003` | Dispute Mediation Chat Room | Participants, Admin | Opening a dispute creates a `dispute_mediation` conversation joining both parties and the assigned `admin`. | **Must** |
| `FR-DISP-004` | Admin Dispute Resolution Actions | Admin | Admin reviews evidence + chat history and resolves dispute as `resolved_refund_payer`, `resolved_release_payee`, or `resolved_split` (specifying exact `payer_refund_amount` + `payee_release_amount` summing to milestone amount), writing immutable `audit_logs`. | **Must** |
| `FR-DISP-005` | Mutual Dispute Withdrawal | Raising Party | The party who opened the dispute can close it (`closed_cancelled`) before Admin resolution, restoring the milestone back to `funded`. | **Should** |
| `FR-DISP-006` | Dispute Resolution SLA Indicator | Participants, Admin | Disputes display age since filing and target Admin review SLA (48h for Basic/Premium Hosts, 72h standard). | **Could** |

---

## 14. Admin Operations (`ADM`)

| ID | Title | Actor(s) | Requirement Specification | Priority |
| :--- | :--- | :--- | :--- | :---: |
| `FR-ADM-001` | Verification Queue & KYC Review | Admin | Admin views all `pending` / `under_review` companies and vendors, inspects signed URLs of uploaded NID/Trade License/TIN documents, and clicks **Approve** (`verified`) or **Reject** (mandatory `rejection_reason`). | **Must** |
| `FR-ADM-002` | Provider Suspension & Reinstatement | Admin | Admin can suspend a fraudulent or policy-violating company/vendor (`verification_status = 'suspended'`), hiding them from search and blocking new bids/quotations. | **Must** |
| `FR-ADM-003` | Admin Dispute Desk | Admin | Admin lists open/under-review disputes, assigns self (`assigned_admin_id`), inspects milestone ledger + chat logs + evidence, and executes resolution. | **Must** |
| `FR-ADM-004` | Subscription & Commission Management | Admin | *(Updated in S10)* Admin searches subscriber accounts, grants/revokes paid plans with mandatory audit reasons, and sets platform commission rates (`3.00%–5.00%`) via `/admin/subscriptions` (`audit_logs` recorded). | **Must** |
| `FR-ADM-005` | Event & Review Moderation | Admin | Admin inspects flagged events or reviews, hides abusive reviews (`is_public = false`), or cancels policy-violating events. | **Should** |
| `FR-ADM-006` | Platform Analytics Overview | Admin | Admin dashboard displays total users by role, pending KYC count, open disputes count, monthly GMV (escrow funded vs released), subscription MRR, and commission revenue in BDT. | **Must** |
| `FR-ADM-007` | Immutable Audit Log Viewer | Admin | Admin searches `audit_logs` by actor, action, entity type, or date range to trace every verification decision, dispute resolution, and manual override. | **Must** |
| `FR-ADM-008` | Category Catalog Management | Admin | Admin adds or disables `event_categories` and `vendor_categories` (EN + BN labels). | **Should** |

---

## 15. Search & Filtering (`SRCH`)

| ID | Title | Actor(s) | Requirement Specification | Priority |
| :--- | :--- | :--- | :--- | :---: |
| `FR-SRCH-001` | Bangladesh Geographic Filter | All Users | All event, company, and vendor searches support cascading `Division` (Dhaka, Chattogram, Sylhet, Rajshahi, Khulna, Barishal, Rangpur, Mymensingh) and `District` filters. | **Must** |
| `FR-SRCH-002` | Company Directory Search | Visitor, Host | Filter verified companies by service area, event category specialty, minimum rating, and verified status; sort by Featured/Relevance, Rating, or Completed Events. | **Must** |
| `FR-SRCH-003` | Vendor Directory & Date Availability Search | Visitor, Host, Company | Filter verified vendors by `vendor_categories`, division/district, `base_price` min/max, `pricing_unit`, minimum rating, and **available on specific `event_date`** (excluding `booked`/`blocked` vendors). | **Must** |
| `FR-SRCH-004` | Company Job Board Filter | Company | Filter published events by `event_categories`, division/district, budget range (BDT), guest count range, `event_date` window, and keyword. | **Must** |
| `FR-SRCH-005` | URL-Synchronized Pagination | All Users | Search filters and page numbers sync to URL query parameters (`?division=Dhaka&category=catering&page=2`) with server-side range queries (`20` items/page). | **Must** |
