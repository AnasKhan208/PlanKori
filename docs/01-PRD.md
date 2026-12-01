# 01 — Product Requirements Document (PRD): PlanKori

> **Document Status:** Canonical MVP Planning Baseline  
> **Project:** PlanKori (`PlanKori.com` / Bangladesh Event Management Marketplace)  
> **Currency & Locale:** BDT (`৳`), Bangladesh (`Asia/Dhaka`, UTC+6), English (`en`) primary UI with Bangla (`bn`) i18n architecture  
> **Target Infrastructure Cost:** \$0/month on free tiers (Vercel Hobby, Supabase Free, Resend Free, SSLCommerz/bKash Sandbox)

---

## 1. Executive Vision

**PlanKori** ("Let's Plan") is a three-sided B2B2C event management marketplace built specifically for Bangladesh. It connects **Host Users** (individuals, families, and corporate organizers) with verified **Event Management Companies**, and empowers those companies to source, negotiate, and book verified **Vendors / Service Providers** (catering, venue, stage & floral decoration, photography/cinematography, sound/lighting, transport) through a single structured workflow—backed by milestone-based escrow protection, real-time contextual chat, and transparent two-way ratings.

By replacing informal Facebook group inquiries, fragmented WhatsApp threads, and risky cash advances with verifiable credentials, competitive bidding, structured RFQs, and escrow-protected milestones, PlanKori brings predictability, price transparency, and accountability to Bangladesh's booming wedding, social, and corporate event ecosystem.

---

## 2. Problem Statement

Bangladesh's event industry—spanning *Biye*, *Gaye Holud*, *Akht*, *Bou Bhat*, corporate AGMs, product launches, university concerts, and family milestones—suffers from severe coordination and trust gaps across all three market sides:

1. **For Host Users (Clients):**
   - Finding trustworthy event management companies relies on word-of-mouth or unverified social media pages with curated photos and no verified review history.
   - Comparing proposals is difficult because companies send inconsistent PDFs, voice notes, or lump-sum quotes without line-item clarity.
   - Paying 30%–50% cash advances via personal bKash or bank transfer carries high risk of no-shows, hidden surcharges, or sudden quality downgrades on event day.
2. **For Event Management Companies:**
   - Lead acquisition relies heavily on expensive social media ads and repetitive cold inquiries from non-serious browsers with unrealistic budgets.
   - Managing sub-vendors (caterers, decorators, sound engineers, transport) across 15+ WhatsApp chats per event causes missed specifications, double-booked dates, and margin erosion.
3. **For Service Vendors:**
   - Independent caterers, decorators, photographers, and fleet operators lack structured digital storefronts, clear date-availability calendars, and reliable B2B lead pipelines from active event companies.
   - Vendors frequently suffer delayed post-event settlements from intermediaries.

---

## 3. Platform Goals

### 3.1 Product & Business Goals
- **Trust & Verification First:** Require NID and/or Trade License verification (`verification_status = 'verified'`) before any Event Management Company can submit bids or any Vendor can accept bookings.
- **Structured Two-Tier Marketplace Flow:**
  - **Tier 1 (Host ↔ Company):** Host posts an event → verified companies submit competitive bids (or respond to direct invitations) → Host compares bids side-by-side and awards one company.
  - **Tier 2 (Company ↔ Vendor):** Awarded company sends structured RFQs to vendors → vendors return itemized quotations → digital counter-offer negotiation → confirmed booking with auto-locked vendor availability.
- **Escrow & Milestone Accountability:** Eliminate advance-payment anxiety via two-track milestone escrow (`advance`, `milestone`, `final`) processed through Bangladesh's local payment rails (SSLCommerz and bKash).
- **Sustainable Monetization:** Hybrid SaaS subscription plans (Free/Basic/Premium for Companies and Vendors; Free core + optional tiers for Hosts) paired with a low, tier-discounted commission (5.00% / 3.00% / 1.50%) on completed escrow settlements.

