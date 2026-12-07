# PlanKori — Slice S9 Setup & Verification Guide

**Slice:** S9 — Context-Scoped Realtime Chat, In-App Notifications & Critical Transactional Emails  
**Branch:** `slice/s09-chat-notifications`  
**Prerequisites:** Slices **S1–S8** and **T1** merged, `.env.local` configured (`ALLOW_DEV_SEED=true`, `SEED_USER_PASSWORD`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`).

---

## 1. Apply the S9 Database Migration

1. Open the Hosted Supabase **SQL Editor** for the PlanKori development project.
2. Paste and execute [`supabase/migrations/0009_s09_chat_notifications.sql`](../../supabase/migrations/0009_s09_chat_notifications.sql).
3. Verify it completes with zero errors. This migration creates:
   - `conversation_type` (`host_company`, `company_vendor`, `dispute_mediation`) and `notification_type` (all 27 canonical values).
   - `conversations` (with `company_id`, nullable `dispute_id` without FK until S12, partial unique indexes, and type reference `CHECK`), `conversation_participants`, `messages` (`system_key`, `system_params`), and `notifications` (`params`, `email_required`, `email_attempts`, `email_last_error`, `emailed_at`, `email_claimed_at`).
   - `REVOKE ALL` + `GRANT SELECT` only (column-scoped on `notifications`, omitting `email_attempts`, `email_last_error`, `emailed_at`, `email_claimed_at`) and zero client `INSERT`/`UPDATE`/`DELETE` privileges or policies.
   - `public.messages` added to `supabase_realtime` publication and private `chat-attachments` storage bucket (`3 MB`, WebP/JPEG/PNG/PDF) with participant policies.
   - Trigger-driven conversation creation/locking, system messages, notification fan-out (exception-isolated so notification issues never abort parent writes), and idempotent backfill for S5–S8 data.

---

## 2. Run the Pasteable SQL Verification Script

1. Open a fresh tab in the Hosted Supabase **SQL Editor**.
2. Paste and execute [`docs/sql/tests/s9-verify.sql`](../sql/tests/s9-verify.sql).
3. Confirm every row (`1..10`) in the output table returns `PASS`:
   - Check 1: D1 RLS, `SELECT`-only column grants, zero client DML, and `notifications` internal column denial.
   - Check 2: Non-participant isolation (`0` rows), admin visibility & notification isolation.
   - Check 3: D2 partial unique indexes, type `CHECK` constraints & internal function revocation.
   - Check 4: D3 conversation creation, booking attachment & lock triggers across all lifecycles.
   - Check 5: D3 all 19 notification trigger paths deliver to exact intended recipients.
   - Check 6: D3/D6 notification failure isolation, `action_url` safety validation & backfill idempotency.
   - Check 7: D5 `send_chat_message` participant/lock/body/path checks & `30/min` DB rate limit.
   - Check 8: D4/D5 pre-unlock contact redaction (ASCII, Bengali digits, email, `wa.me`, `t.me`, `attachment_name`) & post-unlock storage.
   - Check 9: D5/D6 `mark_conversation_read`, `chat_message` collapse & `mark_notifications_read` isolation.
   - Check 10: D7–D10 `notification_requires_email`, email claim/mark lease, `my_conversations` privacy, Realtime publication & `chat-attachments` bucket policies.
4. All `@s9-verify.plankori.local` rows are cleaned up automatically at the end of the script.

---

## 3. Configure Environment Variables & Resend

Update `.env.local` (never commit secrets!):

```env
# Email dispatch (Resend REST API via fetch; free tier = 100 emails/day)
RESEND_API_KEY=re_your_api_key_here
RESEND_FROM_EMAIL=PlanKori <onboarding@resend.dev>
EMAIL_DAILY_CAP=60
EMAIL_DRY_RUN=false

# Internal email dispatch endpoint auth (at least 32 random characters)
CRON_SECRET=replace-with-a-32-char-random-secret

# Client polling & test helpers
NEXT_PUBLIC_NOTIF_POLL_MS=60000
NEXT_PUBLIC_E2E=false
```

> **Resend Unverified-Domain Caveat (Important!):**
> - If `RESEND_FROM_EMAIL` uses `onboarding@resend.dev` (without verifying a custom domain in Resend), Resend's sandbox **only delivers to the Resend account owner's verified email address** — external `@plankori.test` or other recipient addresses will return a Resend API error or be rejected until you verify your own domain and set `RESEND_FROM_EMAIL=PlanKori <noreply@yourdomain.com>`.
> - Reserve `40/day` out of Resend's `100/day` free limit for Supabase Auth emails (`EMAIL_DAILY_CAP=60` in `Asia/Dhaka`).
> - When `RESEND_API_KEY` is blank and `EMAIL_DRY_RUN=false`, PlanKori safely skips sending without failing any booking/award/KYC action. During automated E2E (`playwright.config.ts`), `EMAIL_DRY_RUN=true` marks claimed emails as `dry-run` without hitting Resend's network API.

### Supabase Auth Custom SMTP (Optional / Recommended for Production)

1. In Supabase Dashboard → **Project Settings → Authentication → SMTP Settings**, enable **Custom SMTP**.
2. Point it to Resend (`smtp.resend.com`, port `465`, user `resend`, password `<RESEND_API_KEY>`, sender email matching your verified Resend domain).
3. This keeps password resets and email verification within Resend's `100/day` quota alongside PlanKori's `EMAIL_DAILY_CAP=60` application budget.

---

## 4. Seed Development Data (Idempotent)

```powershell
pnpm seed:dev -- --yes
```

Running it twice completes idempotently without duplicating conversations, messages, or notifications:
- **Event 2** (`host_company` with Utsab): 5 EN + BN messages including one `is_redacted = true` contact attempt.
- **Event 3** (`host_company` with Utsab, `in_progress`): unlocked unredacted coordination message.
- **4 Event 2 `company_vendor` threads** (Nawab, Chaya, Dhoni, Fleet): realistic EN + BN messages.
- **All 10 `@plankori.test` accounts**: read + unread notifications (seeded critical history pre-marked `email_sent = true` so the dispatcher does not spam test accounts).

---

## 5. Automated Checks

```powershell
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e
```

---

## 6. Manual Checks (Only Non-Automatable Items)

- Real Resend inbox delivery & Gmail/Outlook rendering test with a live `RESEND_API_KEY` and verified domain (sending `inviteCompanyToEvent`, `awardEventToBid`, or `adminReviewVerification` and verifying the HTML/plain-text email arrives in English/Bangla).
- Visual layout and smooth keyboard/touch feel on real mobile hardware (`360px`–`390px` viewport) for `/messages`, `/messages/[conversationId]`, `/notifications`, and the `NotificationBell` dropdown.
