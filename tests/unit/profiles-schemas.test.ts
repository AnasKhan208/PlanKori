import { describe, expect, it } from 'vitest';
import {
  adminReviewVerificationSchema,
  getMissingRequiredDocTypes,
  hasAllRequiredDocuments,
  isReservedSlug,
  isValidBdPhone,
  normalizeBdPhone,
  RESERVED_SLUGS,
  sanitizeSlug,
  suggestSlugFromName,
  updateCompanyProfileSchema,
  updateHostProfileSchema,
  updateVendorProfileSchema,
} from '@/features/profiles/schemas';

describe('BD mobile phone normalizer and validator', () => {
  it('accepts valid 01[3-9]XXXXXXXX numbers and normalizes +880 / 880 / dashes', () => {
    expect(normalizeBdPhone('01712345678')).toBe('01712345678');
    expect(normalizeBdPhone('+8801812345678')).toBe('01812345678');
    expect(normalizeBdPhone('8801912345678')).toBe('01912345678');
    expect(normalizeBdPhone('+880 1312-345 678')).toBe('01312345678');

    expect(isValidBdPhone('01312345678')).toBe(true);
    expect(isValidBdPhone('+8801512345678')).toBe(true);
    expect(isValidBdPhone('8801612345678')).toBe(true);
  });

  it('rejects invalid operator prefixes and wrong lengths', () => {
    expect(isValidBdPhone('01212345678')).toBe(false);
    expect(isValidBdPhone('01112345678')).toBe(false);
    expect(isValidBdPhone('01012345678')).toBe(false);
    expect(isValidBdPhone('0171234567')).toBe(false);
    expect(isValidBdPhone('017123456789')).toBe(false);
    expect(isValidBdPhone('+14155552671')).toBe(false);
  });
});

describe('Slug sanitizer, reserved words, and Bangla fallback', () => {
  it('sanitizes strings to lowercase a-z0-9 and single dashes without leading dashes', () => {
    expect(sanitizeSlug('  Utsab Architects BD!  ')).toBe('utsab-architects-bd');
    expect(sanitizeSlug('উৎসব Events & Decor')).toBe('events-decor');
    expect(sanitizeSlug('---My---Agency---')).toBe('my-agency');
  });

  it('falls back cleanly for pure Bangla or non-ASCII names without leading dash', () => {
    const companySuggested = suggestSlugFromName('উৎসব আর্কিটেক্টস', 'company');
    const vendorSuggested = suggestSlugFromName('নবাব ক্যাটারিং', 'vendor');

    expect(companySuggested).toBe('company-profile');
    expect(vendorSuggested).toBe('vendor-profile');
    expect(companySuggested.startsWith('-')).toBe(false);
    expect(vendorSuggested.startsWith('-')).toBe(false);
  });

  it('blocks all 14 reserved words case-insensitively', () => {
    expect(RESERVED_SLUGS).toEqual([
      'admin',
      'host',
      'company',
      'vendor',
      'api',
      'login',
      'register',
      'settings',
      'pricing',
      'companies',
      'vendors',
      'messages',
      'notifications',
      'payments',
    ]);

    for (const word of RESERVED_SLUGS) {
      expect(isReservedSlug(word)).toBe(true);
      expect(isReservedSlug(word.toUpperCase())).toBe(true);
    }

    expect(suggestSlugFromName('Admin', 'company')).toBe('admin-bd');
  });
});

