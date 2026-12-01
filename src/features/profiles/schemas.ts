import { z } from 'zod';
import {
  BD_DIVISION_NAMES,
  isValidDistrictForDivision,
  isValidDivision,
  type BdDivisionName,
} from '@/lib/constants/bd-locations';
import type { DocumentType } from '@/lib/supabase/database.types';
import {
  S2_PRIVATE_DOC_BUCKETS,
  VERIFICATION_DOC_ALLOWED_MIME_TYPES,
  VERIFICATION_DOC_MAX_BYTES,
} from '@/lib/utils/storage-safety';

export const BD_PHONE_REGEX = /^01[3-9]\d{8}$/;

export function normalizeBdPhone(raw: string): string {
  const compact = raw.trim().replace(/[\s\-()]/g, '');
  if (compact.startsWith('+880')) {
    return `0${compact.slice(4)}`;
  }
  if (compact.startsWith('880') && compact.length === 13) {
    return `0${compact.slice(3)}`;
  }
  return compact;
}

export function isValidBdPhone(raw: string): boolean {
  return BD_PHONE_REGEX.test(normalizeBdPhone(raw));
}

export const RESERVED_SLUGS = [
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
] as const;

const RESERVED_SLUG_SET = new Set<string>(RESERVED_SLUGS);

export const SLUG_REGEX = /^(?!.*--)[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/;

export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUG_SET.has(slug.trim().toLowerCase());
}

export function sanitizeSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');

  return cleaned;
}

export function suggestSlugFromName(
  name: string,
  fallbackPrefix: 'company' | 'vendor' = 'company'
): string {
  const base = sanitizeSlug(name);
  if (!base || !/[a-z]/.test(base)) {
    return `${fallbackPrefix}-profile`;
  }
  if (base.length < 3) {
    return `${base}-${fallbackPrefix}`.slice(0, 60);
  }
  if (isReservedSlug(base)) {
    return `${base}-${fallbackPrefix === 'company' ? 'bd' : 'pro'}`.slice(0, 60);
  }
  return base;
}

export const COMPANY_DOCUMENT_TYPES = [
  'nid_front',
  'nid_back',
  'trade_license',
  'tin_certificate',
] as const satisfies readonly DocumentType[];

export const COMPANY_REQUIRED_DOCUMENT_TYPES = [
  'nid_front',
  'nid_back',
  'trade_license',
] as const satisfies readonly DocumentType[];

export const VENDOR_DOCUMENT_TYPES = [
  'nid_front',
  'nid_back',
  'trade_license',
  'portfolio_proof',
] as const satisfies readonly DocumentType[];

export const VENDOR_REQUIRED_DOCUMENT_TYPES = [
  'nid_front',
  'nid_back',
] as const satisfies readonly DocumentType[];

export function getAllowedDocumentTypesForRole(
  role: 'company' | 'vendor'
): readonly DocumentType[] {
  return role === 'company' ? COMPANY_DOCUMENT_TYPES : VENDOR_DOCUMENT_TYPES;
}

export function getRequiredDocumentTypesForRole(
  role: 'company' | 'vendor'
): readonly DocumentType[] {
  return role === 'company'
    ? COMPANY_REQUIRED_DOCUMENT_TYPES
    : VENDOR_REQUIRED_DOCUMENT_TYPES;
}

export function getMissingRequiredDocTypes(
  role: 'company' | 'vendor',
  uploadedDocTypes: Iterable<DocumentType>
): DocumentType[] {
  const uploadedSet = new Set<DocumentType>(uploadedDocTypes);
  const required = getRequiredDocumentTypesForRole(role);
  return required.filter((docType) => !uploadedSet.has(docType));
}

export function hasAllRequiredDocuments(
  role: 'company' | 'vendor',
  uploadedDocTypes: Iterable<DocumentType>
): boolean {
  return getMissingRequiredDocTypes(role, uploadedDocTypes).length === 0;
}

