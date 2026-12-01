# PlanKori — Slice T1 Dev Seed & Playwright E2E Setup Guide

> **Scope:** Guarded TypeScript seed/reset scripts (`scripts/seed/`) and Playwright E2E automation (`tests/e2e/`) running against your Hosted Supabase development project (`ADR-033`).
> **Prerequisites:** Slices `S1` (`0001_s01_auth_profiles.sql`) and `S2` (`0002_s02_profiles_kyc.sql`) are applied on your Hosted Supabase dev project, and `"Confirm email"` is set to `OFF` in **Authentication → Providers → Email** for local development (`S1-SETUP.md` §2).

---

## 1. Required Environment Variables (`.env.local`)

Add these two local-only variables to `c:\PlanKori\.env.local` alongside your existing `S1` Supabase keys:

```ini
ALLOW_DEV_SEED=true
SEED_USER_PASSWORD=<choose-a-strong-password-min-8-chars-A-Z-a-z-0-9>
```

### Security & Safety Rules (`Decision D2`)
- **Never commit `.env.local`** or print `SUPABASE_SERVICE_ROLE_KEY` / `SEED_USER_PASSWORD`.
- `SEED_USER_PASSWORD` must satisfy PlanKori's password complexity rule (8–72 chars, at least one uppercase letter, one lowercase letter, and one digit).
- Both `seed:dev` and `seed:reset` **always print the target Supabase project URL host** and **refuse to run** unless:
  1. `ALLOW_DEV_SEED=true` is set in the environment (`.env.local` or shell), **and**
  2. `--yes` is explicitly passed on the command line.
- Never set `ALLOW_DEV_SEED=true` in production or Vercel environments.

---

## 2. Running Dev Seed & Reset (`scripts/seed/`)

### Seed / Sync All 10 Canonical Dev Accounts (`S1` + `S2`)
```powershell
pnpm seed:dev -- --yes
```
- **Idempotent:** Safe to run repeatedly without failing or duplicating rows/files.
- Uses `auth.admin.createUser({ email_confirm: true })` so **zero emails** are sent.
- Provisions 1 `admin`, 2 `host`, 3 `company`, and 4 `vendor` accounts (`*@plankori.test`), switches active subscriptions to their target plans, populates realistic Bangladeshi profile data, and uploads 3 placeholder PNGs (`nid_front`, `nid_back`, `trade_license`) for `company.pending@plankori.test`.
- Prints a summary table of `Email` and `Role` only (never the password).

### Reset All `@plankori.test` Data
```powershell
pnpm seed:reset -- --yes
```
- Deletes **only** accounts whose email ends with `@plankori.test`, including their storage objects (`avatars`, `portfolio-media`, `verification-docs`), `audit_logs`, and cascaded rows.
- Leaves any non-`@plankori.test` accounts completely untouched.
- Safe and idempotent when run multiple times.

---

## 3. Running Playwright E2E Tests

Ensure seeded accounts exist first (`pnpm seed:dev -- --yes`), then run:

```powershell
# Full headless suite (setup + chromium-desktop 1280x800 + mobile-chrome Pixel 5)
pnpm test:e2e

# Interactive Playwright UI mode
pnpm test:e2e:ui

# Headed browser mode
pnpm test:e2e:headed
```

- `playwright.config.ts` automatically starts `pnpm dev` on `http://localhost:3000` (or reuses your already-running local dev server).
- Throwaway users created inside specs (`e2e.*.<runId>@plankori.test`) and their uploaded storage files are automatically deleted in `afterAll`.

---

## 4. Reading the HTML Report, Screenshots & Traces

HTML reports are written to `playwright-report/` (gitignored), with traces and screenshots captured automatically on failure (`test-results/`):

```powershell
pnpm exec playwright show-report playwright-report
```

This opens the interactive HTML report in your browser where you can inspect step-by-step timelines, screenshots, and Playwright trace viewer recordings for any failed test.

---

## 5. Clearing Stale `.auth/` Storage State (`Decision D3`)

To respect PlanKori's `10 per 15 minutes per IP` login rate limit without weakening it for tests, `tests/e2e/setup/auth.setup.ts` logs in once per role via `/login`, saves browser `storageState` files under `tests/e2e/.auth/` (`host.json`, `company.json`, `vendor.json`, `admin.json`), and skips UI re-login while files are **younger than 30 minutes**.

Clear cached `.auth` state whenever you run `pnpm seed:reset -- --yes`, rotate `SEED_USER_PASSWORD`, or encounter an expired session cookie:

```powershell
Remove-Item -Recurse -Force tests/e2e/.auth
```

Then run `pnpm seed:dev -- --yes` followed by `pnpm test:e2e` to regenerate fresh `.auth/*.json` files.
