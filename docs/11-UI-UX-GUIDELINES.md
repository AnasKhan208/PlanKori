# 11 — UI/UX Guidelines & Sitemap

> **Document Status:** Canonical Frontend Design & Navigation Specification  
> **Primary Locale:** English (`en`) with `next-intl` Bangla (`bn`) support | **Currency Display:** `৳ 1,50,000` (`Intl.NumberFormat('en-BD')`).

---

## 1. Sitemap & Route Architecture

### 1.1 Public & Shared Routes (`Visitor` + Authenticated)
| Route Path | Page Purpose | Access |
| :--- | :--- | :--- |
| `/` | Hero landing page, Bangladesh event categories, how 2-tier escrow works, featured companies/vendors | Public |
| `/companies` | Searchable directory of verified Event Management Companies | Public |
| `/companies/[slug]` | Company public profile, verified badge, portfolio gallery, ratings & reviews | Public |
| `/vendors` | Searchable directory of verified Vendors with category, division & date availability filters | Public |
| `/vendors/[slug]` | Vendor public profile, service packages (`per_plate`/`per_event`), 90-day calendar preview, reviews | Public |
| `/pricing` | Host, Company & Vendor one-paid-plan-per-role BDT comparison (`host_monthly`, `company_pro`, `vendor_pro`), live platform commission explainer & FAQ | Public |
| `/login` | Email/password sign-in | Public (unauth) |
| `/register` | Signup with role selector (`host` / `company` / `vendor`) | Public (unauth) |
| `/forgot-password` | Password reset request | Public (unauth) |
| `/reset-password` | Set new password after PKCE callback | Auth recovery |
| `/messages` & `/messages/[conversationId]` | Scoped Realtime inbox & conversation thread | Authenticated |
| `/notifications` | Full chronological notification center | Authenticated |
| `/payments/result` | SSLCommerz/bKash post-checkout confirmation & status view | Authenticated |
| `/payments/receipt/[paymentId]` | Safe printable HTML receipt / payout advice (`window.print()`; zero PII) | Authenticated Party / Admin |
| `/settings/profile` | Shared account locale (`EN` / `বাংলা`), password & profile settings | Authenticated |
| `/settings/subscription` | Current plan, status/grace countdown, host free-events or fair-use meter, cancel/resume, and S11 payment placeholder | Authenticated |

### 1.2 Role Workspace Routes

