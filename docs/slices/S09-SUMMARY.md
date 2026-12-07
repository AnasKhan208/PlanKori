=== SLICE HEADER ===
Slice: S9 — Context-Scoped Realtime Chat, In-App Notifications & Critical Transactional Emails | Branch: slice/s09-chat-notifications | Date: 2026-12-07
Goal in one sentence:
Add automatic, project-tied chat rooms with live messaging and contact-hiding protection, an in-app notification bell and inbox, and a safe free-tier email sender for critical marketplace alerts.

What gets built (5 to 8 bullets, each as "what it is: why it matters"):
- Automatic chat rooms (`host_company` and `company_vendor`): created automatically when a bid is shortlisted/accepted or an RFQ is sent, so people can talk about real jobs without spamming strangers.
- Live chat screen (`/messages` and `/messages/[conversationId]`): messages appear instantly using Supabase Realtime (a live connection opened ONLY while a chat thread is open, and closed when you leave) to stay safely under the 200-connection free limit.
- Contact-hiding protection (redaction) until advance payment: phone numbers (English and Bangla digits), emails, and `wa.me`/`t.me` links are hidden inside the database until the event is `in_progress` or the booking is `confirmed`, protecting PlanKori's commission.
- Private chat file attachments (`chat-attachments` bucket): participants can share compressed WebP images or PDFs up to 3 MB through short-lived (300-second) private download links.
- Automatic system messages and in-app notifications: database triggers log key milestones (shortlist, award, RFQ, quote, counter, booking delivery/completion/cancel, KYC review) as localized English/Bangla bubbles and notification items without editing older slice logic.
- Notification bell & `/notifications` center: shows unread counts in the header (updated by gentle background polling that pauses when the browser tab is hidden), lets users mark one or all as read, and jumps straight to the right page.
- Free-tier transactional email pipeline (Resend REST API): sends clean English or Bangla emails ONLY for critical events (invitations, awards, KYC results, and future escrow/dispute alerts) with a daily cap (`60/day` in `Asia/Dhaka`), automatic retries (max 3), dry-run mode for tests, and a protected internal dispatch endpoint.
- "Open chat" buttons across existing workflows: quick links from bids, events, RFQs, and bookings straight into the matching conversation, plus unread message badges in every role's navigation.

Database changes (new tables, columns, functions, views, triggers, in plain words):
- New enums: `conversation_type` (`host_company`, `company_vendor`, `dispute_mediation`) and `notification_type` (all 27 notification types for S9 and future slices).
- New tables: `conversations` (with `company_id`, plain nullable `dispute_id` until S12, lock flag, and partial unique indexes to block duplicates), `conversation_participants` (who is in each chat and when they last read it), `messages` (chat texts, optional attachment path/name, redaction flag, and `system_key`/`system_params` for localized system bubbles), and `notifications` (recipient, type, localized params, safe relative `action_url`, read state, and email delivery tracking columns).
- Private storage bucket: `chat-attachments` (3 MB max, WebP/JPEG/PNG/PDF) with participant-only read/upload policies and admin-only delete.
- Realtime publication: adds `public.messages` to `supabase_realtime`.
- Safe view: `public.my_conversations` returns the logged-in user's threads with safe counterpart names (shows `"Host"` before award, host first name after award, or company/vendor name) and unread counts, without ever exposing phones, emails, addresses, or `host_id`.
- Database functions: internal helpers (`ensure_host_company_conversation`, `ensure_company_vendor_conversation`, `append_system_message`, `create_notification`, `conversation_contacts_unlocked`, `notification_requires_email`), client RPCs (`send_chat_message`, `mark_conversation_read`, `mark_notifications_read`), and service-role-only email dispatcher RPCs (`claim_pending_email_notifications`, `mark_notification_emailed`).
- Automatic database triggers & backfill: `AFTER INSERT/UPDATE` triggers on `event_invitations`, `bids`, `events`, `rfqs`, `quotations`, `bookings`, `companies`, and `vendors` that create/lock conversations, append system messages, and create notifications (wrapping notifications in a safe error-catching block so a notification error can never break a booking or bid); plus an idempotent backfill for existing S8 data.

