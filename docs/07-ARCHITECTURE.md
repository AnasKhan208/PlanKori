# 07 — System Architecture

> **Document Status:** Canonical Technical Architecture  
> **Target Deployment:** Vercel Hobby (`\$0/mo`) + Supabase Free (`\$0/mo`) + Resend Free (`\$0/mo`) + SSLCommerz & bKash Sandbox (`\$0/mo`).

---

## 1. High-Level System Architecture

```mermaid
flowchart TB
    subgraph Client["User Browser (Desktop & Mobile 360px+)"]
        UI["Next.js Client Components + shadcn/ui + Tailwind"]
        WebP["Client Image Compressor (WebP <= 1-2 MB)"]
        RTClient["Supabase Realtime Client (Scoped to Active Chat Only)"]
    end

    subgraph Vercel["Vercel Hobby Hosting (Next.js App Router)"]
        MW["Request Proxy (src/proxy.ts — Session Refresh + Coarse Route Guards)"]
        RSC["React Server Components (SSR Reads via @supabase/ssr)"]
        SA["Next.js Server Actions (Zod + Business Rules + Mutations)"]
        RH["Route Handlers (/api/payments/*, /api/auth/callback)"]
        CRON["Daily Cron (/api/cron/daily-maintenance — 1x/day)"]
    end

    subgraph Supabase["Supabase Free Tier (ap-southeast-1 Singapore)"]
        Auth["Supabase Auth (GoTrue + Custom SMTP)"]
        PG["PostgreSQL 15+ (29 Tables + RLS + Triggers + RPCs)"]
        Storage["Supabase Storage (6 Buckets: 2 Public, 4 Private)"]
        RT["Supabase Realtime (Postgres Changes on messages)"]
        EF["Supabase Edge Functions (Optional Email Digest Worker)"]
    end

    subgraph External["External Gateways & Email"]
        SSLC["SSLCommerz Sandbox (Session + Validation API)"]
        BKash["bKash Tokenized Sandbox (Grant + Create + Execute)"]
        Resend["Resend Free Tier (SMTP + Transactional REST API)"]
    end

    UI --> MW --> RSC
    UI --> SA
    WebP --> Storage
    RTClient <--> RT
    SA --> PG
    SA --> Storage
    SA --> Resend
    SA --> SSLC
    SA --> BKash
    RH --> SSLC
    RH --> BKash
    RH --> PG
    CRON --> PG
    CRON --> Resend
    Auth --> Resend
    PG --> RT
```

---

## 2. Module Boundaries & Domain Ownership

PlanKori follows a **Modular Feature Architecture** (`src/features/<module>/`) inside a Next.js App Router monolith—avoiding microservice overhead on free tiers while keeping clean separation of concerns:

| Module | Owned Tables | Responsibility |
| :--- | :--- | :--- |
| **`auth`** | `profiles` (via trigger) | Registration, login, logout, PKCE callback, password reset, locale switch |
| **`profiles`** | `profiles`, `companies`, `vendors`, `verification_documents` | Role profile editing, slug management, KYC document upload |
| **`events`** | `event_categories`, `events`, `event_attachments`, `event_invitations` | Event creation, publishing, attachments, direct invitations, host dashboard |
| **`bidding`** | `bids` | Company job board queries, bid submission/withdrawal, host comparison & award |
| **`vendors`** | `vendor_categories`, `vendor_services`, `vendor_availability` | Service package CRUD, availability calendar, public directory search |
| **`rfq`** | `rfqs`, `quotations` | Company→Vendor RFQs, itemized quotes, counter-offer negotiation, acceptance |
| **`bookings`** | `bookings`, `event_tasks` | Confirmed bookings, availability date-lock, shared execution checklist |
| **`chat`** | `conversations`, `conversation_participants`, `messages` | Scoped contextual chat, pre-award contact redaction, Realtime sync |
| **`notifications`** | `notifications` | In-app bell feed, unread counters, Resend critical transactional emails |
| **`subscriptions`** | `subscription_plans`, `subscriptions`, `subscription_usage` | Plan catalog, upgrades/downgrades, monthly usage counters, quota RPC |
| **`payments`** | `payments`, `escrow_milestones` | SSLCommerz/bKash checkout sessions, IPN verification, 2-track milestone release |
| **`reviews`** | `reviews` | Two-way post-completion ratings, trigger-driven average aggregation |
| **`disputes`** | `disputes` | Dispute filing, milestone freeze, rebuttal evidence, mediation resolution |
| **`admin`** | `audit_logs`, cross-module admin views | KYC approval queue, dispute desk, user/plan overrides, platform analytics |

---

## 3. Data Flow Sequences (Key Scenarios)