| Role | Route Path | Page Purpose |
| :--- | :--- | :--- |
| **`host`** | `/host/dashboard` | Host KPIs, active events, bids awaiting review, funded escrow summary |
| | `/host/events` | List of Host's events (Draft, Published, Awarded, In Progress, Completed) |
| | `/host/events/new` | Multi-step event brief builder (BD division/district, guest count, BDT budget, attachments) |
| | `/host/events/[id]` | Event overview, Host-visible checklist progress, escrow milestones, direct invites |
| | `/host/events/[id]/bids` | Side-by-side Bid Comparison Drawer, private notes, shortlist & Award button |
| | `/host/payments` | Host chronological payment & milestone ledger + release approvals (`S11b`) |
| | `/host/disputes` | Host dispute center & evidence submission |
| **`company`** | `/company/dashboard` | Verification status banner, monthly bid/RFQ quota meter, active wins, pending quotes, net payouts KPI |
| | `/company/payments` | Company incoming Track 1 payouts & outgoing Track 2 payment ledger (`S11b`) |
| | `/company/profile` | Agency profile editor, service areas, portfolio gallery |
| | `/company/verification` | KYC upload page (`nid_front`, `nid_back`, `trade_license`, `tin_certificate`) |
| | `/company/jobs` | Job Board of open public & invited Host events with filters |
| | `/company/jobs/[eventId]` | Event detail brief & Bid submission/edit form |
| | `/company/bids` | Submitted bids tracker (`submitted`, `shortlisted`, `accepted`, `rejected`) |
| | `/company/events` | List of Company's awarded/active events (`company_awarded_events`) |
| | `/company/events/[id]` | Awarded Event Workspace: Host milestones, Vendor directory picker & RFQs, Bookings summary, Execution Checklist (S8) |
| | `/company/rfqs` & `/company/rfqs/[id]` | Sent RFQs table & itemized quotation counter-offer / acceptance detail |
| | `/company/bookings` & `/company/bookings/[id]` | Vendor bookings list (tabs/filters), lifecycle status, delivery confirmation, pending-advance cancel, linked tasks |
| | `/company/analytics` | Bid conversion funnel, revenue & vendor spend breakdown (deferred to S14; analytics paywalls cancelled in S10) |
| **`vendor`** | `/vendor/dashboard` | Verification banner, incoming RFQs, upcoming 30d bookings, quota meter, pending releases KPI |
| | `/vendor/payments` | Vendor released payout advices, commission deductions & net earnings ledger (`S11b`) |
| | `/vendor/profile` | Business profile, primary category, service areas |
| | `/vendor/verification` | KYC document upload & rejection reason view |
| | `/vendor/services` | Service packages CRUD (respecting `max_active_services` cap) |
| | `/vendor/availability` | Interactive 90-day calendar (`available`, `tentative`, `blocked`, locked `booked`) |
| | `/vendor/rfqs` & `/vendor/rfqs/[id]` | Incoming RFQs, itemized quotation builder & counter-offer negotiation |
| | `/vendor/bookings` & `/vendor/bookings/[id]` | Confirmed bookings, delivery progress (`in_delivery`→`delivered`), milestone release requests |
| | `/vendor/analytics` | Quote win rate, calendar utilization & payout revenue (deferred to S14; analytics paywalls cancelled in S10) |
| **`admin`** | `/admin/dashboard` | Marketplace KPIs: pending KYC, open disputes, GMV, MRR, commission earned |
| | `/admin/verifications` | KYC verification queue with signed document viewer & Approve/Reject actions |
| | `/admin/disputes` & `/admin/disputes/[id]` | Dispute mediation workspace (chat history, evidence, split escrow calculator) |
| | `/admin/users` | User & provider search, account suspension, subscription overrides |
| | `/admin/subscriptions` | User subscription search, grant/revoke plans, platform commission 3%–5% editor & audit history (S10) |
| | `/admin/events` | Event & flagged review moderation |
| | `/admin/audit-logs` | Filterable immutable governance audit log viewer |

---

## 2. Navigation Structure & Dashboard Widgets

### 2.1 Responsive Navigation Shell
- **Desktop (`>= 1024px`):** Fixed left sidebar (`240px`, collapsible) with role-scoped links, active plan pill, plus top utility bar (`Search`, `EN | বাংলা` toggle, `Notifications` bell with unread count, `Avatar` dropdown).
- **Mobile (`< 768px`):** Clean top header (Brand + Notification Bell + Language Toggle) + sticky **5-item Bottom Navigation Bar** tailored per role (e.g., Host: `Home`, `Events`, `Post +`, `Messages`, `More`; Company: `Home`, `Jobs`, `Workspace`, `RFQs`, `More`; Vendor: `Home`, `RFQs`, `Calendar`, `Bookings`, `More`).

### 2.2 Dashboard Widgets Per Role
| Role | Primary KPI Cards (Top Row) | Primary Action Queues (Main Grid) |
| :--- | :--- | :--- |
| **Host** | Active Events · Bids to Review · Escrow Protected (`৳`) · Upcoming Event Countdown | "Bids Awaiting Decision" cards · "Checklist Progress & Next Milestone Due" |
| **Company** | Bids Used (`X / Limit`) · Active Awarded Events · Pending Vendor Quotes · Net Payouts (`৳`) | "Verification Gate / Quota Meter" · "Direct Event Invitations" · "Vendor Quotes Ready to Accept" |
| **Vendor** | Active Services (`X / Limit`) · Open RFQs · Confirmed Upcoming Bookings · Pending Releases (`৳`) | "Urgent RFQs Expiring Soon" · "This Month's Calendar Snapshot" · "Bookings Ready to Deliver" |
| **Admin** | Pending KYC Count · Open Disputes · Monthly Escrow GMV (`৳`) · Monthly Subscription & Commission Revenue (`৳`) | "Oldest Unreviewed KYC Queue" · "Active Disputes Requiring Mediation" |

