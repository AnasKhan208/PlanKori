# 13 — Testing, QA Plan & Bangladeshi Seed Data

> **Document Status:** Canonical Quality Assurance & Seeding Plan  
> **Cost Constraint:** 100% free open-source tooling (Vitest + React Testing Library + Supabase Local CLI + Playwright).

---

## 1. Testing Strategy (3-Layer Pyramid)

| Layer | Tooling | Scope & Purpose | Execution Cadence |
| :--- | :--- | :--- | :--- |
| **1. Unit Tests** | `Vitest` + `@testing-library/react` | Zod validation schemas, BDT currency/commission math (`30/40/30`), state-transition guards, BD phone redaction regex, pro-rata upgrade calculation. | Fast (`< 5s`); run on every slice edit. |
| **2. Integration & RLS Tests** | Hosted Supabase SQL Editor (`docs/sql/tests/*.sql`) | Multi-role PostgreSQL RLS & trigger verification scripts (e.g., `s1-verify.sql` testing `handle_new_auth_user()`, role whitelist, `profiles` isolation, column-guard triggers, and revoked `SECURITY DEFINER` privileges without requiring local Docker). | Run in Supabase SQL Editor at end of every slice modifying SQL or RLS. |
| **3. End-to-End (E2E) Tests** | `Playwright` (Chromium Desktop + Pixel 5 `393x851` Mobile) | Critical golden flows against local Next.js + local Supabase + mock gateway endpoints. | Run after `S5`, `S8`, `S11`, and full regression in `S14`. |

---

## 2. What to Test Per Slice (`S1`–`S14`)

| Slice | Unit Checks | RLS & Server Integration Checks | E2E / Manual UI Focus |
| :--- | :--- | :--- | :--- |
| **S1** Setup + Auth | Password & registration Zod schema; role whitelist rejects `'admin'`; `getDashboardPathForRole`; safe redirect helper; `en`/`bn` key parity | `docs/sql/tests/s1-verify.sql` verifies signup trigger (`profiles` + `free` plan), `profiles` SELECT isolation, column-guard trigger, and revoked `check_rate_limit` privileges | Register (`Confirm email` ON/OFF) → login → cross-role redirect → toggle `EN/বাংলা` |
| **S2** Profiles + KYC | BD phone regex (`01[3-9]...`), slug sanitizer, 5 MB file check | Company/Vendor cannot self-set `verification_status = 'verified'`; other users cannot read `verification-docs` | Upload KYC doc → verify banner state → Admin approve test |
| **S3** Host Events | Date rules (`bidding_deadline < event_date`), `budget_max >= budget_min` | Host B cannot update/delete Host A's event; Host Free blocked on 3rd publish | Mobile `360px` event creation + attachment upload |
| **S4** Company Jobs & Bids | Bid schema (`proposed_amount > 0`), contact redaction | Unverified company blocked from bidding; Company B `SELECT bids` returns 0 competitor rows | Company filters Dhaka events → submits structured bid |
| **S5** Comparison & Award | 30/40/30 milestone split & commission rounding | Non-host cannot award; awarding atomically rejects other bids & locks event | Side-by-side comparison → invite → award event |
| **S6** Vendor Directory & Services | Service cap check, `pricing_unit` validation | `vendor_free` blocked activating 3rd service; `booked` date cannot be freed manually | Directory filter by division + category + available date |
| **S7** RFQ & Negotiation | Max 5 negotiation round limit, line-item total match | Unrelated vendor cannot read RFQ; accepting quote creates `bookings` + 3 milestones | Company sends RFQ → Vendor quotes → 1 counter-offer → Accept |
| **S8** Bookings & Checklist | Task status transitions, booking state guard | `vendor_availability` flips to `'booked'` on confirm; Host only sees `is_visible_to_host = true` | Company builds checklist → Vendor marks `delivered` |
| **S9** Chat & Notifications | BD phone/email redaction (`017...`, `+88018...`, email) | Non-participant cannot `SELECT`/`INSERT` messages; locked thread rejects messages | Two-browser Realtime chat delivery + unread badge reset |
| **S10** Subscriptions & Gating | Pro-rata Basic→Premium BDT calculation | Concurrent bid calls respect `consume_monthly_quota` limit without overshooting | Free quota exhausted → Upgrade CTA → Analytics paywall check |
| **S11** Payments & Escrow | SSLCommerz `verify_sign` check, exact BDT match | Duplicate `gateway_trx_id` IPN returns 200 idempotently without double-funding | Sandbox checkout redirect → IPN mock → milestone `funded` → `released` |
| **S12** Reviews & Disputes | Rating bounds `1..5`, split sum `refund + release == gross` | Cannot review before `completed`; duplicate review blocked; dispute freezes milestone | Post-completion 2-way reviews + dispute filing with evidence |
| **S13** Admin Panel | Audit log payload formatting | Non-admin gets `FORBIDDEN` on `/admin/*` & admin actions | Admin approves KYC, resolves split dispute, inspects audit log |
| **S14** Analytics & Cron | Cron expiration date math (`Asia/Dhaka`) | Cron rejects requests missing valid `CRON_SECRET` | Full Playwright golden path (Host→Company→Vendor→Escrow→Review) |