### 3.1 Scenario A: Company Bid Submission (Verification + Quota + Competitive Isolation)

```mermaid
sequenceDiagram
    actor C as Company User
    participant SA as "Server Action (submitBid)"
    participant DB as "PostgreSQL + RLS"
    participant N as "notifications + Resend"

    C->>SA: Submit bid (eventId, proposedAmount, packageDetails)
    SA->>DB: auth.getUser() -> verify role = 'company'
    SA->>DB: Check companies.verification_status == 'verified'
    alt Not Verified
        SA-->>C: Return error VERIFICATION_REQUIRED
    end
    SA->>DB: Check event is 'published', deadline > now(), invite check
    SA->>DB: RPC consume_monthly_quota(userId, 'bid')
    alt Quota Exhausted
        SA-->>C: Return error QUOTA_EXCEEDED
    end
    SA->>SA: Sanitize cover_letter (redact phone/email)
    SA->>DB: INSERT INTO bids (...)
    SA->>N: Insert notification for Host + email if needed
    SA-->>C: Return { success: true, bidId }
```

### 3.2 Scenario B: RFQ, Counter-Offer Negotiation & Booking Auto-Lock

```mermaid
sequenceDiagram
    actor C as Company
    actor V as Vendor
    participant SA as "Server Actions (rfq / bookings)"
    participant DB as "PostgreSQL"

    C->>SA: sendRfq(eventId, vendorId, serviceDate, targetBudget)
    SA->>DB: consume_monthly_quota('rfq') + INSERT rfqs (sent)
    V->>SA: submitQuotation(rfqId, quotedAmount, lineItems)
    SA->>DB: consume_monthly_quota('quotation') + INSERT quotations (submitted)
    C->>SA: counterQuotation(quotationId, counterAmount, note)
    SA->>DB: UPDATE quotations (countered_by_company), rfqs (negotiating)
    V->>SA: reviseQuotation(quotationId, revisedAmount, lineItems)
    SA->>DB: UPDATE quotations (revised_by_vendor, revision_number + 1)
    C->>SA: acceptQuotation(quotationId)
    SA->>DB: Atomic: accept quotation/rfq + INSERT bookings (pending_advance)
    SA->>DB: INSERT 3 company_to_vendor escrow_milestones + conversation
```

### 3.3 Scenario C: Escrow Milestone Payment via SSLCommerz & bKash Server Verification (`S11a`)

```mermaid
sequenceDiagram
    actor P as "Payer (Host or Company)"
    participant SA as "Server Action (initiateMilestonePayment)"
    participant GW as "SSLCommerz / bKash Sandbox"
    participant CB as "IPN or Callback (/api/payments/*)"
    participant DB as "PostgreSQL (create_payment_session & complete_payment)"

    P->>SA: Click "Pay Milestone" -> choose SSLCommerz or bKash
    SA->>DB: RPC create_payment_session (checks payer, sequence order, contract & date availability)
    DB-->>SA: Return payment_reference (PKP-...) + server gross_amount
    SA->>GW: POST session create (SSLCommerz v4 or bKash grant+create mode=0011)
    GW-->>SA: Return checkout URL + sessionkey / paymentID
    SA->>DB: RPC record_payment_session (store gateway_session_key)
    SA-->>P: Return checkoutUrl (client navigates to hosted sandbox)
    P->>GW: Authorize sandbox payment
    GW->>CB: POST IPN / Callback or GET bKash callback (cookie-independent)
    CB->>GW: Server-to-Server verify (validationserverAPI.php or bKash execute / payment/status)
    GW-->>CB: Verified status, exact amount (BDT), trx_id, whitelisted payload
    CB->>DB: Service-role RPC complete_payment (FOR UPDATE idempotent commit)
    DB->>DB: payments='succeeded', milestone='funded', event='in_progress' / confirm_booking + unlock chat
    CB-->>P: HTTP 303 redirect to /payments/result?ref=PKP-...
```

---

## 4. Auth & Session Strategy

- **Cookie-Based SSR Sessions:** Uses `@supabase/ssr` (`createServerClient` in Server Components/Actions, `createBrowserClient` in Client Components).
- **Proxy (`src/proxy.ts`):** Next.js 16 replacement for `middleware.ts`. Refreshes expired JWT access tokens via `supabase.auth.getUser()` on every matching request and enforces coarse route-group guards (`/host/*`, `/company/*`, `/vendor/*`, `/admin/*`, `/settings/*`, `/messages/*`, `/notifications/*`, `/payments/*`). `/api/*` routes are excluded from the proxy matcher so gateway IPN and cross-site POST/GET payment callbacks execute cookie-independently with `service_role`.
- **Strict Identity & Role Rule:** Server code **never** trusts `supabase.auth.getSession()` alone, JWT claims, or `auth.users.raw_user_meta_data` / `user_metadata` for roles (users can mutate their own `user_metadata`). Server layouts and actions always authenticate via `await supabase.auth.getUser()` and read authoritative `role` and `is_active` from `public.profiles`.

