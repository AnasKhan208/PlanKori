import { describe, expect, it } from 'vitest';
import {
  getDashboardPathForRole,
  isAuthEntryPath,
  isProtectedPath,
  sanitizeRedirectPath,
} from '@/lib/utils/auth-routing';

describe('getDashboardPathForRole', () => {
  it('maps each canonical role to its exact dashboard route', () => {
    expect(getDashboardPathForRole('host')).toBe('/host/dashboard');
    expect(getDashboardPathForRole('company')).toBe('/company/dashboard');
    expect(getDashboardPathForRole('vendor')).toBe('/vendor/dashboard');
    expect(getDashboardPathForRole('admin')).toBe('/admin/dashboard');
  });
});

describe('sanitizeRedirectPath (open-redirect prevention)', () => {
  it('allows valid internal relative paths with query strings', () => {
    expect(sanitizeRedirectPath('/host/dashboard')).toBe('/host/dashboard');
    expect(sanitizeRedirectPath('/reset-password')).toBe('/reset-password');
    expect(sanitizeRedirectPath('/settings/profile?tab=lang')).toBe(
      '/settings/profile?tab=lang'
    );
  });

  it('blocks external URLs, protocol-relative URLs, backslashes, and schemes', () => {
    expect(sanitizeRedirectPath('https://evil.example/phish', '/login')).toBe(
      '/login'
    );
    expect(sanitizeRedirectPath('http://evil.example', '/')).toBe('/');
    expect(sanitizeRedirectPath('//evil.example/path', '/')).toBe('/');
    expect(sanitizeRedirectPath('/\\evil.example', '/')).toBe('/');
    expect(sanitizeRedirectPath('/%5cevil.example', '/')).toBe('/');
    expect(sanitizeRedirectPath('javascript:alert(1)', '/')).toBe('/');
    expect(sanitizeRedirectPath('', '/fallback')).toBe('/fallback');
    expect(sanitizeRedirectPath(null, '/fallback')).toBe('/fallback');
    expect(sanitizeRedirectPath(undefined, '/fallback')).toBe('/fallback');
  });
});

describe('isProtectedPath & isAuthEntryPath', () => {
  it('identifies protected workspace prefixes accurately', () => {
    expect(isProtectedPath('/host/dashboard')).toBe(true);
    expect(isProtectedPath('/company/dashboard')).toBe(true);
    expect(isProtectedPath('/vendor/dashboard')).toBe(true);
    expect(isProtectedPath('/admin/dashboard')).toBe(true);
    expect(isProtectedPath('/settings/profile')).toBe(true);
    expect(isProtectedPath('/settings/subscription')).toBe(true);
    expect(isProtectedPath('/admin/subscriptions')).toBe(true);
    expect(isProtectedPath('/messages')).toBe(true);
    expect(isProtectedPath('/notifications')).toBe(true);

    expect(isProtectedPath('/')).toBe(false);
    expect(isProtectedPath('/pricing')).toBe(false);
    expect(isProtectedPath('/login')).toBe(false);
    expect(isProtectedPath('/companies')).toBe(false);
    expect(isProtectedPath('/vendors')).toBe(false);
  });

  it('identifies login and register entry routes', () => {
    expect(isAuthEntryPath('/login')).toBe(true);
    expect(isAuthEntryPath('/register')).toBe(true);
    expect(isAuthEntryPath('/reset-password')).toBe(false);
    expect(isAuthEntryPath('/forgot-password')).toBe(false);
  });
});