### 3.2 Engineering & Student Capstone Goals
- **Zero-Dollar Hosting Operation:** Architect the entire MVP to run cleanly within Vercel Hobby, Supabase Free, and Resend Free limits without paid Redis, paid SMS gateways, or always-on background servers.
- **AI-Agent-Ready Slice Execution:** Structure all requirements, schemas, RLS policies, and vertical slices (`S1`–`S14`) so a software engineering student collaborating with an AI coding agent can implement, test, and ship one complete slice per session.
- **Bilingual Readiness:** Architect all UI copy with `next-intl` message catalogs (`en.json` and `bn.json`) and Bangla-friendly typography (`Hind Siliguri`) from Slice 1.

---

## 4. Target Users & Personas

### 4.1 Role 1 — Host User (`host`)
**Persona: Farhana Rahman (31), Senior Bank Officer, Dhanmondi, Dhaka**
- **Context:** Planning her younger sister's *Gaye Holud* (250 guests) and *Biye Reception* (450 guests) in Dhaka with a combined budget of `৳ 9,50,000`. She works 9–6 and cannot visit 12 offices in Banani or Mirpur.
- **Pain Points:** Event planners on Facebook refuse to quote realistic ranges without phone calls, and her family worries about handing `৳ 3,00,000` upfront to an unverified agency.
- **Goals on PlanKori:** Post one clear event brief with inspiration photos, invite 3 shortlisted Dhaka agencies plus receive open bids, compare line-item packages side-by-side, pay milestones into escrow, and monitor event prep checklists from her phone.

### 4.2 Role 2 — Event Management Company (`company`)
**Persona: Tanvir Ahmed (36), Founder of "Utsab Architects BD", Banani, Dhaka**
- **Context:** Leads a 9-person full-service event agency executing 25–35 weddings and corporate conferences annually across Dhaka, Gazipur, and Sylhet.
- **Pain Points:** Spends `৳ 40,000/month` boosting Facebook posts to get low-intent inquiries; loses track of vendor quotes across spreadsheets and WhatsApp during peak November–February wedding season.
- **Goals on PlanKori:** Browse verified Host briefs matching their budget tier, submit polished bids with timeline breakdowns, issue standardized RFQs to reliable Chattogram/Dhaka caterers and decorators, lock vendor dates, and build verified portfolio ratings.

### 4.3 Role 3 — Vendor / Service Provider (`vendor`)
**Persona: Rafiqul Islam (42), Proprietor of "Nawab Catering & Shahi Decor", GEC Circle, Chattogram**
- **Context:** Owns a reputable catering kitchen (capacity 1,500 plates/day) and floral stage unit serving Chattogram and Cox's Bazar.
- **Pain Points:** Relies on personal phone contacts with agencies; experiences last-minute verbal cancellations without compensation and struggles to showcase package tiers clearly.
- **Goals on PlanKori:** Publish transparent per-plate and per-event packages (`pricing_unit`), maintain a live availability calendar so companies don't ask for already-booked dates, reply quickly to RFQs with itemized quotations, and receive assured milestone releases.

### 4.4 Role 4 — Platform Admin (`admin`)
**Persona: Nusrat Jahan (27), Trust & Operations Lead, PlanKori**
- **Context:** Oversees marketplace safety, KYC document verification, subscription adjustments, and payment dispute mediation.
- **Pain Points:** Fake accounts submitting spam bids, off-platform contact sharing before contract award, and stalled milestone disputes needing neutral evidence review.
- **Goals on PlanKori:** Review NID/Trade License uploads in a single verification queue, resolve disputes by reviewing chat logs and delivery evidence, inspect audit logs, and track marketplace GMV and conversion health.

---

## 5. Scope: MVP vs. Post-MVP Roadmap