---

## 5. Defense-in-Depth Server Enforcement

1. **Layer 1 — Client Form UX:** React Hook Form / controlled inputs + shared Zod schemas display instant inline errors (`৳` formatters, `Asia/Dhaka` date/time rules, required fields).
2. **Layer 2 — Next.js Server Actions / Route Handlers:** Re-validates payload with Zod, authenticates `getUser()`, checks rate limits (`check_rate_limit()`), and delegates state-changing/quota-consuming operations to **one** `SECURITY DEFINER` RPC (e.g., `publish_event`, `close_event_bidding`, `cancel_event`, `set_event_invite_only`) that validates ownership, state, business rules, and `consume_monthly_quota()` in a single `FOR UPDATE` transaction (`ADR-035`).
3. **Layer 3 — PostgreSQL Privileges, RLS & Triggers:** Native column-level `INSERT`/`UPDATE` grants (`ADR-034`), RLS policies, `BEFORE INSERT/UPDATE` triggers (`enforce_events_rules`, `enforce_event_attachments_rules`), and `CHECK`/`UNIQUE` constraints block unauthorized mutations even via direct PostgREST calls.

---

## 6. File Storage Strategy (Zero-Cost Budgeted)

| Bucket ID | Visibility | Max Size | Allowed MIME Types | Path Convention |
| :--- | :---: | :---: | :--- | :--- |
| `avatars` | Public | `1 MB` | `image/webp`, `image/jpeg`, `image/png` | `{user_id}/avatar-{uuid}.webp` |
| `portfolio-media` | Public | `2 MB` | `image/webp`, `image/jpeg`, `image/png` | `{owner_id}/{entity_id}/{uuid}.webp` |
| `event-attachments` | Private (Signed URL) | `5 MB` | `image/*`, `application/pdf` | `{host_id}/{event_id}/{uuid}.{ext}` |
| `verification-docs` | Private (Signed URL) | `5 MB` | `image/*`, `application/pdf` | `{owner_id}/{doc_type}-{uuid}.{ext}` |
| `chat-attachments` | Private (Signed URL) | `3 MB` | `image/*`, `application/pdf` | `{conversation_id}/{sender_id}/{uuid}.{ext}` |
| `dispute-evidence` | Private (Signed URL) | `5 MB` | `image/*`, `application/pdf` | `{dispute_id}/{uploader_id}/{uuid}.{ext}` |

- **Browser Pre-Compression:** Images uploaded via `avatars`, `portfolio-media`, and `event-attachments` are compressed client-side using HTML5 Canvas / `browser-image-compression` to max `1600px` width WebP (`~150–300 KB`) before upload, cutting storage consumption by ~80%.
- **Signed URLs:** Private buckets generate `60-second` to `300-second` signed URLs exclusively on the server after verifying access permissions.

---

## 7. Realtime Strategy (Protecting the 200-Connection Ceiling)

- **Strict Connection Scoping:** Do **not** open global Realtime WebSockets inside the root dashboard layout.
- **Chat-Only Subscription:** Subscribe to `supabase.channel('chat:' + conversationId)` **only** while the user is actively viewing `/messages/[conversationId]`, and call `supabase.removeChannel(channel)` inside the `useEffect` cleanup on unmount or tab switch.
- **Notifications Polling / Server Refresh:** Unread notification bell count updates on navigation (RSC), after Server Actions (`revalidatePath`), and optionally via lightweight `60s` visibility-aware polling—avoiding persistent notification WebSockets.

---

## 8. Error Handling, Logging & Audit Trails

- **Standard Result Envelope:** Server Actions never throw raw Postgres errors to the UI; they return `{ success: false, error: { code, message, fieldErrors } }` and log sanitized error metadata (`console.error` captured by Vercel Runtime Logs).
- **Immutable Audit Logs:** Admin actions (KYC approve/reject, provider suspension, dispute resolution, manual subscription grant) and sensitive state overrides write an append-only row into `public.audit_logs` containing `actor_id`, `action`, `entity_type`, `entity_id`, `old_values`, and `new_values`.

---

## 9. Environment Variables List (`.env.example`)