---

## 3. Manual QA Checklist Template (Copy Per Slice)

- [ ] **Build & Types:** `pnpm typecheck` and `pnpm lint` pass with 0 errors.
- [ ] **Migrations & RLS:** Slice migration in `supabase/migrations/` and SQL verification script in `docs/sql/tests/` execute cleanly in the Hosted Supabase SQL Editor (`PASS` on all checks).
- [ ] **Desktop (1280×800) & Mobile (360×780):** Zero horizontal overflow, readable BDT formatting (`৳`), bottom nav unobstructed.
- [ ] **Negative Security Check:** Tested cross-role access (e.g., Host URL opened as Vendor) and direct invalid payload submission.
- [ ] **i18n Check:** Switched to `বাংলা` (`bn`) — zero raw translation keys (`events.title`) visible, fonts render cleanly.
- [ ] **Free-Tier Hygiene:** No unclosed Realtime subscriptions left open outside chat route; uploaded images compressed `< 500 KB`.
- [ ] **Console Clean:** Zero uncaught runtime errors or 500 server logs in terminal/browser devtools.

---

## 4. Realistic Bangladeshi Seed Data Plan (`supabase/seed.sql`)

### 4.1 Seeded Test Accounts (Local Dev Only — Password: `PlanKori@2026!`)
| Role | Email | Persona / Entity Name | Division / District | Plan & Verification |
| :--- | :--- | :--- | :--- | :--- |
| `admin` | `admin@plankori.test` | Nusrat Jahan (Platform Admin) | Dhaka / Dhaka | Admin |
| `host` | `host.dhaka@plankori.test` | Farhana Rahman | Dhaka / Dhaka (Dhanmondi) | `host_free` |
| `host` | `host.corp@plankori.test` | Grameen Tech Events Team | Chattogram / Chattogram | `host_premium` |
| `company` | `company.utsab@plankori.test` | Utsab Architects BD | Dhaka / Dhaka (Banani) | `company_basic`, `verified` |
| `company` | `company.shonar@plankori.test` | Shonar Bangla Events | Dhaka / Gazipur | `company_free`, `verified` |
| `company` | `company.pending@plankori.test` | Sylhet Royal Planners | Sylhet / Sylhet | `company_free`, `pending` (for KYC QA) |
| `vendor` | `vendor.nawab@plankori.test` | Nawab Catering & Shahi Decor (`catering`) | Chattogram / Chattogram | `vendor_basic`, `verified` |
| `vendor` | `vendor.chaya@plankori.test` | Chaya Chobi Wedding Films (`photography-cinema`) | Dhaka / Dhaka (Mirpur) | `vendor_premium`, `verified` |
| `vendor` | `vendor.dhoni@plankori.test` | Dhoni Pro Sound & LED (`sound-lighting`) | Dhaka / Dhaka | `vendor_free`, `verified` |
| `vendor` | `vendor.poribohon@plankori.test` | Royal Wedding Fleet BD (`transport-fleet`) | Sylhet / Sylhet | `vendor_free`, `verified` |

### 4.2 Seeded Realistic Bangladeshi Events
1. **Biye & Reception — Dhanmondi/Sena Malancha, Dhaka:** 450 guests, Budget `৳ 8,00,000 – ৳ 12,00,000`, status `published` (open for bidding QA).
2. **Gaye Holud Night — Banani, Dhaka:** 250 guests, Budget `৳ 2,50,000 – ৳ 3,50,000`, status `awarded` (awarded to *Utsab Architects BD*, ready for RFQ/Escrow QA).
3. **Corporate Annual Gala & Awards — Agrabad, Chattogram:** 300 guests, Budget `৳ 5,00,000 – ৳ 7,00,000`, status `in_progress` (with active vendor bookings & execution checklist).
4. **Tea-Garden Executive Retreat — Sreemangal, Sylhet:** 120 guests, Budget `৳ 3,00,000 – ৳ 4,50,000`, status `published` (`is_invite_only = true`).
5. **1st Birthday Celebration — Uttara Sector 7, Dhaka:** 90 guests, Budget `৳ 80,000 – ৳ 1,20,000`, status `completed` (with seeded 2-way reviews).
6. **University Open-Air Concert — Gazipur:** 1,200 guests, Budget `৳ 6,00,000 – ৳ 9,00,000`, status `published`.

### 4.3 Seeded Bangladeshi Vendor Services (BDT Pricing)
- *Nawab Catering:* `"Royal Old Dhaka Kacchi & Borhani Package"` (`per_plate`, `৳ 750`, min 150, max 2,000); `"Shahi Floral Biye Stage & Palki"` (`per_event`, `৳ 85,000`).
- *Chaya Chobi Wedding Films:* `"Full Biye + Holud 2-Day Drone & Cinema"` (`per_event`, `৳ 1,10,000`); `"Corporate Conference Coverage"` (`per_day`, `৳ 35,000`).
- *Dhoni Pro Sound & LED:* `"Outdoor Concert Line-Array + P3 LED Wall"` (`per_day`, `৳ 95,000`).
- *Royal Wedding Fleet BD:* `"Vintage Bride Car + 2x Hiace Guest Shuttle"` (`per_day`, `৳ 28,000`).
