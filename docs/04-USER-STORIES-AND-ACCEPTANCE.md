# 04 — User Stories and Acceptance Criteria

> **Document Status:** Canonical Acceptance Baseline  
> **Coverage:** Covers all `Must`-priority requirements from `03-FUNCTIONAL-REQUIREMENTS.md` using `Given / When / Then` acceptance criteria.

---

## 1. Visitor (`visitor`)

### US-VIS-01: Role-Specific Registration & Email Verification (`FR-AUTH-001`, `FR-AUTH-002`)
**As a** visitor in Bangladesh,  
**I want to** sign up as a Host, Event Management Company, or Vendor using my email and password,  
**So that** I get the right workspace and dashboard for my role.

- **AC-1 (Successful Signup):** Given I am on `/register`, when I enter a valid email, strong password (8+ chars with uppercase, lowercase, and number), full name, and select `company`, and submit, then an `auth.users` row is created, `profiles.role = 'company'`, `company_free` subscription is initialized (`companies` 1:1 stub added in `S2`), and either a verification email prompt (`Confirm email = ON`) or a `"Go to login"` prompt (`Confirm email = OFF`) is displayed.
- **AC-2 (Admin Self-Registration Blocked):** Given a tampered signup payload sends `role: 'admin'`, when the server processes registration, then it rejects or defaults/errors with `INVALID_ROLE` and never assigns `admin`.
- **AC-3 (Unverified Email Gate):** Given I registered but have not clicked the confirmation link, when I attempt to sign in, then login is blocked with a prompt to verify my email (plus a "Resend verification email" option).

### US-VIS-02: Browse Public Verified Company & Vendor Directories (`FR-PROF-006`, `FR-SRCH-002`, `FR-SRCH-003`)
**As a** visitor,  
**I want to** search verified companies and vendors by division, category, price, and date,  
**So that** I can evaluate PlanKori providers before signing up.

- **AC-1 (Verified Only):** Given unverified or suspended vendors exist in the database, when I browse `/vendors`, then only `vendors` with `verification_status = 'verified'` and active services within their plan cap appear.
- **AC-2 (Geographic & Date Filter):** Given I filter `/vendors?division=Dhaka&category=catering&date=2027-01-15`, when results render, then vendors whose `vendor_availability` is `booked` or `blocked` on `2027-01-15` are excluded.

---

## 2. Host User (`host`)

### US-HST-01: Create, Attach Media, and Publish Event Brief (`FR-EVT-001`, `FR-EVT-002`, `FR-EVT-003`)
**As a** Host User,  
**I want to** post my event requirements with budget range, guest count, and inspiration files,  
**So that** qualified event management companies can bid on it.

- **AC-1 (Save Draft & Publish):** Given I am signed in as `host` with remaining monthly event quota, when I fill category (`Biye / Wedding`), title, Dhaka/Dhanmondi location, `guest_count = 400`, `budget_min = 600000`, `budget_max = 900000`, `event_date` 60 days ahead, `bidding_deadline` 30 days ahead, attach 2 WebP moodboards, and click **Publish Event**, then `events.status` becomes `'published'` and `subscription_usage.events_posted_count` increments by `1`.
- **AC-2 (Validation Guard):** Given `budget_max < budget_min` or `bidding_deadline >= event_date`, when I submit, then the Server Action returns field validation errors and keeps the event in `'draft'`.
- **AC-3 (Quota Exceeded):** Given I am on `host_free` and already published 2 events this calendar month, when I try to publish a 3rd event, then the server returns `QUOTA_EXCEEDED` and shows an upgrade prompt to `host_basic`.

### US-HST-02: Directly Invite Verified Companies (`FR-EVT-005`)
**As a** Host User,  
**I want to** invite shortlisted verified companies directly to my published event,  
**So that** my preferred agencies see my brief immediately.

- **AC-1 (Invite Within Plan Limit):** Given I have a `'published'` event and am on `host_free` (limit 3 invites/event), when I invite a verified company, then an `event_invitations` row is created (`status = 'pending'`) and the company receives an in-app + email notification.
- **AC-2 (Limit & Unverified Guard):** Given I already sent 3 invites on `host_free`, when I try to invite a 4th company (or an unverified company), then the Server Action rejects with `INVITE_LIMIT_REACHED` or `TARGET_NOT_VERIFIED`.

### US-HST-03: Compare Bids Side-by-Side & Award One Winner (`FR-BID-005`, `FR-BID-006`, `FR-BID-007`)
**As a** Host User,  
**I want to** compare submitted bids side-by-side, shortlist favorites, and award one winning company,  
**So that** my event moves into structured execution.

- **AC-1 (Shortlist & Private Notes):** Given my event has 4 `'submitted'` bids, when I shortlist 2 bids and save private `host_notes`, then those companies receive a `'bid_shortlisted'` notification and a `host_company` chat opens, while `host_notes` remains invisible to companies.
- **AC-2 (Atomic Award):** Given I click **Award Event** on Company A's bid (`৳ 7,50,000`), when confirmed, then atomically: Bid A becomes `'accepted'`, the other 3 bids become `'rejected'`, `events.status` becomes `'awarded'`, `winning_bid_id` and `awarded_company_id` are set, and 3 `host_to_company` `escrow_milestones` (`30% = ৳ 2,25,000`, `40% = ৳ 3,00,000`, `30% = ৳ 2,25,000`) are generated.