---

## 3. Key User Flow Diagrams

### 3.1 Host Event Posting to Escrow Award
```mermaid
flowchart TD
    A["Host creates event draft (/host/events/new)"] --> B{"Quota available?"}
    B -- No --> U["Upgrade modal (/settings/subscription)"]
    B -- Yes --> C["Publish Event + Invite Verified Companies"]
    C --> D["Companies submit bids"]
    D --> E["Host compares bids side-by-side"]
    E --> F["Host awards 1 winning bid"]
    F --> G["Host funds 30% Advance via SSLCommerz/bKash"]
    G --> H["Event moves to in_progress + Chat/Checklist unlocked"]
```

### 3.2 Company Vendor Sourcing & Booking
```mermaid
flowchart TD
    A["Company opens Awarded Event Workspace"] --> B["Search Verified Vendors by Date & Division"]
    B --> C["Send Structured RFQ (quota check)"]
    C --> D["Vendor submits itemized Quotation"]
    D --> E{"Price & terms agreed?"}
    E -- Counter --> F["Negotiation rounds (max 5)"]
    F --> D
    E -- Accept --> G["Booking created (pending_advance)"]
    G --> H["Company funds 30% Advance Milestone"]
    H --> I["Vendor date auto-locked as booked"]
```

### 3.3 Vendor Delivery & Settlement
```mermaid
flowchart TD
    A["Vendor sees Confirmed Booking"] --> B["Event Day: Mark in_delivery"]
    B --> C["Setup Complete: Mark delivered + Request Release"]
    C --> D{"Company approves final release?"}
    D -- Yes --> E["Booking completed + Payout recorded (sandbox_auto or admin_manual)"]
    D -- "After service_date (72h, S14 cron after S12)" --> E
    D -- Dispute --> F["Frozen -> Admin Mediation"]
```

### 3.4 Dispute Mediation Flow
```mermaid
flowchart TD
    A["Party opens Dispute + uploads evidence"] --> B["Milestone frozen as disputed"]
    B --> C["Counterparty notified (48h rebuttal window)"]
    C --> D["Admin inspects evidence + dispute_mediation chat"]
    D --> E{"Admin Decision"}
    E --> F["Refund Payer (100%)"]
    E --> G["Release to Payee (100%)"]
    E --> H["Split Escrow (Exact BDT amounts)"]
```

---

## 4. Visual Design System & Bangladesh Context

- **Design Principles:**
  1. *Trust-First Clarity:* Show `Verified KYC` shields, `Escrow Protected` badges, and clear cancellation summaries near every financial CTA.
  2. *BDT Number Readability:* Format large Taka sums using South Asian grouping (`৳ 12,50,000` via `Intl.NumberFormat('en-BD')` or Bengali numerals `১২,৫০,০০০` when `locale === 'bn'`).
  3. *Fast on 4G Mobile:* Avoid heavy video backgrounds or unoptimized hero carousels; keep dashboard pages snappy and uncluttered.
- **Color Palette (Tailwind CSS Tokens):**
  - **Primary (`--primary`):** Deep Emerald `#0F766E` (hover `#0D9488`) — conveys financial trust, verification, and growth.
  - **Accent (`--accent`):** Festive Marigold `#D97706` (soft tint `#FEF3C7`) — evokes Bangladeshi wedding marigolds (*Gaye Holud*) and celebration highlights.
  - **Neutral Surfaces:** Crisp Warm Slate `#F8FAFC` background, `#FFFFFF` cards, `#0F172A` high-contrast foreground text, `#E2E8F0` borders.
  - **Semantic Statuses:** Verified/Success `#059669`, Warning/Pending `#D97706`, Disputed/Danger `#DC2626`, Info/Escrow `#0284C7`.