describe('Host, Company, Vendor, and Admin Review Zod schemas', () => {
  it('validates and normalizes Host profile input and rejects mismatched district', () => {
    const valid = updateHostProfileSchema.safeParse({
      fullName: 'Farhana Rahman',
      phone: '+880 1711-223344',
      division: 'Dhaka',
      district: 'Dhaka',
      avatarUrl: '',
    });

    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.phone).toBe('01711223344');
      expect(valid.data.avatarUrl).toBeNull();
    }

    const mismatched = updateHostProfileSchema.safeParse({
      fullName: 'Farhana Rahman',
      phone: '01711223344',
      division: 'Dhaka',
      district: 'Sylhet',
    });
    expect(mismatched.success).toBe(false);
  });

  it('validates Company profile schema and blocks reserved or malformed slugs', () => {
    const validCompany = updateCompanyProfileSchema.safeParse({
      companyName: 'Utsab Architects BD',
      slug: 'utsab-architects-bd',
      tagline: 'Luxury weddings across Bangladesh',
      description: 'Full-service planning',
      establishedYear: '2018',
      teamSize: '24',
      division: 'Dhaka',
      district: 'Dhaka',
      address: 'Banani Road 11',
      serviceAreas: ['Dhaka', 'Chattogram', 'Dhaka'],
      tradeLicenseNo: 'TL-2026-001',
      tinNo: 'TIN-123456',
      portfolioImages: [],
    });

    expect(validCompany.success).toBe(true);
    if (validCompany.success) {
      expect(validCompany.data.establishedYear).toBe(2018);
      expect(validCompany.data.teamSize).toBe(24);
      expect(validCompany.data.serviceAreas).toEqual(['Dhaka', 'Chattogram']);
    }

    const reservedSlugAttempt = updateCompanyProfileSchema.safeParse({
      companyName: 'Companies Agency',
      slug: 'companies',
      division: 'Dhaka',
      district: 'Dhaka',
      serviceAreas: ['Dhaka'],
    });
    expect(reservedSlugAttempt.success).toBe(false);

    const shortSlugAttempt = updateCompanyProfileSchema.safeParse({
      companyName: 'AB',
      slug: 'ab',
      division: 'Dhaka',
      district: 'Dhaka',
      serviceAreas: ['Dhaka'],
    });
    expect(shortSlugAttempt.success).toBe(false);
  });

  it('validates Vendor profile schema including primaryCategoryId UUID', () => {
    const validVendor = updateVendorProfileSchema.safeParse({
      businessName: 'Nawab Catering',
      slug: 'nawab-catering',
      primaryCategoryId: '11111111-2222-4333-8444-555555555555',
      division: 'Chattogram',
      district: 'Chattogram',
      serviceAreas: ['Chattogram'],
      nidOrTradeLicenseNo: '1990123456789',
    });
    expect(validVendor.success).toBe(true);

    const missingCategory = updateVendorProfileSchema.safeParse({
      businessName: 'Nawab Catering',
      slug: 'nawab-catering',
      primaryCategoryId: '',
      division: 'Chattogram',
      district: 'Chattogram',
      serviceAreas: ['Chattogram'],
    });
    expect(missingCategory.success).toBe(false);
  });

  it('requires non-empty rejection reason on adminReviewVerification reject', () => {
    const approveOk = adminReviewVerificationSchema.safeParse({
      entityType: 'company',
      entityId: '11111111-2222-4333-8444-555555555555',
      decision: 'verified',
      reason: '',
    });
    expect(approveOk.success).toBe(true);

    const rejectMissingReason = adminReviewVerificationSchema.safeParse({
      entityType: 'company',
      entityId: '11111111-2222-4333-8444-555555555555',
      decision: 'rejected',
      reason: '  ',
    });
    expect(rejectMissingReason.success).toBe(false);

    const rejectWithReason = adminReviewVerificationSchema.safeParse({
      entityType: 'vendor',
      entityId: '11111111-2222-4333-8444-555555555555',
      decision: 'rejected',
      reason: 'NID back image is cropped',
    });
    expect(rejectWithReason.success).toBe(true);
  });
});

describe('Required KYC document types per role (Decision D2)', () => {
  it('requires nid_front, nid_back, and trade_license for companies', () => {
    expect(
      getMissingRequiredDocTypes('company', ['nid_front', 'nid_back'])
    ).toEqual(['trade_license']);
    expect(
      hasAllRequiredDocuments('company', ['nid_front', 'nid_back'])
    ).toBe(false);
    expect(
      hasAllRequiredDocuments('company', [
        'nid_front',
        'nid_back',
        'trade_license',
      ])
    ).toBe(true);
  });

  it('requires nid_front and nid_back for vendors (trade_license & portfolio_proof optional)', () => {
    expect(getMissingRequiredDocTypes('vendor', ['nid_front'])).toEqual([
      'nid_back',
    ]);
    expect(hasAllRequiredDocuments('vendor', ['nid_front'])).toBe(false);
    expect(
      hasAllRequiredDocuments('vendor', ['nid_front', 'nid_back'])
    ).toBe(true);
  });
});
