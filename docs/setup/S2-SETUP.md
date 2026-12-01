# PlanKori — Slice S2 Hosted Supabase Setup & Verification Guide

> **Scope:** Hosted Supabase migration, RLS/RPC verification, and anonymous PostgREST leak checks for Slice `S2` (Role Profiles & KYC Verification Upload).
> **Prerequisite:** Slice `S1` (`0001_s01_auth_profiles.sql`) is already applied on your Supabase project.

---

## 1. Apply the S2 Migration

1. Open **SQL Editor** in your Supabase Dashboard.
2. Click **New query**.
3. Copy the entire contents of [`supabase/migrations/0002_s02_profiles_kyc.sql`](../../supabase/migrations/0002_s02_profiles_kyc.sql) and paste it into the editor.
4. Click **Run** and confirm `"Success. No rows returned"`.

What this migration sets up:
- Enums `verification_status` and `document_type`.
- Tables `vendor_categories` (seeded with all 7 Bangladeshi vendor categories), `companies`, `vendors`, `verification_documents`, and `audit_logs`, plus indexes (`pg_trgm` name index, composite search indexes, case-insensitive slug indexes) and `updated_at` triggers.
- Updated `handle_new_auth_user()` with non-ASCII / Bangla slug fallback (`company-<6hex>` / `vendor-<6hex>`) **plus an idempotent backfill** creating missing `companies` and `vendors` rows for any `company`/`vendor` accounts already registered during `S1`.
- Strict owner/admin `SELECT` policies on base `companies` and `vendors`, plus public safe directory views `public_companies` and `public_vendors` (`Decision D1`).
- Strict column-guard triggers and `SECURITY DEFINER` RPCs `submit_verification_for_review()` (`Decision D2`) and `admin_review_verification()` (`Decision D3`).
- Storage buckets `avatars` (`1 MB` public), `portfolio-media` (`2 MB` public), and `verification-docs` (`5 MB` private) with role- and folder-scoped `storage.objects` policies (`Decision D4`).

---

## 2. Run the Automated SQL Verification Suite (`s2-verify.sql`)

1. Open a **New query** in the Supabase **SQL Editor**.
2. Paste the entire contents of [`docs/sql/tests/s2-verify.sql`](../sql/tests/s2-verify.sql) and click **Run**.
3. Verify that all **10 checks** report `status = 'PASS'` (`0` `FAIL` rows). The script automatically cleans up all temporary `@s2-verify.plankori.local` rows and test `audit_logs`.

---

## 3. PowerShell PostgREST Check (Verify Anonymous KYC Leak Prevention — Decision D1)

Run the following PowerShell snippet in `c:\PlanKori` (reads your local `.env.local` without printing secrets) after at least one company has been approved to `verified`:

```powershell
$envLines = Get-Content .env.local | Where-Object { $_ -match '^[A-Z0-9_]+=' }
$envMap = @{}
foreach ($line in $envLines) {
  $parts = $line -split '=', 2
  $envMap[$parts[0].Trim()] = $parts[1].Trim().Trim('"').Trim("'")
}
$supabaseUrl = $envMap['NEXT_PUBLIC_SUPABASE_URL']
$anonKey = $envMap['NEXT_PUBLIC_SUPABASE_ANON_KEY']
$headers = @{
  apikey        = $anonKey
  Authorization = "Bearer $anonKey"
}

# 1) Anonymous request to base companies table for sensitive KYC columns -> MUST return [] (0 rows)
$leakAttempt = Invoke-RestMethod -Method Get -Uri "$supabaseUrl/rest/v1/companies?select=trade_license_no,tin_no" -Headers $headers
Write-Host "Base table /rest/v1/companies row count (expected 0): $($leakAttempt.Count)"

# 2) Anonymous request to safe public_companies view -> returns verified companies with safe columns only
$publicRows = Invoke-RestMethod -Method Get -Uri "$supabaseUrl/rest/v1/public_companies?select=slug,company_name,division,verified_at" -Headers $headers
Write-Host "Public view /rest/v1/public_companies row count: $($publicRows.Count)"
```

Expected output:
- `Base table /rest/v1/companies row count (expected 0): 0` — `trade_license_no`, `tin_no`, `address`, `owner_id`, and `rejection_reason` are never exposed to `anon` or other users.
- `Public view /rest/v1/public_companies row count: <N>` — returns verified companies cleanly.

---

## 4. Manual Browser & Storage Checks (Not Automatable in Pure SQL)

Because real HTTP multipart uploads and Canvas WebP encoding run through Supabase's Storage HTTP API and browser `<canvas>`, verify these flows manually in `pnpm dev`:

1. **Client WebP Compression (`D8`):**
   - Sign in as a `host` (`/settings/profile`) or `company` (`/company/profile`) and select a large JPEG/PNG photo (`2–6 MB`).
   - Confirm the uploader resizes (`≤ 1600px` wide), encodes to `.webp`, displays the compressed KB size before/after upload, and rejects files that still exceed `1 MB` (`avatars`) or `2 MB` (`portfolio-media`).
2. **Cross-User Private KYC Isolation (`D4` & `D7`):**
   - Sign in as Company A, upload `nid_front`, `nid_back`, and `trade_license` on `/company/verification` (note the stored `file_path` starts with `{companyA_user_id}/...`), and click **Submit for Review**.
   - Sign in as a second account (Company B or Host) and verify Company A's `verification-docs` object cannot be downloaded or signed via `getPrivateDocumentSignedUrl` (`FORBIDDEN`).
3. **Admin Review & Persistent Banner (`D3` & `D9`):**
   - Sign in as your `admin` account (promoted via `S1-SETUP.md` §5), open `/admin/verifications`, inspect the 60-second signed document previews (images inline, PDFs via link), test **Reject** (confirm empty reason is blocked, then submit a reason), verify Company A sees the rejection reason in the banner on `/company/dashboard`, re-upload & resubmit as Company A, and click **Approve** as Admin.
   - Open `/companies` and `/companies/<slug>` in an incognito window and confirm only the verified company appears.
