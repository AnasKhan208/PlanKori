import { z } from 'zod';
import {
  isValidDistrictForDivision,
  isValidDivision,
} from '@/lib/constants/bd-locations';
import type {
  AvailabilityStatus,
  PlanTier,
  PricingUnit,
} from '@/lib/supabase/database.types';
import {
  AVAILABILITY_MAX_BULK_DATES,
  AVAILABILITY_MAX_WINDOW_DAYS,
  getTodayInDhaka,
  isDateWithinAvailabilityWindow,
  isValidIsoDateString,
} from '@/lib/utils/date';

export const PRICING_UNITS = [
  'per_event',
  'per_day',
  'per_plate',
  'per_hour',
  'custom',
] as const satisfies readonly PricingUnit[];

export const MUTABLE_AVAILABILITY_STATUSES = [
  'available',
  'tentative',
  'blocked',
] as const satisfies readonly Exclude<AvailabilityStatus, 'booked'>[];

export const VENDOR_DIRECTORY_SORTS = [
  'relevance',
  'rating',
  'price_asc',
] as const;

export type VendorDirectorySort = (typeof VENDOR_DIRECTORY_SORTS)[number];

export const VENDOR_SERVICE_TITLE_MIN = 3;
export const VENDOR_SERVICE_TITLE_MAX = 120;
export const VENDOR_SERVICE_DESC_MIN = 20;
export const VENDOR_SERVICE_DESC_MAX = 3000;
export const VENDOR_SERVICE_MAX_PRICE = 99_999_999.99;
export const VENDOR_SERVICE_MAX_INCLUSIONS = 20;
export const VENDOR_SERVICE_INCLUSION_MAX_CHARS = 200;
export const VENDOR_SERVICE_MAX_NON_DELETED = 30;
export const VENDOR_SERVICE_MAX_IMAGES_ABSOLUTE = 10;
export const VENDOR_AVAILABILITY_NOTE_MAX_CHARS = 300;
export const VENDOR_DIRECTORY_PAGE_SIZE = 12;

export function getVendorImageLimitByPlanTier(
  tier: PlanTier | null | undefined
): number {
  switch (tier) {
    case 'premium':
      return 10;
    case 'basic':
      return 6;
    case 'free':
    default:
      return 4;
  }
}

export function getVendorActiveServiceLimitByPlanTier(
  tier: PlanTier | null | undefined
): number | null {
  switch (tier) {
    case 'premium':
      return null;
    case 'basic':
      return 10;
    case 'free':
    default:
      return 2;
  }
}

export function isVendorOverActiveServiceCap(
  activeCount: number,
  maxActiveServices: number | null
): boolean {
  if (maxActiveServices === null) {
    return false;
  }
  return activeCount > maxActiveServices;
}

export function normalizeVendorDirectorySort(
  raw: string | null | undefined
): VendorDirectorySort {
  if (raw === 'rating' || raw === 'price_asc' || raw === 'relevance') {
    return raw;
  }
  return 'relevance';
}

export interface VendorValidationMessages {
  categoryRequired: string;
  titleMin: string;
  titleMax: string;
  descriptionMin: string;
  descriptionMax: string;
  pricingUnitInvalid: string;
  basePriceInvalid: string;
  basePriceDecimals: string;
  minOrderQtyInvalid: string;
  maxCapacityInvalid: string;
  maxCapacityOrder: string;
  inclusionsMax: string;
  inclusionItemLength: string;
  imageUrlInvalid: string;
  availabilityDatesMin: string;
  availabilityDatesMax: string;
  availabilityDateWindow: string;
  availabilityStatusInvalid: string;
  availabilityNoteMax: string;
}

function hasAtMostTwoDecimals(val: number): boolean {
  if (!Number.isFinite(val)) return false;
  const fixed = val.toFixed(2);
  return Math.abs(val - Number(fixed)) < 1e-9;
}

