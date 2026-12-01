import fs from 'node:fs';
import path from 'node:path';
import type { UserRole } from '../../../src/lib/supabase/database.types';

export const AUTH_DIR = path.resolve(process.cwd(), 'tests/e2e/.auth');

export const AUTH_STORAGE_PATHS: Readonly<Record<UserRole, string>> = {
  host: path.join(AUTH_DIR, 'host.json'),
  company: path.join(AUTH_DIR, 'company.json'),
  vendor: path.join(AUTH_DIR, 'vendor.json'),
  admin: path.join(AUTH_DIR, 'admin.json'),
};

export const SEEDED_ROLE_CREDENTIALS: Readonly<
  Record<
    UserRole,
    {
      email: string;
      dashboardPath: string;
      fullName: string;
    }
  >
> = {
  host: {
    email: 'host.dhaka@plankori.test',
    dashboardPath: '/host/dashboard',
    fullName: 'Farhana Rahman',
  },
  company: {
    email: 'company.shonar@plankori.test',
    dashboardPath: '/company/dashboard',
    fullName: 'Shonar Bangla Events',
  },
  vendor: {
    email: 'vendor.nawab@plankori.test',
    dashboardPath: '/vendor/dashboard',
    fullName: 'Nawab Catering & Shahi Decor',
  },
  admin: {
    email: 'admin@plankori.test',
    dashboardPath: '/admin/dashboard',
    fullName: 'Nusrat Jahan',
  },
};

export const AUTH_STATE_MAX_AGE_MS = 30 * 60 * 1000; // 30 minutes (Decision D3)

interface StoredCookieShape {
  name?: unknown;
  value?: unknown;
}

interface StorageStateShape {
  cookies?: unknown;
}

export function isSavedAuthStateFresh(
  statePath: string,
  maxAgeMs = AUTH_STATE_MAX_AGE_MS
): boolean {
  try {
    if (!fs.existsSync(statePath)) {
      return false;
    }

    const stat = fs.statSync(statePath);
    if (Date.now() - stat.mtimeMs >= maxAgeMs) {
      return false;
    }

    const raw = fs.readFileSync(statePath, 'utf8');
    const parsed = JSON.parse(raw) as StorageStateShape;
    if (!Array.isArray(parsed.cookies)) {
      return false;
    }

    return parsed.cookies.some((c) => {
      const cookie = c as StoredCookieShape;
      return (
        typeof cookie.name === 'string' &&
        cookie.name.startsWith('sb-') &&
        typeof cookie.value === 'string' &&
        cookie.value.length > 0
      );
    });
  } catch {
    return false;
  }
}