### US-HST-04: Fund Advance Milestone via Sandbox & Approve Release (`FR-PAY-002`, `FR-PAY-004`, `FR-PAY-006`)
**As a** Host User,  
**I want to** pay escrow milestones via SSLCommerz or bKash and release them upon verified progress,  
**So that** my money is protected until deliverables are met.

- **AC-1 (Escrow Funding):** Given an `'awarded'` event has a `'pending'` Advance milestone (`৳ 2,25,000`), when I complete SSLCommerz Sandbox checkout and the IPN verifies `VALID` + exact BDT amount, then `payments.status` updates to `'succeeded'`, the milestone transitions to `'funded'`, and `events.status` transitions to `'in_progress'`.
- **AC-2 (Release Approval):** Given the company requested release (`'release_requested'`), when I click **Approve Release**, then the milestone moves to `'approved_for_release'` → `'released'` (sandbox settlement logged) with `commission_amount` and `net_payout_amount` persisted.

### US-HST-05: Track Event Checklist & Submit Two-Way Review (`FR-BKG-005`, `FR-REV-001`)
**As a** Host User,  
**I want to** monitor host-visible execution tasks and rate the event company after completion,  
**So that** I have peace of mind before event day and help future hosts.

- **AC-1 (Read-Only Progress):** Given the company adds 8 checklist tasks (6 with `is_visible_to_host = true`, 2 internal), when I view `/host/events/[id]`, then I see progress over the 6 host-visible tasks and never see internal company-vendor margins.
- **AC-2 (Post-Completion Review):** Given `events.status = 'completed'`, when I submit a 5-star review for the awarded company, then `reviews` saves it and `companies.avg_rating` and `review_count` recalculate automatically.

---

## 3. Event Management Company (`company`)

### US-CMP-01: Upload Verification KYC Documents (`FR-PROF-004`, `FR-PROF-005`)
**As an** Event Management Company,  
**I want to** submit my NID and Trade License documents,  
**So that** Admin verifies my agency and unlocks bidding.

- **AC-1 (Upload & Status Update):** Given my company has `verification_status = 'unsubmitted'`, when I upload `nid_front`, `nid_back`, and `trade_license` (PDF/JPEG ≤ 5 MB) to `verification-docs` and click **Submit for Review**, then `companies.verification_status` updates to `'pending'` and Admin sees my item in the queue.
- **AC-2 (Unverified Bid Block):** Given my `verification_status` is `'pending'` or `'rejected'`, when I try to submit a bid on any event, then the Server Action returns `VERIFICATION_REQUIRED` and RLS rejects direct inserts.

### US-CMP-02: Browse Open Jobs & Submit Structured Bid (`FR-BID-001`, `FR-BID-002`, `FR-SUB-005`)
**As a** verified Event Management Company,  
**I want to** filter published events and submit a structured bid with package line items,  
**So that** I can win profitable event contracts.

- **AC-1 (Competitive Isolation):** Given Event X already has 3 bids from competitors, when I view Event X on `/company/jobs/[id]`, then I cannot see competitors' bid prices or cover letters.
- **AC-2 (Quota-Gated Bid Submission):** Given I am verified on `company_free` (`bids_submitted_count = 1 < 3`), when I submit a valid bid (`৳ 7,50,000`) before `bidding_deadline`, then `bids` stores my row (`status = 'submitted'`), `bids_submitted_count` becomes `2`, and the Host receives a `'bid_received'` notification.
- **AC-3 (Duplicate Bid Blocked):** Given I already have an active bid on Event X, when I try to submit a second bid row, then the unique constraint `(event_id, company_id)` rejects it.

### US-CMP-03: Search Vendors & Send Structured RFQs (`FR-VND-004`, `FR-RFQ-001`, `FR-RFQ-005`)
**As a** winning Event Management Company,  
**I want to** search available vendors and send RFQs, negotiate quotes, and confirm bookings,  
**So that** I lock in reliable caterers, decorators, and AV teams for the Host's event.

- **AC-1 (Send RFQ with Quota Check):** Given my agency won Event X (`awarded` / `in_progress`) and has monthly RFQ quota remaining, when I send an RFQ to an available Catering vendor for `2027-01-20`, then `rfqs` saves with `status = 'sent'`, `rfqs_sent_count` increments, and the vendor is notified.
- **AC-2 (Counter-Offer & Accept):** Given the vendor submits a quotation for `৳ 3,20,000`, when I send a counter-offer of `৳ 2,95,000` (`countered_by_company`) and the vendor revises to `৳ 3,00,000` (`revised_by_vendor`), and I click **Accept Quotation**, then atomically `bookings` is created (`pending_advance`), 3 `company_to_vendor` `escrow_milestones` are created, and a `company_vendor` chat thread opens.