Pages and screens added or changed:
- New `/messages`: chat inbox with unread badges, last message preview, counterpart name, Host/Vendor badge, locked indicator, and empty state.
- New `/messages/[conversationId]`: live chat room with Realtime updates, load-older-messages button (30 per page), auto-scroll, mark-as-read, attachment picker with browser WebP compression, contacts-locked banner, and locked-thread composer state.
- New `/notifications`: full notification feed with All/Unread filter, click-to-mark-read, "Mark all read" button, localized EN/BN messages, and safe deep links.
- Updated `DashboardShell`: adds the `NotificationBell` (with latest-5 dropdown and unread badge) to desktop and mobile headers, enables `/messages` and `/notifications` links, and shows unread message badges for every role.
- Updated existing pages with "Open chat" buttons (when a thread exists): `/host/events/[id]/bids`, `/company/bids`, `/company/rfqs/[id]`, `/vendor/rfqs/[id]`, `/company/bookings/[id]`, `/vendor/bookings/[id]`, `/host/events/[id]`, `/company/events/[id]`.
- Loading skeletons (`loading.tsx`) and error boundaries (`error.tsx`) for `/messages`, `/messages/[conversationId]`, and `/notifications`.

Security rules added in this slice (plain words):
- Zero direct browser writes: `conversations`, `conversation_participants`, `messages`, and `notifications` have RLS enabled and allow `SELECT` ONLY for logged-in users. Nobody can insert fake system bubbles, skip contact hiding, or forge notifications through the API — every write goes through server-checked `SECURITY DEFINER` database functions or triggers.
- Hidden email metadata: normal users cannot read `email_attempts`, `email_last_error`, or `emailed_at` on `notifications` (protected by column-level Postgres grants).
- Strict participant isolation: users can only read conversations, messages, and chat attachments for threads they belong to; non-participants get `0` rows and a 404 Not Found page.
- Database-enforced rate limits: `send_chat_message` enforces 30 messages/minute per user inside PostgreSQL itself (cannot be bypassed by calling the RPC directly), plus Server Action rate limits for uploads/signed URLs (`20/hr`) and mark-read (`120/hr`).
- Safe links & escaped emails: `action_url` must be a clean internal relative path starting with a single `/`; all dynamic text in HTML emails is HTML-escaped and never contains contact info; the email dispatch endpoint requires a constant-time `CRON_SECRET` Bearer token.

Decisions that differ from the original docs (one line each, D1, D2, ...):
- D1: Revoked all direct client INSERT/UPDATE/DELETE privileges on chat and notification tables so all writes go strictly through `SECURITY DEFINER` RPCs and triggers (fixes fake system-message and redaction-bypass bugs in baseline RLS).
- D2: Added `conversations.company_id`, kept `conversations.dispute_id` as a plain nullable UUID until S12, and added partial unique indexes and type-specific CHECK constraints to prevent duplicate threads.
- D3: Automated conversations, system messages, and notifications via `AFTER INSERT/UPDATE` database triggers (with safe exception handling and idempotent S8 backfill) plus expanded `notification_type` with all 27 values upfront so S4–S8 RPCs stay untouched.
- D4: Resolved the contact-unlock contradiction by using the stricter `docs/05` rule — contacts stay hidden until the event is `in_progress`/`completed` or the booking is `confirmed`/`in_delivery`/`delivered`/`completed`, checked live at send time.
- D5: Built `send_chat_message` (with DB-level 30/min rate limit, path-prefix check, and attachment-name redaction) and `mark_conversation_read` (also clears matching unread chat notifications), with 30-message pagination and Server Action storage metadata validation.
- D6: Added `notifications.params`, email tracking columns (hidden from client SELECT via column grants), `messages.system_key`/`system_params` for EN/BN rendering, internal `action_url` validation, chat notification collapsing, and 60-second deduplication.
- D7: Built a zero-SDK Resend REST email pipeline using `fetch`, Next.js `after()` triggers, daily `Asia/Dhaka` cap (`60/day`), dry-run/missing-key safety, service-role claim/mark RPCs (added to allowed `admin.ts` uses), and `POST /api/internal/dispatch-emails`.
- D8: Added `messages` to `supabase_realtime`, scoped Realtime strictly to `/messages/[conversationId]` with an E2E-only `window.__plankoriRealtimeChannelCount` hook, and used visibility-aware polling on `GET /api/notifications/unread-count`.
- D9: Added `public.my_conversations` view to serve safe counterpart labels (`"Host"` before award, host first name after award, business name for companies/vendors) without opening direct `profiles` reads.
- D10: Created private `chat-attachments` bucket (3 MB, WebP/JPEG/PNG/PDF) with 300-second user-client signed URLs, and documented the residual circumvention risk that images/PDFs cannot be text-redacted.
- D11: Combined DB-level and Server Action rate limits for chat (`30/min`), uploads/signed URLs (`20/hr`), and mark-read (`120/hr`), and logged S4–S8 DB-level rate-limit hardening in `docs/15` for S14.
- D12: Applied the Standing Chat Header Rule (`docs/slices/S09-SUMMARY.md` + `PROJECT_RULES.md` §8) and T1/D4 full Playwright + seed + SQL verification coverage.

