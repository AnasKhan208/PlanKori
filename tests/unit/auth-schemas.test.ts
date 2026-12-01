import { describe, expect, it } from 'vitest';
import {
  forgotPasswordSchema,
  loginSchema,
  passwordSchema,
  registerSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  updateLocaleSchema,
} from '@/features/auth/schemas';

describe('passwordSchema (Decision D7 / FR-AUTH-001)', () => {
  it('accepts valid passwords with >=8 chars, uppercase, lowercase, and digit', () => {
    expect(passwordSchema.safeParse('PlanKori9').success).toBe(true);
    expect(passwordSchema.safeParse('Dhaka@2026').success).toBe(true);
  });

  it('rejects passwords shorter than 8 characters', () => {
    expect(passwordSchema.safeParse('Abc1234').success).toBe(false);
  });

  it('rejects passwords missing lowercase, uppercase, or digit', () => {
    expect(passwordSchema.safeParse('PLANKORI2026').success).toBe(false);
    expect(passwordSchema.safeParse('plankori2026').success).toBe(false);
    expect(passwordSchema.safeParse('PlanKoriOnly').success).toBe(false);
  });
});

describe('registerSchema', () => {
  it('accepts valid host, company, and vendor registrations', () => {
    for (const role of ['host', 'company', 'vendor'] as const) {
      const parsed = registerSchema.safeParse({
        fullName: 'Farhana Rahman',
        email: '  Farhana@Example.COM ',
        password: 'StrongPassword1',
        role,
        businessName: role === 'host' ? '' : 'Utsab Architects BD',
      });
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.email).toBe('farhana@example.com');
        expect(parsed.data.role).toBe(role);
      }
    }
  });

  it('strictly rejects role "admin" and unknown roles', () => {
    const adminAttempt = registerSchema.safeParse({
      fullName: 'Tampered Admin',
      email: 'attacker@example.com',
      password: 'StrongPassword1',
      role: 'admin',
    });
    expect(adminAttempt.success).toBe(false);

    const unknownRoleAttempt = registerSchema.safeParse({
      fullName: 'Unknown Role',
      email: 'attacker@example.com',
      password: 'StrongPassword1',
      role: 'superuser',
    });
    expect(unknownRoleAttempt.success).toBe(false);
  });
});

describe('loginSchema, forgotPasswordSchema, resendVerificationSchema', () => {
  it('normalizes email and validates login payload', () => {
    const valid = loginSchema.safeParse({
      email: 'USER@Example.com',
      password: 'any-non-empty-password',
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.email).toBe('user@example.com');
    }

    expect(
      loginSchema.safeParse({ email: 'not-an-email', password: 'secret' })
        .success
    ).toBe(false);
    expect(
      loginSchema.safeParse({ email: 'user@example.com', password: '' }).success
    ).toBe(false);
  });

  it('validates forgot-password and resend-verification emails', () => {
    expect(
      forgotPasswordSchema.safeParse({ email: 'host@plankori.com' }).success
    ).toBe(true);
    expect(forgotPasswordSchema.safeParse({ email: 'invalid' }).success).toBe(
      false
    );

    expect(
      resendVerificationSchema.safeParse({ email: 'vendor@plankori.com' })
        .success
    ).toBe(true);
    expect(resendVerificationSchema.safeParse({ email: '' }).success).toBe(
      false
    );
  });
});

describe('resetPasswordSchema & updateLocaleSchema', () => {
  it('accepts matching strong passwords and rejects mismatched confirmation', () => {
    expect(
      resetPasswordSchema.safeParse({
        password: 'NewPassword123',
        confirmPassword: 'NewPassword123',
      }).success
    ).toBe(true);

    const mismatch = resetPasswordSchema.safeParse({
      password: 'NewPassword123',
      confirmPassword: 'DifferentPassword123',
    });
    expect(mismatch.success).toBe(false);

    const weak = resetPasswordSchema.safeParse({
      password: 'weakpassword',
      confirmPassword: 'weakpassword',
    });
    expect(weak.success).toBe(false);
  });

  it('accepts only en and bn locales', () => {
    expect(updateLocaleSchema.safeParse({ locale: 'en' }).success).toBe(true);
    expect(updateLocaleSchema.safeParse({ locale: 'bn' }).success).toBe(true);
    expect(updateLocaleSchema.safeParse({ locale: 'fr' }).success).toBe(false);
  });
});