| Variable Name | Scope | Required | Description / Source |
| :--- | :--- | :---: | :--- |
| `NEXT_PUBLIC_APP_URL` | Public | Yes | Base URL (`http://localhost:3000` locally; `https://plankori.vercel.app` in prod) |
| `NEXT_PUBLIC_SUPABASE_URL` | Public | Yes | Supabase project API URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public | Yes | Supabase publishable anon key (safe with RLS enabled) |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server-Only** | Yes | Bypass-RLS key used ONLY in webhooks, cron, and `admin.ts` |
| `RESEND_API_KEY` | **Server-Only** | Yes | Resend API key for transactional emails |
| `RESEND_FROM_EMAIL` | Server-Only | Yes | Verified sender (e.g., `PlanKori <noreply@plankori.com>` or Resend sandbox) |
| `SSLCOMMERZ_STORE_ID` | **Server-Only** | Yes | SSLCommerz Sandbox Store ID |
| `SSLCOMMERZ_STORE_PASSWORD` | **Server-Only** | Yes | SSLCommerz Sandbox Store Password |
| `SSLCOMMERZ_IS_LIVE` | Server-Only | Yes | `'false'` for Sandbox MVP, `'true'` for live merchant |
| `BKASH_APP_KEY` | **Server-Only** | Yes | bKash Tokenized Checkout Sandbox App Key |
| `BKASH_APP_SECRET` | **Server-Only** | Yes | bKash Sandbox App Secret |
| `BKASH_USERNAME` | **Server-Only** | Yes | bKash Sandbox Merchant Username |
| `BKASH_PASSWORD` | **Server-Only** | Yes | bKash Sandbox Merchant Password |
| `BKASH_BASE_URL` | Server-Only | Yes | `https://tokenized.sandbox.bka.sh/v1.2.0-beta` |
| `PAYMENT_GATEWAYS_ENABLED` | **Server-Only** | No | Comma-separated enabled gateways (`sslcommerz,bkash` default) |
| `GATEWAY_MOCK_BASE_URL` | **Server-Only (Dev/Test Only)** | No | Mock gateway URL for Playwright E2E; throws at startup if set in `NODE_ENV=production` or `SSLCOMMERZ_IS_LIVE=true` |
| `CRON_SECRET` | **Server-Only** | Yes | Bearer secret authenticating `/api/cron/daily-maintenance` |

---

## 10. Free-Tier Limit Analysis & Zero-Cost Mitigations

| Service | Free-Tier Ceiling | Risk / Bottleneck | PlanKori Zero-Cost Mitigation |
| :--- | :--- | :--- | :--- |
| **Supabase Database** | `500 MB` DB size; pauses after **7 days** of zero activity | Text/audit bloat or inactive project auto-pause | Daily Vercel cron queries Postgres (`SELECT count(*)`) to prevent 7-day pause; JSONB kept concise; no binary blobs stored in DB. |
| **Supabase Storage & Egress** | `1 GB` storage; `5 GB` cached/uncached egress/month | Large unoptimized DSLR wedding photos exhausting 5 GB egress quickly | Client-side WebP compression (`≤ 300 KB` typical target), `max_portfolio_images` plan caps, `unoptimized` or `Cache-Control: max-age=31536000` headers. |
| **Supabase Realtime** | `200` concurrent connections; `2M` messages/month | Dashboard-wide sockets hitting 200 concurrent users | Subscribe only inside active chat conversation route; unsubscribe immediately on unmount. |
| **Supabase Auth Built-in Email** | `2` emails/hour on built-in SMTP | Signup confirmations fail during testing/demos | Configure **Resend Custom SMTP** inside Supabase Auth settings (raises ceiling to Resend's 100/day). |
| **Vercel Hobby** | `10s` serverless timeout, `1` Cron/day, `1,000` Image Optimizations/mo, **Non-Commercial ToS** | Multi-cron schedules rejected; image quota hit; commercial revenue violates Hobby ToS | Consolidate all expiry/cleanup/auto-release jobs into **one** daily cron (`/api/cron/daily-maintenance` at `00:05 Asia/Dhaka`); pass `unoptimized` on Supabase-compressed WebP `<Image>` or standard `<img>`; **upgrade to Vercel Pro before accepting real live BDT revenue**. |
| **Resend Free** | `100` emails/day, `3,000`/month; unverified domain only sends to account owner email | Need custom domain for multi-user signup emails | Use free `.me` / `.tech` domain from **GitHub Student Developer Pack** (Namecheap/Name.com) verified in Resend DNS, or Supabase Mailpit locally in dev. |
| **SMS OTP** | No free BD SMS provider exists (`৳ 0.25–0.40/SMS`) | Violates \$0 constraint | Marked `Could` (Post-MVP); MVP uses Email + Password + Resend SMTP. |