Automated tests that will be written (unit, SQL checks, end to end) and what each one protects:
- Unit tests (`tests/unit/s9-chat-notifications.test.ts` + `i18n-parity.test.ts`): protects S4 redaction vectors in chat, contact-unlock rules, message Zod schemas, attachment validator (3 MB/MIME/path), `action_url` validator, EN/BN mapping for all 27 notification types and all system keys, HTML escaping in EN/BN email templates, dispatcher daily cap/3-attempt retry/dry-run/missing-key behavior, constant-time `CRON_SECRET` auth, visibility-aware polling helper, and counterpart label rules.
- SQL verification (`docs/sql/tests/s9-verify.sql`): protects DB privileges, RLS participant/recipient isolation, D2 unique indexes, non-executable internal functions, all conversation/lock/system-message/notification triggers, trigger failure safety, backfill idempotency, `send_chat_message` rules & 31st-message rate limit, pre/post-unlock redaction (incl. Bangla digits), chat notification collapsing, hidden email columns, `my_conversations` privacy, Realtime publication, and `chat-attachments` policies.
- Playwright E2E (`tests/e2e/chat.spec.ts`): protects live 2-browser Realtime messaging, pre-unlock redaction & post-unlock plain text, unread badge updates, image/PDF attachments (and >3 MB / bad-type rejection), locked composer, non-participant 404, RFQ-to-booking thread unlock, Bangla system messages, and Realtime channel count (`0 -> 1 -> 0`).
- Playwright E2E (`tests/e2e/notifications.spec.ts`): protects automatic notification triggers across workflows, bell badge polling without reload, mark one/all read, deep links, Bangla rendering, `EMAIL_DRY_RUN` critical-only dispatch, and `POST /api/internal/dispatch-emails` 401/200 auth.
- Playwright API Security & Concurrency (`tests/e2e/chat-security.spec.ts`): protects API-level isolation, write denials, spoofing blocks, storage isolation, plus 4 concurrency tests (40 parallel messages -> 30 pass / 10 `RATE_LIMITED`, parallel shortlist/award -> 1 conversation, parallel mark-read consistent, send racing thread lock).
- Playwright Mobile Layout (`tests/e2e/layout.spec.ts` additions): protects `/messages`, `/messages/[conversationId]`, `/notifications`, and the mobile bell dropdown against horizontal overflow at 360px and checks >= 44px tap targets.

What I must do before running and after running (manual steps, in order):
- Before running seed/E2E:
  1. Add `EMAIL_DAILY_CAP=60`, `EMAIL_DRY_RUN=false`, `NEXT_PUBLIC_NOTIF_POLL_MS=60000`, `CRON_SECRET=<32+ char random string>` (and optional `RESEND_API_KEY` + `RESEND_FROM_EMAIL`) to `.env.local`.
  2. Paste and run `supabase/migrations/0009_s09_chat_notifications.sql` in the Hosted Supabase SQL Editor.
  3. Paste and run `docs/sql/tests/s9-verify.sql` in a fresh Supabase SQL Editor tab and confirm every check prints `PASS`.