| Module / Capability | MVP Scope (Slices S1–S14, Zero-Cost) | Post-MVP (Phase 2 / Phase 3) |
| :--- | :--- | :--- |
| **Authentication & Locale** | Email + password auth (Supabase Auth + Resend SMTP), role selection (`host`, `company`, `vendor`), English UI with `bn` i18n keys & toggle | Phone-number OTP login (requires paid BD SMS gateway), Google OAuth social login |
| **Profiles & KYC Verification** | Role profiles, portfolio image uploads (WebP compressed), NID / Trade License / TIN upload, Admin manual approval queue | Automated NID verification via Porichoy API, multi-seat team sub-accounts for large agencies |
| **Events & Bidding** | Host event creation with attachments, public & invite-only briefs, direct company invites, structured bids, side-by-side comparison, 1-winner award | AI budget & guest-count estimator, multi-day sub-event bundling wizard |
| **Vendor Directory & RFQs** | Public searchable directory, service packages (`per_plate`, `per_event`, etc.), date availability calendar, Company→Vendor RFQs, itemized quotations & counter-offer negotiation | Instant "Book Now" fixed-price micro-services without RFQ, automated vendor route/logistics matching |
| **Bookings & Execution** | Confirmed vendor bookings, automatic date lock on `vendor_availability`, shared Host/Company/Vendor checklist (`event_tasks`) | Live GPS check-in on event venue, downloadable PDF run-of-show & tax invoices |
| **Chat & Notifications** | Context-scoped Realtime chat (`host_company`, `company_vendor`, `dispute_mediation`), pre-award phone/email redaction, in-app bell + key Resend emails | Web push notifications (FCM), WhatsApp Business API notifications |
| **Monetization & Escrow** | Free/Basic/Premium plans for Host, Company, Vendor; server-enforced monthly quotas; SSLCommerz & bKash Sandbox checkout; 2-track milestone escrow state tracking | Live SSLCommerz/bKash merchant payout APIs, automated split disbursements to vendor bKash merchant wallets |
| **Reviews, Disputes & Admin** | Two-way 5-star reviews with sub-ratings, formal dispute filing with evidence upload, Admin mediation (`refund_payer`, `release_payee`, `split`), audit logs | Automated fraud anomaly detection, SLA escalation timers with SMS alerts |

---

## 6. Success Metrics (MVP Targets — First 6 Months Post-Launch)

| Metric Category | Metric Name | MVP Target | Measurement Source |
| :--- | :--- | :--- | :--- |
| **North Star** | Completed Milestone-Escrow Events & Bookings / Month | ≥ 25 completed transactions/month by Month 6 | `events.status = 'completed'`, `bookings.status = 'completed'` |
| **Marketplace Liquidity** | % of Published Events Receiving ≥ 3 Verified Bids within 72h | ≥ 70% | `events` + `bids` timestamps |
| **B2B Efficiency** | Median RFQ-to-Quotation Response Time | ≤ 24 hours | `rfqs.created_at` → `quotations.created_at` |
| **Conversion** | Host Event Award Rate (Published → Awarded) | ≥ 45% | `events.status` funnel |
| **Trust & Safety** | Verified Provider Turnaround Time (Pending → Verified) | ≤ 24 hours | `verification_documents.reviewed_at` |
| **Dispute Health** | Post-Booking Dispute Rate | < 3.0% of confirmed bookings/events | `disputes` / (`awarded events` + `bookings`) |
| **Monetization** | Paid Subscription Conversion (Company + Vendor) | ≥ 12% of verified providers on Basic/Premium | `subscriptions` active paid rows |
| **Cost Constraint** | Monthly Cloud Infrastructure & Tooling Spend | **\$0.00 / month** | Vercel Hobby + Supabase Free + Resend Free usage meters |

---

## 7. Key Assumptions

