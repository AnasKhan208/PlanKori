# PlanKori — Slice S1 Hosted Supabase Setup Guide

> **Scope:** Hosted Supabase configuration and SQL migration steps for Slice `S1` (no local Docker required per `ADR-017`).

---

## 1. Environment Variables (`.env.local`)

Copy `.env.example` to `.env.local` in `c:\PlanKori\.env.local` (if not already present) and fill in the four required `S1` variables from your Supabase Dashboard (**Project Settings → API**):

- `NEXT_PUBLIC_APP_URL=http://localhost:3000`
- `NEXT_PUBLIC_SUPABASE_URL=https://<your-project-ref>.supabase.co`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY=<your-anon-public-key>`
- `SUPABASE_SERVICE_ROLE_KEY=<your-service-role-secret-key>`

> **Security Reminder:** Never commit `.env.local` or share `SUPABASE_SERVICE_ROLE_KEY`. All remaining variables in `.env.example` (`RESEND_*`, `SSLCOMMERZ_*`, `BKASH_*`, `CRON_SECRET`) are optional in `S1`.

---

## 2. Supabase Dashboard Auth Settings

Open your hosted Supabase project dashboard and verify these settings before testing signup, login, and password reset:

1. **URL Configuration** (**Authentication → URL Configuration**):
   - **Site URL:** `http://localhost:3000`
   - **Redirect URLs:** Add `http://localhost:3000/api/auth/callback` (and `http://localhost:3000/api/auth/callback**` so `?next=/reset-password` query parameters are permitted by Supabase Auth).
2. **Email Provider & Confirmation** (**Authentication → Providers → Email**):
   - **Enable Email provider:** `ON`
   - **Confirm email:**
     - **Development default (`OFF`):** Users can sign in immediately after `/register` (the UI displays *"Account created — go to login"*).
     - **Production / Verification testing (`ON`):** `/register` displays *"Check your email"*, unconfirmed login attempts show a *"Resend verification email"* button, and clicking the email link exchanges the PKCE code at `/api/auth/callback`.

---

## 3. Apply the S1 Migration

1. Open **SQL Editor** in your Supabase Dashboard.
2. Click **New query**.
3. Copy the entire contents of [`supabase/migrations/0001_s01_auth_profiles.sql`](../../supabase/migrations/0001_s01_auth_profiles.sql) and paste it into the editor.
4. Click **Run** and confirm `"Success. No rows returned"`.

---

## 4. Verify S1 Database, Triggers, RLS & Privileges

1. Open a **New query** in the Supabase **SQL Editor**.
2. Paste the entire contents of [`docs/sql/tests/s1-verify.sql`](../sql/tests/s1-verify.sql) and click **Run**.
3. Confirm that every row in the output table reports `status = 'PASS'` (zero `FAIL` rows). The script automatically cleans up its temporary test rows.

---

## 5. Promote Your First Admin Account

Public signup intentionally blocks `role = 'admin'` (`handle_new_auth_user()` forces any tampered role outside `host`/`company`/`vendor` to `host`).

To create your admin user:

1. Register a normal account at `http://localhost:3000/register` using the email you want to use for Admin operations.
2. Run the following SQL in the Supabase **SQL Editor** (replace `your-admin-email@example.com` with your registered email):

```sql
UPDATE public.profiles
SET role = 'admin'
WHERE lower(email) = lower('your-admin-email@example.com');
```

3. Verify promotion:

```sql
SELECT id, email, role, is_active
FROM public.profiles
WHERE lower(email) = lower('your-admin-email@example.com');
```

4. Sign in with that account at `http://localhost:3000/login` — you will be routed directly to `/admin/dashboard`.