- **Typography (`next/font/google`):**
  - **Latin:** `Plus Jakarta Sans` (headings & UI) + `JetBrains Mono` (BDT tabular numerals, booking/payment references).
  - **Bangla:** `Hind Siliguri` (loaded cleanly for `bn` locale without layout shift).

---

## 5. Component Inventory & UI State Rules

- **Core `shadcn/ui` Primitives:** `Button`, `Card`, `Badge`, `Dialog`, `Sheet`, `Drawer`, `Table`, `Tabs`, `Form`, `Input`, `Textarea`, `Select`, `Calendar`, `Popover`, `Toast/Sonner`, `Skeleton`, `Alert`, `Progress`, `Avatar`, `DropdownMenu`.
- **Domain Components (`src/components/shared/` & `src/features/*/components/`):**
  - `CurrencyDisplay` (tabular `৳` formatting)
  - `VerificationBadge` (`Verified`, `Pending`, `Rejected`, `Pro`)
  - `LocationSelector` (cascading BD Division → District picker)
  - `QuotaUsageMeter` (progress bar + `"Upgrade"` CTA)
  - `BidComparisonTable` (sticky header comparison across bids)
  - `EscrowMilestoneStepper` & `MilestoneScheduleList` (`PayMilestoneDialog`, `MilestoneCard`, `ReleaseRequestDialog`, `ApproveReleaseDialog`, `ReleaseCountdown`, `SandboxPayoutBanner`, `ContactsUnlockedNotice` — sequential 30/40/30 funding & release workflow CTAs)
  - `EventCompletionPanel` & `CompletionConditionsList` (6-condition checklist + Track 1 final release approval for completion)
  - `LedgerTotalsCards`, `LedgerTable`, `ReceiptView` (`/host/payments`, `/company/payments`, `/vendor/payments`, and plain-HTML print-styled `/payments/receipt/[paymentId]`, incl. S11c Refunds sections, `Refund Advice`, and `Cancellation Retention Payout Advice`)
  - `CancellationDialog`, `RefundTierTable`, `CancellationOutcomeCard`, `RefundStatusBadge`, `StrikeWarning` (S11c preview-first cancellation workflow with `PREVIEW_CHANGED` reload, cascade list, sandbox refund banner, and strike warning)
  - `PaymentStatusPanel` / `PaymentResultView` (`/payments/result` polling & manual reconcile UX, late-conflict refund notice)
  - `SubscriptionCheckoutPanel` (`/settings/subscription` Monthly/Annual toggle, SSLCommerz/bKash buttons, payment history table)
  - `VendorCalendarGrid` (color-coded `available` / `tentative` / `booked` / `blocked`)
  - `ImageUploaderWebP` (browser resize/compress + progress indicator)
- **Empty, Loading & Error States:**
  - *Loading:* Every route includes `loading.tsx` using `Skeleton` placeholders matching the final card/table layout (zero blank screens).
  - *Empty:* Every list shows an illustrated icon, plain-language explanation, and single primary CTA (e.g., `"No bids yet — invite 3 verified Dhaka agencies"`).
  - *Error:* Route `error.tsx` boundaries display friendly retry actions without exposing stack traces; inline form errors highlight exact fields returned in `ActionResult.error.fieldErrors`.
- **Mobile-First & Accessibility (WCAG 2.1 AA):**
  - Design for `360px` viewport first; tables collapse into stacked cards on `< 768px`.
  - Minimum `44×44px` tap targets on mobile buttons/nav tabs; `4.5:1` text contrast; visible `focus-visible` rings; `aria-live="polite"` on toast notifications and unread counters.