export function createUpsertVendorServiceSchema(
  messages: VendorValidationMessages
) {
  return z
    .object({
      serviceId: z.string().uuid().optional(),
      categoryId: z.string().uuid({ message: messages.categoryRequired }),
      title: z
        .string()
        .trim()
        .min(VENDOR_SERVICE_TITLE_MIN, { message: messages.titleMin })
        .max(VENDOR_SERVICE_TITLE_MAX, { message: messages.titleMax }),
      description: z
        .string()
        .trim()
        .min(VENDOR_SERVICE_DESC_MIN, { message: messages.descriptionMin })
        .max(VENDOR_SERVICE_DESC_MAX, { message: messages.descriptionMax }),
      pricingUnit: z.enum(PRICING_UNITS, {
        message: messages.pricingUnitInvalid,
      }),
      basePrice: z
        .number({ message: messages.basePriceInvalid })
        .finite({ message: messages.basePriceInvalid })
        .min(0, { message: messages.basePriceInvalid })
        .max(VENDOR_SERVICE_MAX_PRICE, { message: messages.basePriceInvalid })
        .refine(hasAtMostTwoDecimals, {
          message: messages.basePriceDecimals,
        }),
      minOrderQty: z
        .number({ message: messages.minOrderQtyInvalid })
        .int({ message: messages.minOrderQtyInvalid })
        .min(1, { message: messages.minOrderQtyInvalid })
        .max(1_000_000, { message: messages.minOrderQtyInvalid }),
      maxCapacity: z
        .number({ message: messages.maxCapacityInvalid })
        .int({ message: messages.maxCapacityInvalid })
        .min(1, { message: messages.maxCapacityInvalid })
        .max(10_000_000, { message: messages.maxCapacityInvalid })
        .nullable(),
      inclusions: z
        .array(
          z
            .string()
            .trim()
            .min(1, { message: messages.inclusionItemLength })
            .max(VENDOR_SERVICE_INCLUSION_MAX_CHARS, {
              message: messages.inclusionItemLength,
            })
        )
        .max(VENDOR_SERVICE_MAX_INCLUSIONS, {
          message: messages.inclusionsMax,
        }),
      portfolioImages: z
        .array(z.string().trim().min(1, { message: messages.imageUrlInvalid }))
        .max(VENDOR_SERVICE_MAX_IMAGES_ABSOLUTE, {
          message: messages.imageUrlInvalid,
        }),
      isActive: z.boolean(),
    })
    .superRefine((data, ctx) => {
      if (
        data.maxCapacity !== null &&
        data.maxCapacity < data.minOrderQty
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['maxCapacity'],
          message: messages.maxCapacityOrder,
        });
      }
    });
}

export type UpsertVendorServiceInput = z.infer<
  ReturnType<typeof createUpsertVendorServiceSchema>
>;

export const setVendorServiceActiveSchema = z.object({
  serviceId: z.string().uuid(),
  isActive: z.boolean(),
});

export const archiveVendorServiceSchema = z.object({
  serviceId: z.string().uuid(),
});

export function createSetVendorAvailabilitySchema(
  messages: Pick<
    VendorValidationMessages,
    | 'availabilityDatesMin'
    | 'availabilityDatesMax'
    | 'availabilityDateWindow'
    | 'availabilityStatusInvalid'
    | 'availabilityNoteMax'
  >,
  now: Date = new Date()
) {
  return z.object({
    dates: z
      .array(z.string())
      .min(1, { message: messages.availabilityDatesMin })
      .max(AVAILABILITY_MAX_BULK_DATES, {
        message: messages.availabilityDatesMax,
      })
      .superRefine((dates, ctx) => {
        for (let i = 0; i < dates.length; i += 1) {
          const d = dates[i] ?? '';
          if (
            !isDateWithinAvailabilityWindow(
              d,
              AVAILABILITY_MAX_WINDOW_DAYS,
              now
            )
          ) {
            ctx.addIssue({
              code: 'custom',
              path: [i],
              message: messages.availabilityDateWindow,
            });
            break;
          }
        }
      })
      .transform((dates) => Array.from(new Set(dates)).sort()),
    status: z.enum(MUTABLE_AVAILABILITY_STATUSES, {
      message: messages.availabilityStatusInvalid,
    }),
    note: z
      .string()
      .trim()
      .max(VENDOR_AVAILABILITY_NOTE_MAX_CHARS, {
        message: messages.availabilityNoteMax,
      })
      .nullable()
      .optional()
      .transform((val) => {
        if (!val) return null;
        return val.length > 0 ? val : null;
      }),
  });
}

