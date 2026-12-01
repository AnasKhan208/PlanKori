import { describe, expect, it } from 'vitest';
import { assertPlankoriTestEmail } from '../../scripts/seed/admin-users';
import { assertCliSeedExecutionAllowed } from '../../scripts/seed/env';
import {
  generateMinimalPdfBuffer,
  generateSolidPngBuffer,
} from '../../scripts/seed/png';

describe('T1 seed safety guards & fixture generators', () => {
  it('accepts only @plankori.test emails and rejects real domains', () => {
    expect(assertPlankoriTestEmail('  Admin@PlanKori.test ')).toBe(
      'admin@plankori.test'
    );
    expect(() => assertPlankoriTestEmail('user@gmail.com')).toThrow(
      /Safety guard blocked/i
    );
    expect(() => assertPlankoriTestEmail('@plankori.test')).toThrow(
      /Safety guard blocked/i
    );
    expect(() =>
      assertPlankoriTestEmail('user@plankori.test.evil.com')
    ).toThrow(/Safety guard blocked/i);
  });

  it('refuses CLI seed/reset unless ALLOW_DEV_SEED=true and --yes are present', () => {
    const prevAllow = process.env.ALLOW_DEV_SEED;
    const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;

    try {
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example-ref.supabase.co';
      process.env.ALLOW_DEV_SEED = 'false';

      expect(() => assertCliSeedExecutionAllowed(['--yes'])).toThrow(
        /ALLOW_DEV_SEED=true/i
      );

      process.env.ALLOW_DEV_SEED = 'true';
      expect(() => assertCliSeedExecutionAllowed([])).toThrow(/--yes/i);
    } finally {
      if (prevAllow === undefined) {
        delete process.env.ALLOW_DEV_SEED;
      } else {
        process.env.ALLOW_DEV_SEED = prevAllow;
      }
      if (prevUrl === undefined) {
        delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      } else {
        process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
      }
    }
  });

  it('generates valid tiny PNG and PDF buffers', () => {
    const png = generateSolidPngBuffer(32, 32, [15, 118, 110]);
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.byteLength).toBeGreaterThan(50);
    expect(png.byteLength).toBeLessThan(2048);

    const pdf = generateMinimalPdfBuffer('KYC Test');
    expect(pdf.subarray(0, 8).toString('ascii')).toBe('%PDF-1.4');
    expect(pdf.toString('ascii')).toContain('%%EOF');
  });
});
