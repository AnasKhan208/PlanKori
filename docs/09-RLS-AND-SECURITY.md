# 09 — Row Level Security (RLS) and Security Architecture

> **Document Status:** Canonical Security Specification  
> **SQL Implementation:** [`docs/sql/rls_policies.sql`](file:///c:/PlanKori/docs/sql/rls_policies.sql)  
> **Core Principle:** **Zero-Trust Client.** The browser holds the public `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Every table, storage bucket, Server Action, and Webhook Handler enforces authorization independently.

---

## 1. Security Defense Layers

1. **PostgreSQL Row Level Security (RLS):** Enabled unconditionally on all **29 tables** in `public` (`ENABLE ROW LEVEL SECURITY`). Default deny applies whenever no policy matches.
2. **`SECURITY DEFINER` Helper Functions:** Avoid self-referential RLS infinite recursion and expensive subqueries by resolving `current_user_role()`, `is_admin()`, `current_company_id()`, `current_vendor_id()`, `is_conversation_participant(uuid)`, and `is_company_invited_to_event(uuid)` with `STABLE SECURITY DEFINER SET search_path = public`.
3. **Privilege-Escalation Column Guards & Native Column Privileges (`ADR-026`, `ADR-034`, `ADR-037`, `ADR-039`, `ADR-047`, `ADR-048`):** Because PostgreSQL RLS controls row access rather than column-level writes on `UPDATE` policies, `profiles`/`companies`/`vendors` enforce `BEFORE UPDATE` triggers while `events`, `event_attachments`, `event_categories`, `subscription_usage`, `bids`, `vendor_services`, and `vendor_availability` enforce native Postgres column-level grants. `authenticated` has `SELECT` on `bids` for every column **except** `host_notes`, and **zero** `INSERT`/`UPDATE`/`DELETE` privileges on `bids` (`ADR-039`). On `vendor_services`, `authenticated` has `INSERT`/`UPDATE` strictly on content columns (excluding `is_active` and `deleted_at`) and zero `DELETE`; `vendor_availability` grants `SELECT` strictly to owner/admin and zero client write privileges. All bid writes, event transitions, KYC transitions, quota transitions, vendor service activation/archival, and availability mutations execute exclusively through `SECURITY DEFINER` RPCs (`submit_bid`, `update_bid`, `withdraw_bid`, `publish_event`, `close_event_bidding`, `cancel_event`, `set_event_invite_only`, `submit_verification_for_review`, `admin_review_verification`, `set_vendor_service_active`, `archive_vendor_service`, `set_vendor_availability`).
4. **Safe Public & Scoped Views (`ADR-025`, `ADR-036`, `ADR-041`, `ADR-049`):** Base tables `companies` and `vendors` deny public/cross-role `SELECT` (`public_companies` / `public_vendors` serve public reads). Base `vendor_availability` restricts `SELECT` strictly to owner/admin so internal `note` and `booking_id` never leak; public availability reads go strictly through `public_vendor_availability` (`today..+365d Asia/Dhaka`, verified non-deleted vendors, no `note`/`booking_id`) and `search_public_vendors()`. Base `events` restricts `SELECT` strictly to `host_id = auth.uid() OR is_admin()` so pre-award `address_line` and `host_id` never leak; verified companies browse open briefs through `company_open_events` (and events they bid on through `company_bidded_events`, omitting `host_id` and `address_line`) and read attachments via `EXISTS` against `company_open_events` + user-scoped 60s signed URLs.
5. **Strict Service Role Isolation:** `SUPABASE_SERVICE_ROLE_KEY` is marked with `import 'server-only'` inside `src/lib/supabase/admin.ts` and used **only** inside verified payment webhooks, `/api/cron/daily-maintenance`, and server-only rate limiting (`src/lib/utils/rate-limit.ts` calling `check_rate_limit()`). Admin KYC review (`admin_review_verification`) runs via the normal authenticated server client (`ADR-027`).

---

## 2. RLS Policy Plan Across All 29 Tables

| # | Table | `SELECT` Policy | `INSERT` Policy | `UPDATE` Policy | `DELETE` Policy |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 1 | `profiles` | Own row (`id = auth.uid()`) or Admin (`is_admin()`) ONLY | Auth trigger only (`auth.users`) | Own row (guarded trigger) or Admin | Admin (soft delete preferred) |
| 2 | `companies` | Own (`owner_id = auth.uid()`) or Admin ONLY (public reads via `public_companies` view) | Auth trigger / backfill only | Own (strictly guarded trigger) or Admin | Admin |
| 3 | `vendors` | Own (`owner_id = auth.uid()`) or Admin ONLY (public reads via `public_vendors` view) | Auth trigger / backfill only | Own (strictly guarded trigger) or Admin | Admin |
| 4 | `verification_documents` | Own (`owner_id = auth.uid()`) or Admin | Own (`company`/`vendor` owner) | Admin only | Own while `status = 'pending'`, or Admin |
| 5 | `event_categories` | Public (`is_active = true`) or Admin | Admin only | Admin only | Admin only |
| 6 | `vendor_categories` | Public (`is_active = true`) or Admin | Admin only | Admin only | Admin only |
| 7 | `events` | Host Own or Admin ONLY (`S4+` companies read masked `company_open_events` / `company_bidded_events` views) | Host (`host_id = auth.uid()`, content columns only) | Host Own (content columns only; `draft` full / `published` limited & locked when active bids exist) or Admin | None for `authenticated` (cancel via `cancel_event()`) |
| 8 | `event_attachments` | Host Own, Admin, or Verified Company (`EXISTS` in `company_open_events`) | Host Own (`uploaded_by = auth.uid()`, max 5/event) | None | Host Own (if event `draft`/`published`) or Admin |
| 9 | `event_invitations` | Event Host, Invited Company, or Admin | **None** (`invite_company_to_event` RPC only) | **None** (`mark_invitation_viewed` / `decline_invitation` / `submit_bid` RPCs only) | **None** |
| 10 | `bids` | Event Host, Bidding Company Own (`company_id`), or Admin — column `SELECT` omits `host_notes` (`ADR-039`) | **None for clients** (strictly `submit_bid()` RPC) | **None for clients** (strictly `update_bid()` / `withdraw_bid()` RPCs) | None (withdraw instead) |
| 11 | `vendor_services` | Public (`is_active = true`, `deleted_at IS NULL`, verified non-deleted vendor), Vendor Own, or Admin | Vendor Own content columns only (`is_active = false`, non-suspended, max 30 non-deleted, `enforce_vendor_services_rules()` trigger) | Vendor Own content columns only (non-suspended); `is_active` & `deleted_at` strictly via `set_vendor_service_active` / `archive_vendor_service` RPCs | **None** (soft-delete via `archive_vendor_service` RPC) |
| 12 | `vendor_availability` | **Vendor Own or Admin ONLY** (public reads via `public_vendor_availability` view — no `note` or `booking_id`) | **None for clients** (strictly `set_vendor_availability` RPC) | **None for clients** (strictly `set_vendor_availability` RPC; rejects `'booked'` rows) | **None for clients** (`'available'` deletes via `set_vendor_availability` RPC) |
| 13 | `rfqs` | Sending Company, Target Vendor, or Admin | **None** (`send_rfq()` RPC only) | **None** (`cancel_rfq()`/`decline_rfq()`/quote RPCs) | **None** (`ADR-051`) |
| 14 | `quotations` | Parent RFQ Company, Owning Vendor, or Admin | **None** (`submit_quotation()` RPC only) | **None** (`counter_quotation()`/`revise_quotation()`/`withdraw_quotation()`/`accept_quotation()`/`cancel_rfq()` RPCs) | **None** (`ADR-051`) |
| 15 | `bookings` | Company, Vendor, or Admin (**NO Host access** per `ADR-052`) | **None** (`accept_quotation()` RPC only) | **None** (`S8` lifecycle RPCs / Admin via `service_role`) | **None** (immutable ledger) |
| 16 | `event_tasks` | Event Company, Linked Booking Vendor, or Admin (**NO Host base-table access** per `ADR-056`; Hosts use `host_event_tasks` & `host_event_booking_status`) | **None** (`upsert_event_task()` RPC only) | **None** (`upsert_event_task()` / `set_task_status()` / `reorder_event_tasks()` RPCs only) | **None** (`ADR-056`: soft-cancel via RPC) |
| 17 | `conversations` | `is_conversation_participant(id)` or Admin (**masked `my_conversations` view for UI**) | **None** (DB Triggers / internal `ensure_*` RPCs only) | **None** (DB Triggers only) | **None** (`ADR-061`) |
| 18 | `conversation_participants` | `is_conversation_participant(conversation_id)` or Admin | **None** (DB Triggers / internal `ensure_*` RPCs only) | **None** (`mark_conversation_read()` RPC updates own `last_read_at`) | **None** (`ADR-061`) |
| 19 | `messages` | `is_conversation_participant(conversation_id)` or Admin (**Realtime enabled**) | **None** (`send_chat_message()` RPC & system triggers only) | **None** (immutable) | **None** (`ADR-061`) |
| 20 | `notifications` | Own (`recipient_id = auth.uid()`) or Admin (**column-scoped**: omits `email_attempts`, `email_last_error`, `emailed_at`, `email_claimed_at`) | **None** (DB Triggers / internal `create_notification()` only) | **None** (`mark_notifications_read()` / `mark_conversation_read()` / service-role email RPCs only) | **None** (`ADR-061`) |
| 21 | `subscription_plans` | Public (`is_active = true`) or Admin | **None** (Service Role / Migration only) | **None** | **None** |
| 22 | `subscriptions` | Own (`subscriber_id = auth.uid()`) or Admin (via `get_my_subscription_summary()` / `admin_search_user_subscriptions()`) | **None** (`activate_subscription` / `admin_grant_subscription` RPCs only) | **None** (`schedule_cancel_at_period_end` / `resume_subscription` / `admin_revoke_subscription` / cron RPCs only) | **None** |
| 23 | `subscription_usage` | Own (`subscriber_id = auth.uid()`) or Admin | **None** (`consume_monthly_quota()` internal RPC only) | **None** | **None** |
| 30 | `platform_settings` | **None** (`get_public_pricing()`, `get_commission_rate()` & `get_payout_mode()` only) | **None** | **None** (`admin_set_commission_rate()` RPC only) | **None** |
| 24 | `escrow_milestones` | `payer_id`, `payee_id`, Parent Event Host (**Track 1 `host_to_company` only** per `ADR-052`), or Admin | **None** (`award_event_to_bid` / `accept_quotation` RPCs only) | **None** (Server/RPC state transitions only: `complete_payment`, `request_milestone_release`, `approve_milestone_release`, `admin_log_payout`, `process_auto_approvals`) | **None** (immutable) |
| 25 | `payments` | `payer_id` (beneficiary for `payout`), `payee_id`, or Admin (column-scoped `SELECT`; `my_payment_ledger` & `get_receipt()` recommended) | **Service Role / `SECURITY DEFINER` RPCs only** | **Service Role / `SECURITY DEFINER` RPCs only** | None (immutable) |
| 26 | `reviews` | Public (`is_public = true`), Reviewer Own, or Admin | Authenticated Participant (`reviewer_id = auth.uid()`) | Reviewer Own (48h window) or Admin | Reviewer Own (48h) or Admin |
| 27 | `disputes` | `raised_by`, `against_profile_id`, or Admin | `raised_by = auth.uid()` | `raised_by`, `against_profile_id` (rebuttal), or Admin | None |
| 28 | `audit_logs` | Admin only | **Service Role / `SECURITY DEFINER` only** | None (immutable) | None (immutable) |
| 29 | `rate_limit_buckets` | **None** (`SECURITY DEFINER` RPC `check_rate_limit` only) | RPC only | RPC only | RPC / Cron |

---

## 3. Storage Bucket Policies (`storage.objects`)

| Bucket | Public? | `SELECT` (Read) | `INSERT` (Upload) | `DELETE` |
| :--- | :---: | :--- | :--- | :--- |
| `avatars` | Yes | Public (`anon` + `authenticated`) | Authenticated user into `{auth.uid()}/...` (no upsert) | Owner (`foldername[1] = auth.uid()`) or Admin |
| `portfolio-media` | Yes | Public (`anon` + `authenticated`) | Authenticated Company/Vendor (`current_user_role() IN ('company','vendor')`) into `{auth.uid()}/...` (no upsert) | Owner (`foldername[1] = auth.uid()`) or Admin |
| `event-attachments` | No | Host (`foldername[1] = auth.uid()`), Admin, or Verified Company (`foldername[2]` in `company_open_events` or `company_awarded_events`) via user-scoped 60s signed URL | Host into `{auth.uid()}/...` | Host (`foldername[1] = auth.uid()`) or Admin |
| `verification-docs` | No | **STRICT:** Uploader (`foldername[1] = auth.uid()`) or `is_admin()` only | Company/Vendor into `{auth.uid()}/...` (no upsert) | **Admin only** (no owner delete — `ADR-028`) |
| `chat-attachments` | No | Conversation participants (`is_conversation_participant(foldername[1]::uuid)`) or Admin (300s signed URL) | Participants into `{conversation_id}/{auth.uid()}/...` while `is_locked = false` (3 MB, WebP/JPEG/PNG/PDF) | Admin only |
| `dispute-evidence` | No | Dispute parties (via signed URL / dispute lookup) or Admin | Dispute participant into `{dispute_id}/{auth.uid()}/...` | Admin only |

---

## 4. Zero-Cost PostgreSQL Rate Limiting

Instead of paying for Upstash/Redis, `public.check_rate_limit(p_key, p_max_requests, p_window_seconds)` has `EXECUTE` revoked from `PUBLIC`, `anon`, and `authenticated` and granted exclusively to `service_role` (`ADR-020`). Server Actions invoke it strictly through `src/lib/utils/rate-limit.ts` (`import 'server-only'`) using `createAdminClient()` with hashed caller IP + normalized email keys:

| Action / Endpoint | Rate Limit Key Pattern | Max Requests | Window |
| :--- | :--- | :---: | :---: |
| Register / Login | `auth:<register\|login>:<ip_and_email>` | `10` | `15 minutes` (900s) |
| Password Reset / Resend Verify | `auth:<forgot\|resend>:<ip_and_email>` | `5` | `15 minutes` (900s) |
| Event Draft Create / Update | `event-draft:<user_id>` | `30` | `1 hour` (3600s) |
| Event Lifecycle Actions (`publish`/`close`/`cancel`/`inviteOnly`) | `event-action:<user_id>` | `20` | `1 hour` (3600s) |
| Bid Submission (`submitBid`) | `bid-submit:<user_id>` | `10` | `1 hour` (3600s) |
| Bid Update / Withdraw (`updateBid` / `withdrawBid`) | `bid-manage:<user_id>` | `20` | `1 hour` (3600s) |
| Event Invitation (`inviteCompanyToEvent`) | `event-invite:<user_id>` | `30` | `1 hour` (3600s) |
| Invitation Decline (`declineInvitation`) | `invite-decline:<user_id>` | `20` | `1 hour` (3600s) |
| Bid Shortlist / Reject (`shortlistOrRejectBid`) | `bid-decision:<user_id>` | `60` | `1 hour` (3600s) |
| Host Bid Notes (`saveBidHostNotes`) | `bid-notes:<user_id>` | `60` | `1 hour` (3600s) |
| Event Award (`awardEventToBid`) | `event-award:<user_id>` | `10` | `1 hour` (3600s) |
| Vendor Service Save (`upsertVendorService`) | `vendor-service:<user_id>` | `60` | `1 hour` (3600s) |
| Vendor Service Status / Archive (`setVendorServiceActive` / `archiveVendorService`) | `vendor-service-status:<user_id>` | `60` | `1 hour` (3600s) |
| Vendor Availability Update (`setVendorAvailability`) | `vendor-availability:<user_id>` | `60` | `1 hour` (3600s) |
| RFQ Dispatch (`sendRfq`) | `rfq:<user_id>` | `20` | `1 hour` (3600s) |
| Quotation Submit (`submitQuotation`) | `quotation-submit:<user_id>` | `20` | `1 hour` (3600s) |
| Negotiation Counter / Revise (`counterQuotation` / `reviseQuotation`) | `quotation-negotiate:<user_id>` | `30` | `1 hour` (3600s) |
| RFQ Cancel / Decline / Quote Withdraw (`cancelRfq` / `declineRfq` / `withdrawQuotation`) | `rfq-manage:<user_id>` | `30` | `1 hour` (3600s) |
| Quotation Accept (`acceptQuotation`) | `quotation-accept:<user_id>` | `10` | `1 hour` (3600s) |
| Booking Delivery & Cancel (`startDelivery` / `markDelivered` / `cancelBooking`) | `booking-action:<user_id>` | `40` | `1 hour` (3600s) |
| Checklist Task Save / Status (`upsertEventTask` / `setTaskStatus`) | `task-write:<user_id>` | `60` | `1 hour` (3600s) |
| Checklist Reorder (`reorderEventTasks`) | `task-reorder:<user_id>` | `40` | `1 hour` (3600s) |
| Event Ready (`markEventReady`) | `event-complete:<user_id>` | `20` | `1 hour` (3600s) |
| Milestone Release Request / Approval (`requestMilestoneRelease` / `approveMilestoneRelease`) | `release-req:<user_id>` / `release-app:<user_id>` | `30` | `1 hour` (3600s) |
| Chat Message Send (DB + Action) | `msg:<user_id>` (DB) & `msg-action:<user_id>` (Action) | `30` | `1 minute` (60s) |
| Chat Mark-Read (`markConversationRead` / `markNotificationsRead`) | `mark-read:<user_id>` | `120` | `1 hour` (3600s) |
| File Upload / Signed URL (`sendChatMessage` w/ attachment, `getChatAttachmentUrl`, uploads) | `upload:<user_id>` | `20` | `1 hour` (3600s) |
| Payment Session Init | `pay:<user_id>` | `10` | `15 minutes` (900s) |
| Payment Reconcile / Status Poll | `pay-reconcile:<user_id>` / `pay-status:<user_id>` | `6` / `30` | `1 minute` (60s) |

Daily cron deletes stale rows in `rate_limit_buckets` where `window_started_at < now() - interval '24 hours'`.

---

## 5. Payment Gateway Webhook & Callback Verification

### 5.1 SSLCommerz Verification Protocol (`S11a`)
1. Never trust browser redirect parameters (`POST /api/payments/sslcommerz/callback` alone). Both IPN and Callback routes execute cookie-independently via `service_role`.
2. On IPN (`POST /api/payments/sslcommerz/ipn`) or Callback validation:
   - Verify `store_id` matches `process.env.SSLCOMMERZ_STORE_ID` and `verify_sign` / `verify_key` MD5 signature using `SSLCOMMERZ_STORE_PASSWORD` (reject forged signatures -> `fail_payment`).
   - Call SSLCommerz server-to-server **Order Validation API** (`GET .../validator/api/validationserverAPI.php` with `6s` timeout, zero retries) or fallback `merchantTransIDvalidationAPI.php` on `/api/payments/reconcile`.
   - Confirm response `status IN ('VALID', 'VALIDATED')`, `currency === 'BDT'`, `tran_id === payment.payment_reference`, and exact BDT integer-paisa match with `payment.amount` (mismatches mark payment `failed`).
   - Pass only non-sensitive whitelisted fields (`whitelist_gateway_payload`) into service-role `complete_payment()`.

### 5.2 bKash Tokenized Checkout Verification Protocol (`S11a`)
1. Obtain `id_token` server-side via `POST /tokenized/checkout/token/grant` (`6s` timeout, zero retries; never send `app_secret` or `id_token` to browser).
2. On `create`, pass `mode: "0011"` and store returned `paymentID` via `record_payment_session`.
3. When `/api/payments/bkash/callback?paymentID=...&status=success` or `/api/payments/reconcile` runs:
   - Look up `payments` row via `get_payment_for_gateway` (`gateway_session_key = paymentID`).
   - Call `POST /tokenized/checkout/execute` server-side; on timeout, uncertain network failure, or statusCode `2062` (*already completed*), fallback to `POST /tokenized/checkout/payment/status`.
   - Confirm `transactionStatus === 'Completed'`, `currency === 'BDT'`, exact BDT paisa match with `payment.amount`, and `merchantInvoiceNumber === payment.payment_reference`.
   - Pass whitelisted payload into atomic `complete_payment()` (`payments.status = 'succeeded'`, sequential `escrow_milestones` funded or `activate_subscription`, late-conflict Track 2 refund recording).

### 5.3 Payments Table Column Exclusion, Receipts, Payouts & Production Mock Guard (`S11a`, `S11b`)
- Browser clients (`anon`/`authenticated`) have zero `INSERT`/`UPDATE`/`DELETE` privileges on `payments` or `escrow_milestones`. `GRANT SELECT` on `payments` explicitly excludes `gateway_raw_payload`, `gateway_session_key`, `gateway_val_id`, and `failure_reason`.
- `get_receipt(p_payment_id)` (`SECURITY DEFINER`) enforces participant/admin ownership (`payer_id = auth.uid() OR payee_id = auth.uid() OR is_admin()`), masks `gateway_trx_id` / `bank_reference` to last 4 chars (`****XXXX`), withholds host/user email/phone/raw payloads, uses S9-safe counterpart labels, and withholds commission breakdowns from payers.
- `confirm_booking_completed()` and `confirm_event_completed()` (superseded in S11b D5) are revoked from clients; `settle_milestone_release()`, `approve_milestone_release_internal()`, `complete_booking_internal()`, `complete_event_internal()`, and unscheduled `process_auto_approvals()` are granted strictly to `service_role`. `admin_log_payout()` requires `is_admin()` and inserts `audit_logs`.
- `src/env.ts` (`validateGatewayMockGuard`) throws at startup if `GATEWAY_MOCK_BASE_URL` is configured when `NODE_ENV === 'production'` or `SSLCOMMERZ_IS_LIVE === 'true'`.

---

## 6. OWASP Top 10 Compliance Checklist

| OWASP Category | PlanKori Control |
| :--- | :--- |
| **A01 Broken Access Control** | RLS on all 29 tables; Server Actions verify `auth.getUser()`, role, ownership, and `verification_status`; `SECURITY INVOKER` column-protection triggers (`current_user IN ('authenticated','anon') AND NOT is_admin()`, `ADR-059`) block direct privilege/counter tampering while allowing trusted `SECURITY DEFINER` RPCs; masked views protect host/company privacy (`ADR-052`, `ADR-055`, `ADR-056`). |
| **A02 Cryptographic Failures** | HTTPS enforced by Vercel/Supabase; no raw card/MFS PINs ever touch PlanKori (hosted SSLCommerz/bKash); secrets kept in server-only env vars. |
| **A03 Injection** | Parameterized Supabase/PostgreSQL queries only; Zod schema validation on all inputs; React automatic JSX escaping; zero `dangerouslySetInnerHTML`. |
| **A04 Insecure Design** | Explicit state machines (`05-BUSINESS-RULES`); pre-award contact redaction; atomic quota consumption RPC (`consume_monthly_quota`). |
| **A05 Security Misconfiguration** | Strict TypeScript; security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`) in `next.config.ts`; private buckets for sensitive KYC/evidence files. |
| **A06 Vulnerable Components** | Minimal dependency footprint (shadcn/ui, Zod, `@supabase/ssr`); Dependabot / `pnpm audit` before release. |
| **A07 Identification & Auth Failures** | Supabase Auth HTTP-only cookies refreshed in `src/proxy.ts`; password complexity rules; rate-limited auth endpoints; admin self-signup impossible. |
| **A08 Software & Data Integrity** | Server-to-server payment validation; idempotent `gateway_trx_id` unique index; immutable `audit_logs` & `payments`. |
| **A09 Security Logging & Monitoring** | `audit_logs` records all admin KYC, dispute, and override events; structured error logs in Vercel. |
| **A10 SSRF** | Server outbound HTTP restricted strictly to whitelisted base URLs (`SSLCOMMERZ_*`, `BKASH_BASE_URL`, Resend); user-supplied URLs never fetched server-side. |

## S11c Security Additions (`0013_s11c_cancellation_refunds.sql`)
- **`public.provider_strikes`:** RLS enabled, zero client privileges (`REVOKE ALL FROM PUBLIC, anon, authenticated`). Unique partial indexes prevent duplicate strikes for the same cancellation. Read strictly by admins through owner-rights view `public.admin_strike_review` (filtering `is_admin()`).
- **`public.escrow_milestones` retention/cancel columns & `CHECK`:** Client writes remain revoked; `refunded_amount + retained_amount = gross_amount` and `retained_commission_amount + retained_net_payout_amount = retained_amount` enforced for `status = 'refunded'`.
- **RPC privilege boundaries:** `preview_cancellation`, `cancel_event`, `company_withdraw_from_event`, `cancel_booking`, and `get_refund_mode` granted to `authenticated` (with caller role/ownership validation and fixed lock order `event -> bookings by id -> milestones by id`); `admin_log_refund` enforces `is_admin()` + mandatory reference + `audit_logs`; `settle_pending_refunds(p_limit)` is **`service_role` only**.
- **Rate limits:** `cancel-preview` (`60/hr`) and `cancel-action` (`10/hr`).