export interface ParsedVendorDirectorySearchParams {
  q: string;
  category: string;
  division: string;
  district: string;
  priceMin: number | null;
  priceMax: number | null;
  pricingUnit: PricingUnit | null;
  minRating: number | null;
  date: string;
  sort: VendorDirectorySort;
  page: number;
}

export interface RawVendorDirectorySearchParams {
  q?: string | string[];
  category?: string | string[];
  division?: string | string[];
  district?: string | string[];
  priceMin?: string | string[];
  priceMax?: string | string[];
  pricingUnit?: string | string[];
  minRating?: string | string[];
  date?: string | string[];
  sort?: string | string[];
  page?: string | string[];
}

function firstParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    return typeof value[0] === 'string' ? value[0] : '';
  }
  return typeof value === 'string' ? value : '';
}

const SLUG_SAFE_SCHEMA = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9-]{1,64}$/);

function parseOptionalPositivePrice(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (
    !Number.isFinite(parsed) ||
    parsed < 0 ||
    parsed > VENDOR_SERVICE_MAX_PRICE
  ) {
    return null;
  }
  return Math.round(parsed * 100) / 100;
}

/**
 * Safely parses URL searchParams for `/vendors` with Zod-backed validation.
 * Invalid, out-of-range, or past-date values gracefully fall back to defaults.
 */
export function parseVendorDirectorySearchParams(
  raw: RawVendorDirectorySearchParams,
  now: Date = new Date()
): ParsedVendorDirectorySearchParams {
  const q = firstParam(raw.q).trim().slice(0, 100);

  const catRaw = firstParam(raw.category);
  const catParsed = SLUG_SAFE_SCHEMA.safeParse(catRaw);
  const category = catParsed.success ? catParsed.data : '';

  const divRaw = firstParam(raw.division).trim();
  const division = isValidDivision(divRaw) ? divRaw : '';

  const distRaw = firstParam(raw.district).trim();
  const district =
    division && distRaw && isValidDistrictForDivision(division, distRaw)
      ? distRaw
      : '';

  const priceMin = parseOptionalPositivePrice(firstParam(raw.priceMin));
  let priceMax = parseOptionalPositivePrice(firstParam(raw.priceMax));
  if (priceMin !== null && priceMax !== null && priceMax < priceMin) {
    priceMax = null;
  }

  const unitRaw = firstParam(raw.pricingUnit).trim();
  const unitParsed = z.enum(PRICING_UNITS).safeParse(unitRaw);
  const pricingUnit = unitParsed.success ? unitParsed.data : null;

  const ratingRaw = firstParam(raw.minRating).trim();
  let minRating: number | null = null;
  if (ratingRaw) {
    const num = Number(ratingRaw);
    if (Number.isFinite(num) && num >= 0 && num <= 5) {
      minRating = Math.round(num * 10) / 10;
    }
  }

  const dateRaw = firstParam(raw.date).trim();
  const todayDhaka = getTodayInDhaka(now);
  const date =
    isValidIsoDateString(dateRaw) && dateRaw >= todayDhaka ? dateRaw : '';

  const sort = normalizeVendorDirectorySort(firstParam(raw.sort));

  const pageRaw = firstParam(raw.page).trim();
  const pageNum = Number(pageRaw);
  const page =
    Number.isInteger(pageNum) && pageNum >= 1 && pageNum <= 10_000
      ? pageNum
      : 1;

  return {
    q,
    category,
    division,
    district,
    priceMin,
    priceMax,
    pricingUnit,
    minRating,
    date,
    sort,
    page,
  };
}