export interface ProfileValidationMessages {
  fullNameMin: string;
  fullNameMax: string;
  phoneInvalid: string;
  divisionRequired: string;
  districtRequired: string;
  districtMismatch: string;
  companyNameMin: string;
  companyNameMax: string;
  businessNameMin: string;
  businessNameMax: string;
  slugMin: string;
  slugMax: string;
  slugFormat: string;
  slugReserved: string;
  categoryRequired: string;
  taglineMax: string;
  descriptionMax: string;
  addressMax: string;
  establishedYearRange: string;
  teamSizeRange: string;
  serviceAreasMin: string;
  serviceAreasInvalid: string;
  licenseMax: string;
  tinMax: string;
  imageUrlInvalid: string;
  rejectReasonRequired: string;
  rejectReasonMax: string;
}

export const DEFAULT_PROFILE_VALIDATION_MESSAGES: ProfileValidationMessages = {
  fullNameMin: 'Full name must be at least 2 characters',
  fullNameMax: 'Full name must be at most 100 characters',
  phoneInvalid: 'Enter a valid Bangladesh mobile number (e.g. 01712345678)',
  divisionRequired: 'Select a Bangladesh division',
  districtRequired: 'Select a district',
  districtMismatch: 'Selected district does not belong to the chosen division',
  companyNameMin: 'Company name must be at least 2 characters',
  companyNameMax: 'Company name must be at most 120 characters',
  businessNameMin: 'Business name must be at least 2 characters',
  businessNameMax: 'Business name must be at most 120 characters',
  slugMin: 'Profile URL slug must be at least 3 characters',
  slugMax: 'Profile URL slug must be at most 60 characters',
  slugFormat:
    'Slug may contain only lowercase English letters, numbers, and single hyphens',
  slugReserved: 'This URL slug is reserved by PlanKori. Choose another one',
  categoryRequired: 'Select a primary vendor service category',
  taglineMax: 'Tagline must be at most 160 characters',
  descriptionMax: 'Description must be at most 3,000 characters',
  addressMax: 'Address must be at most 300 characters',
  establishedYearRange: 'Established year must be between 1971 and current year',
  teamSizeRange: 'Team size must be between 1 and 10,000',
  serviceAreasMin: 'Select at least one service division',
  serviceAreasInvalid: 'Select valid Bangladesh divisions only',
  licenseMax: 'License / NID number must be at most 80 characters',
  tinMax: 'TIN number must be at most 60 characters',
  imageUrlInvalid: 'Invalid uploaded image URL',
  rejectReasonRequired: 'Provide a clear rejection reason (at least 3 characters)',
  rejectReasonMax: 'Rejection reason must be at most 500 characters',
};

function buildSlugFieldSchema(msgs: ProfileValidationMessages) {
  return z
    .string()
    .trim()
    .toLowerCase()
    .min(3, msgs.slugMin)
    .max(60, msgs.slugMax)
    .regex(SLUG_REGEX, msgs.slugFormat)
    .refine((val) => !isReservedSlug(val), {
      message: msgs.slugReserved,
    });
}

function optionalTrimmedString(maxLen: number, maxMessage: string) {
  return z
    .string()
    .trim()
    .max(maxLen, maxMessage)
    .optional()
    .nullable()
    .transform((val) => (val && val.length > 0 ? val : null));
}

function optionalNullableInt(min: number, max: number, rangeMessage: string) {
  return z
    .union([z.number(), z.string(), z.null(), z.undefined()])
    .transform((val, ctx) => {
      if (val === null || val === undefined || val === '') {
        return null;
      }
      const parsed = typeof val === 'number' ? val : Number(val);
      if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
        ctx.addIssue({
          code: 'custom',
          message: rangeMessage,
        });
        return z.NEVER;
      }
      return parsed;
    });
}