- After running automated tests:
  4. Visually inspect `/messages`, a chat thread, `/notifications`, and the bell dropdown on a real mobile screen in both EN and Bangla.
  5. (Optional for real email QA) Follow `docs/setup/S9-SETUP.md` to configure Resend Custom SMTP in Supabase Auth and test a real email delivery to your Resend account owner address (or a verified custom domain).

Assumptions and risks:
- Assumption: Hosted Supabase project already has migrations `0001` through `0008` applied and Realtime enabled on the project.
- Risk (free tier): Supabase Auth emails and transactional emails share Resend's 100/day free cap — mitigated by `EMAIL_DAILY_CAP=60` in `Asia/Dhaka` and emailing only the 9 critical notification types.
- Risk (anti-circumvention): Pre-unlock contact redaction scans message text and attachment filenames, but cannot OCR text inside uploaded images or PDFs (recorded in ADR-063 as an accepted MVP limitation).
- Risk (Playwright server): `pnpm test:e2e` expects Playwright to boot Next.js with `NEXT_PUBLIC_E2E=true`, `EMAIL_DRY_RUN=true`, and `NEXT_PUBLIC_NOTIF_POLL_MS=3000`; stop any plain `pnpm dev` server on port 3000 before running E2E.

Out of scope (not built in this slice):
- Payments and payment/milestone email triggers (only enum values and the critical-set function are prepared for S11).
- Disputes and `dispute_mediation` conversations (S12).
- Admin chat inspection screens (S13).
- Notification preferences toggle (`FR-NOTIF-005`), email digests, SMS, or push notifications.
- Message editing/deletion, typing indicators, per-message read receipts beyond `last_read_at`, group chats, and user-initiated DMs.
- The S14 daily cron scheduler itself (only the protected `POST /api/internal/dispatch-emails` route is built now) and DB-level rate limits for S4–S8 RPCs (S14).

Planned phases (numbered list; during the work print "PHASE n/N started" and "PHASE n/N done" lines):
1. Save header summary, update `PROJECT_RULES.md`, env config, and TypeScript DB types
2. Write S9 SQL migration (`0009_s09_chat_notifications.sql`) and pasteable SQL verify script (`s9-verify.sql`)
3. Build email pipeline (`src/lib/email/*`), API route handlers, and chat/notification server logic (`schemas.ts`, `queries.ts`, `actions.ts`) + wire `after()` into S2/S5 actions
4. Build UI components, `/messages`, `/messages/[conversationId]`, `/notifications`, header `NotificationBell`, nav unread badges, "Open chat" entry points, and full EN/BN translations
5. Write unit tests, seed module (`s09-chat.ts` + cleanup), and Playwright E2E, security/concurrency, and layout specs
6. Sync all `/docs` files, `schema.sql`, `rls_policies.sql`, ADRs (`ADR-061`–`ADR-065`), and `docs/setup/S9-SETUP.md`
7. Run typecheck, lint, unit tests, seed, and full Playwright suite; update `docs/slices/S09-SUMMARY.md` and deliver completion report
=== END HEADER ===


## Current Status (Pre-Migration Pause)

- Code, SQL migration, SQL verify script, unit tests, seed module, Playwright specs, and documentation/ADR updates are complete.
- Static & unit checks passed after final edits:
  - `pnpm typecheck`: PASS (`tsc --noEmit`, exit 0)
  - `pnpm lint`: PASS (`eslint`, 0 errors, 0 warnings)
  - `pnpm test`: PASS (`vitest run`, 19 test files / 199 tests passed, including 13 S9 unit tests and EN/BN `i18n-parity.test.ts`)
- `pnpm seed:dev -- --yes` paused at `s09-chat`: `Could not find the table 'public.conversations' in the schema cache` because `supabase/migrations/0009_s09_chat_notifications.sql` has not been applied to the Hosted Supabase database yet.
- Next: user applies `0009_s09_chat_notifications.sql` and `s9-verify.sql` in Hosted Supabase SQL Editor, then run `pnpm seed:dev -- --yes` (x2) and `pnpm test:e2e`.