### US-CMP-04: Manage Execution Checklist & Fund Vendor Milestones (`FR-BKG-004`, `FR-PAY-002`)
**As an** Event Management Company,  
**I want to** fund vendor advance milestones and track execution tasks,  
**So that** vendor dates lock and event day runs smoothly.

- **AC-1 (Vendor Advance Payment):** Given a booking is `'pending_advance'`, when I fund the 30% Advance milestone via bKash Sandbox, then the milestone becomes `'funded'`, `bookings.status` becomes `'confirmed'`, and `vendor_availability` for `service_date` locks as `'booked'`.
- **AC-2 (Checklist Management):** Given I create a task `"Stage Floral Rigging Complete"` linked to the Decor booking with `is_visible_to_host = true`, when marked `'done'`, then both I and the Host see updated completion percentage.

---

## 4. Vendor / Service Provider (`vendor`)

### US-VND-01: Create Service Packages & Manage Availability Calendar (`FR-VND-001`, `FR-VND-002`, `FR-VND-003`)
**As a** verified Vendor,  
**I want to** publish service packages with BDT pricing units and keep my availability calendar accurate,  
**So that** companies only send RFQs for dates I can actually serve.

- **AC-1 (Plan Service Cap):** Given I am on `vendor_free` (max 2 active services) and already have 2 active services, when I try to activate a 3rd service, then the server returns `SERVICE_LIMIT_REACHED`.
- **AC-2 (Booked Date Protection):** Given `2027-01-20` is `'booked'` due to a confirmed booking, when I try to change that date back to `'available'` manually in the calendar UI, then the server rejects the change until the booking is cancelled or completed.

### US-VND-02: Respond to RFQs & Negotiate Quotations (`FR-RFQ-003`, `FR-RFQ-004`, `FR-RFQ-005`)
**As a** Vendor,  
**I want to** submit itemized quotations for incoming RFQs and respond to counter-offers,  
**So that** I convert B2B event inquiries into guaranteed bookings.

- **AC-1 (Submit Quotation):** Given I received a `'sent'` RFQ and have quotation quota remaining, when I enter `quoted_amount = 320000`, line items, inclusions/exclusions, and `valid_until`, then `quotations` is inserted (`submitted`), `rfqs.status` becomes `'quoted'`, and `quotations_submitted_count` increments.
- **AC-2 (Pre-Booking Contact Redaction):** Given the RFQ is not yet accepted into a booking, when I include `"Call me on 01711223344"` in chat or quotation exclusions, then the server redacts the phone number (`[REDACTED CONTACT]`) and flags `is_redacted = true`.

### US-VND-03: Deliver Service & Request Milestone Release (`FR-BKG-002`, `FR-PAY-005`)
**As a** Vendor,  
**I want to** update booking delivery status and request escrow release after service delivery,  
**So that** I receive timely BDT payouts minus agreed platform commission.

- **AC-1 (Delivery Progression):** Given a booking is `'confirmed'`, when I mark it `'in_delivery'` and then `'delivered'` with delivery notes, then the Company is notified to verify and approve the final milestone.
- **AC-2 (Request Release):** Given the Final milestone is `'funded'`, when I click **Request Release**, then status moves to `'release_requested'` and the 72-hour auto-approval clock starts.

---

## 5. Platform Admin (`admin`)

### US-ADM-01: Review KYC Documents & Approve/Reject Providers (`FR-ADM-001`, `FR-ADM-002`)
**As an** Admin,  
**I want to** inspect uploaded NID/Trade License scans and approve or reject provider verification requests,  
**So that** only legitimate Bangladeshi agencies and vendors transact on PlanKori.

- **AC-1 (Approve Verification):** Given a Company has `verification_status = 'pending'`, when I open its verification record, view signed URLs of its documents, and click **Approve**, then `companies.verification_status` updates to `'verified'`, `verified_at` and `verified_by` are recorded, an `audit_logs` entry is written, and the company receives a verification email.
- **AC-2 (Reject with Reason):** Given an image is blurry, when I click **Reject** without entering a reason, the form blocks submission; when I provide `"Trade license expired in 2024"`, status becomes `'rejected'` with `rejection_reason` visible to the company.

### US-ADM-02: Mediate Disputes & Split or Release Escrow (`FR-DISP-004`, `FR-ADM-003`)
**As an** Admin,  
**I want to** review evidence, chat history, and milestone amounts to resolve disputes fairly,  
**So that** both Hosts/Companies and Providers trust PlanKori's escrow protection.

- **AC-1 (Split Escrow Resolution):** Given a `'funded'` milestone of `৳ 1,00,000` is `'disputed'`, when I assign myself, review both sides' evidence and `dispute_mediation` chat, and submit `resolved_split` with `payer_refund_amount = 40000` and `payee_release_amount = 60000`, then the server validates `40000 + 60000 = 100000`, updates `disputes.status = 'resolved_split'`, records commission on the released portion, updates milestone state, writes an `audit_logs` row, and notifies both parties.