export function createUpdateHostProfileSchema(
  msgs: ProfileValidationMessages = DEFAULT_PROFILE_VALIDATION_MESSAGES
) {
  return z
    .object({
      fullName: z
        .string()
        .trim()
        .min(2, msgs.fullNameMin)
        .max(100, msgs.fullNameMax),
      phone: z
        .string()
        .trim()
        .transform(normalizeBdPhone)
        .refine((val) => BD_PHONE_REGEX.test(val), {
          message: msgs.phoneInvalid,
        }),
      division: z
        .string()
        .trim()
        .refine((val): val is BdDivisionName => isValidDivision(val), {
          message: msgs.divisionRequired,
        }),
      district: z.string().trim().min(1, msgs.districtRequired),
      avatarUrl: optionalTrimmedString(500, msgs.imageUrlInvalid),
    })
    .superRefine((data, ctx) => {
      if (
        isValidDivision(data.division) &&
        !isValidDistrictForDivision(data.division, data.district)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['district'],
          message: msgs.districtMismatch,
        });
      }
    });
}

export function createUpdateCompanyProfileSchema(
  msgs: ProfileValidationMessages = DEFAULT_PROFILE_VALIDATION_MESSAGES
) {
  const currentYear = new Date().getFullYear();
  const maxYear = Math.min(2100, Math.max(2026, currentYear));

  return z
    .object({
      companyName: z
        .string()
        .trim()
        .min(2, msgs.companyNameMin)
        .max(120, msgs.companyNameMax),
      slug: buildSlugFieldSchema(msgs),
      tagline: optionalTrimmedString(160, msgs.taglineMax),
      description: optionalTrimmedString(3000, msgs.descriptionMax),
      establishedYear: optionalNullableInt(
        1971,
        maxYear,
        msgs.establishedYearRange
      ),
      teamSize: optionalNullableInt(1, 10000, msgs.teamSizeRange),
      division: z
        .string()
        .trim()
        .refine((val): val is BdDivisionName => isValidDivision(val), {
          message: msgs.divisionRequired,
        }),
      district: z.string().trim().min(1, msgs.districtRequired),
      address: optionalTrimmedString(300, msgs.addressMax),
      serviceAreas: z
        .array(z.string().trim())
        .min(1, msgs.serviceAreasMin)
        .max(BD_DIVISION_NAMES.length, msgs.serviceAreasInvalid)
        .refine((items) => items.every((item) => isValidDivision(item)), {
          message: msgs.serviceAreasInvalid,
        })
        .transform((items) => Array.from(new Set(items))),
      tradeLicenseNo: optionalTrimmedString(80, msgs.licenseMax),
      tinNo: optionalTrimmedString(60, msgs.tinMax),
      logoUrl: optionalTrimmedString(500, msgs.imageUrlInvalid),
      coverUrl: optionalTrimmedString(500, msgs.imageUrlInvalid),
      portfolioImages: z
        .array(z.string().trim().min(1, msgs.imageUrlInvalid).max(500, msgs.imageUrlInvalid))
        .max(50)
        .default([])
        .transform((urls) => Array.from(new Set(urls))),
    })
    .superRefine((data, ctx) => {
      if (
        isValidDivision(data.division) &&
        !isValidDistrictForDivision(data.division, data.district)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['district'],
          message: msgs.districtMismatch,
        });
      }
    });
}

