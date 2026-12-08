import type { UserRole } from '@/lib/supabase/database.types';

export const SUPPORTED_LOCALES = ['en', 'bn'] as const;
export type AppLocale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: AppLocale = 'en';
export const LOCALE_COOKIE_NAME = 'NEXT_LOCALE';

export function isSupportedLocale(value: unknown): value is AppLocale {
  return value === 'en' || value === 'bn';
}

export function getDashboardPathForRole(role: UserRole): string {
  switch (role) {
    case 'host':
      return '/host/dashboard';
    case 'company':
      return '/company/dashboard';
    case 'vendor':
      return '/vendor/dashboard';
    case 'admin':
      return '/admin/dashboard';
  }
}

const PROTECTED_PREFIXES = [
  '/host',
  '/company',
  '/vendor',
  '/admin',
  '/settings',
  '/messages',
  '/notifications',
  '/payments',
] as const;

export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export function isAuthEntryPath(pathname: string): boolean {
  return pathname === '/login' || pathname === '/register';
}

/**
 * Validates a redirect `next` parameter as a safe relative internal path only,
 * preventing open-redirect attacks (`https://evil.com`, `//evil.com`, `/\evil.com`, etc.).
 */
export function sanitizeRedirectPath(
  nextParam: string | null | undefined,
  fallback = '/'
): string {
  if (!nextParam) {
    return fallback;
  }

  const trimmed = nextParam.trim();
  if (!trimmed) {
    return fallback;
  }

  // Must begin with a single forward slash and contain no backslashes or ASCII control chars
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    /[\x00-\x1f\x7f]/.test(trimmed)
  ) {
    return fallback;
  }

  try {
    const parsed = new URL(trimmed, 'http://plankori.internal');
    if (
      parsed.origin !== 'http://plankori.internal' ||
      !parsed.pathname.startsWith('/') ||
      parsed.pathname.startsWith('//') ||
      parsed.pathname.includes('\\')
    ) {
      return fallback;
    }

    // Check decoded pathname as well against encoded slash/backslash tricks
    const decodedPathname = decodeURIComponent(parsed.pathname);
    if (
      !decodedPathname.startsWith('/') ||
      decodedPathname.startsWith('//') ||
      decodedPathname.includes('\\')
    ) {
      return fallback;
    }

    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}