1. **One Account = One Role (MVP):** A single email/login maps to exactly one `profiles.role` (`host`, `company`, or `vendor`). A user who acts as both an agency and a vendor registers two separate accounts with separate emails.
2. **Client-Side Image Compression:** All avatars, portfolio photos, and attachments are resized/compressed to WebP (`≤ 1 MB`–`2 MB`) in the browser before upload so Supabase Free's `1 GB` storage and `5 GB` monthly egress stay well under limits.
3. **Sandbox Payments First:** MVP integrates SSLCommerz Sandbox and bKash Tokenized Checkout Sandbox. Real money disbursement to bank/MFS accounts is modeled in `escrow_milestones` (`approved_for_release` → `released`) and triggered manually by Admin or live payout APIs only after obtaining a registered Trade License and merchant agreements.
4. **Checkout-Driven Subscriptions:** Local Bangladeshi gateways (SSLCommerz / bKash Sandbox) do not universally support frictionless auto-debit on all debit/MFS accounts on free sandbox tiers; therefore, renewals use pre-expiry reminders + one-click renewal checkout + a 3-day grace period.
5. **Email Auth Without Paid SMS OTP:** Phone numbers are collected as profile metadata (validated against Bangladesh `01[3-9]\d{8}` format) for post-award contact, while login/verification uses Email + Password via Supabase Auth + Resend SMTP to preserve \$0 cost.

---

## 8. Risk Register

| Risk ID | Risk Description | Likelihood | Impact | Mitigation Strategy |
| :--- | :--- | :---: | :---: | :--- |
| **RSK-01** | **Off-Platform Circumvention:** Hosts and Companies (or Companies and Vendors) exchange phone numbers in bids/RFQs/chat to bypass escrow & commission. | High | High | Regex redaction of Bangladeshi phone numbers (`01[3-9]...`), emails, and social handles in pre-award bids, RFQs, and pre-award chat messages; contact details unlock only after award/advance funding. |
| **RSK-02** | **Bangladesh Bank Escrow & Payment Licensing:** Holding third-party funds in production requires PSO/PSP compliance or an authorized Payment Aggregator split-settlement agreement. | Medium | Critical | Build against Sandbox in MVP; structure production launch with SSLCommerz/bKash partner split-settlement or marketplace-facilitated milestone disbursement rather than an unregulated stored-value wallet. |
| **RSK-03** | **Free-Tier Ceilings & Supabase 7-Day Pause:** Supabase Free pauses projects after 7 days of inactivity; Vercel Hobby caps cron to 1/day and function duration to 10s. | High | Medium | Daily Vercel cron hits `/api/cron/daily-maintenance` (keeps DB active + processes expirations); strict Realtime channel teardown; short Server Actions; aggressive image compression. |
| **RSK-04** | **Vercel Hobby Commercial Restriction:** Vercel Hobby Terms prohibit commercial revenue-generating production sites. | High | Medium | Use Vercel Hobby strictly for student capstone, UAT, and sandbox demo (`\$0`); upgrade to Vercel Pro (`\$20/mo`) or self-host Docker/Coolify before accepting live commercial BDT payments. |
| **RSK-05** | **Cold-Start Chicken-and-Egg:** Hosts won't post events without verified companies; companies won't join without active hosts. | Medium | High | Launch city-first (Dhaka & Chattogram), seed 15–20 realistic sample providers during demo, and offer Host Basic free during launch promo + Company Free 3 bids/mo. |
| **RSK-06** | **Vendor Double-Booking Across Offline & Platform Channels:** Vendor accepts an offline wedding and forgets to block PlanKori availability. | Medium | High | Automated booking confirmation locks `vendor_availability`; vendor must explicitly confirm or decline within 72h; cancellation strikes affect search ranking. |

---

## 9. Out of Scope (Explicit Exclusions for MVP)

- Native iOS / Android mobile apps (PWA / responsive mobile-first web app covers mobile users).
- Automated Bangladesh Bank EFTN / BEFTN / bKash Disbursement API payouts without admin sign-off.
- Paid SMS OTP / bulk SMS marketing campaigns.
- Real-time audio/video calling inside the browser.
- Automated multi-currency FX conversion (BDT only).
- Multi-branch / multi-employee RBAC sub-accounts inside one Company or Vendor entity.
- Public open-market guest ticketing / RSVP seat-selling for concerts.