export function createUpdateVendorProfileSchema(
  msgs: ProfileValidationMessages = DEFAULT_PROFILE_VALIDATION_MESSAGES
) {
  return z
    .object({
      businessName: z
        .string()
        .trim()
        .min(2, msgs.businessNameMin)
        .max(120, msgs.businessNameMax),
      slug: buildSlugFieldSchema(msgs),
      primaryCategoryId: z.string().uuid(msgs.categoryRequired),
      tagline: optionalTrimmedString(160, msgs.taglineMax),
      description: optionalTrimmedString(3000, msgs.descriptionMax),
      division: z
        .string()
        .trim()
        .refine((val): val is BdDivisionName => isValidDivision(val), {
          message: msgs.divisionRequired,
        }),
      district: z.string().trim().min(1, msgs.districtRequired),
      address: optionalTrimmedString(300, msgs.addressMax),
      serviceAreas: z
        .array(z.string().trim())
        .min(1, msgs.serviceAreasMin)
        .max(BD_DIVISION_NAMES.length, msgs.serviceAreasInvalid)
        .refine((items) => items.every((item) => isValidDivision(item)), {
          message: msgs.serviceAreasInvalid,
        })
        .transform((items) => Array.from(new Set(items))),
      nidOrTradeLicenseNo: optionalTrimmedString(80, msgs.licenseMax),
      tinNo: optionalTrimmedString(60, msgs.tinMax),
      logoUrl: optionalTrimmedString(500, msgs.imageUrlInvalid),
      coverUrl: optionalTrimmedString(500, msgs.imageUrlInvalid),
    })
    .superRefine((data, ctx) => {
      if (
        isValidDivision(data.division) &&
        !isValidDistrictForDivision(data.division, data.district)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['district'],
          message: msgs.districtMismatch,
        });
      }
    });
}

export const submitVerificationDocumentSchema = z.object({
  docType: z.enum([
    'nid_front',
    'nid_back',
    'trade_license',
    'tin_certificate',
    'portfolio_proof',
  ]),
  filePath: z.string().trim().min(5).max(300),
  fileName: z
    .string()
    .trim()
    .min(1, 'File name is required')
    .max(180, 'File name is too long'),
  mimeType: z
    .enum(VERIFICATION_DOC_ALLOWED_MIME_TYPES)
    .optional(),
  fileSizeBytes: z
    .number()
    .int()
    .positive()
    .max(VERIFICATION_DOC_MAX_BYTES)
    .optional(),
});

export const getPrivateDocumentSignedUrlSchema = z.object({
  bucket: z.enum(S2_PRIVATE_DOC_BUCKETS),
  filePath: z.string().trim().min(5).max(300),
});

export function createAdminReviewVerificationSchema(
  msgs: Pick<
    ProfileValidationMessages,
    'rejectReasonRequired' | 'rejectReasonMax'
  > = DEFAULT_PROFILE_VALIDATION_MESSAGES
) {
  return z
    .object({
      entityType: z.enum(['company', 'vendor']),
      entityId: z.string().uuid(),
      decision: z.enum(['verified', 'rejected']),
      reason: z
        .string()
        .trim()
        .max(500, msgs.rejectReasonMax)
        .optional()
        .nullable()
        .transform((val) => (val && val.length > 0 ? val : null)),
    })
    .superRefine((data, ctx) => {
      if (
        data.decision === 'rejected' &&
        (!data.reason || data.reason.trim().length < 3)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['reason'],
          message: msgs.rejectReasonRequired,
        });
      }
    });
}

export const updateHostProfileSchema = createUpdateHostProfileSchema();
export const updateCompanyProfileSchema = createUpdateCompanyProfileSchema();
export const updateVendorProfileSchema = createUpdateVendorProfileSchema();
export const adminReviewVerificationSchema =
  createAdminReviewVerificationSchema();

export type UpdateHostProfileInput = z.input<typeof updateHostProfileSchema>;
export type UpdateHostProfileParsed = z.output<typeof updateHostProfileSchema>;

export type UpdateCompanyProfileInput = z.input<
  typeof updateCompanyProfileSchema
>;
export type UpdateCompanyProfileParsed = z.output<
  typeof updateCompanyProfileSchema
>;

export type UpdateVendorProfileInput = z.input<
  typeof updateVendorProfileSchema
>;
export type UpdateVendorProfileParsed = z.output<
  typeof updateVendorProfileSchema
>;

export type SubmitVerificationDocumentInput = z.infer<
  typeof submitVerificationDocumentSchema
>;
export type GetPrivateDocumentSignedUrlInput = z.infer<
  typeof getPrivateDocumentSignedUrlSchema
>;
export type AdminReviewVerificationInput = z.input<
  typeof adminReviewVerificationSchema
>;
