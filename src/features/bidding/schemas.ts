import { z } from 'zod';
import {
  isValidDistrictForDivision,
  isValidDivision,
} from '@/lib/constants/bd-locations';
import {
  isValidBidValidUntil,
  isValidIsoDateString,
} from '@/lib/utils/date';

export const BID_JSON_MAX_CHARS = 20_000;
export const BID_PACKAGE_MIN_ITEMS = 1;
export const BID_PACKAGE_MAX_ITEMS = 30;
export const BID_TIMELINE_MAX_ITEMS = 15;
export const JOB_BOARD_PAGE_SIZE = 20;
export const HOST_NOTES_MAX_LEN = 2000;
export const DECLINE_REASON_MAX_LEN = 300;

export const JOB_BOARD_TABS = ['all', 'invited'] as const;
export type JobBoardTab = (typeof JOB_BOARD_TABS)[number];

export const HOST_BID_SORT_OPTIONS = [
  'price_asc',
  'price_desc',
  'rating_desc',
] as const;
export type HostBidSort = (typeof HOST_BID_SORT_OPTIONS)[number];

export const JOB_BOARD_SORT_OPTIONS = [
  'newest',
  'deadline',
  'budget_high',
] as const;
export type JobBoardSort = (typeof JOB_BOARD_SORT_OPTIONS)[number];

export interface BidValidationMessages {
  proposedAmountInvalid: string;
  proposedAmountDecimals: string;
  coverLetterMin: string;
  coverLetterMax: string;
  packageMinItems: string;
  packageMaxItems: string;
  packageSizeExceeded: string;
  packageItemTitleMin: string;
  packageItemTitleMax: string;
  packageItemDescMax: string;
  packageItemQtyInvalid: string;
  packageItemUnitPriceInvalid: string;
  packageItemUnitPriceDecimals: string;
  timelineMaxItems: string;
  timelineSizeExceeded: string;
  timelineTitleMin: string;
  timelineTitleMax: string;
  timelineDueDateInvalid: string;
  timelineNotesMax: string;
  validUntilInvalid: string;
  validUntilBounds: string;
  hostNotesMax?: string;
  declineReasonMax?: string;
}

export const DEFAULT_BID_VALIDATION_MESSAGES: BidValidationMessages = {
  proposedAmountInvalid: 'Proposed amount must be greater than 0 BDT',
  proposedAmountDecimals: 'BDT amount can have at most 2 decimal places',
  coverLetterMin: 'Cover letter must be at least 50 characters',
  coverLetterMax: 'Cover letter must be at most 3,000 characters',
  packageMinItems: 'Add at least 1 package line item',
  packageMaxItems: 'At most 30 package line items are allowed',
  packageSizeExceeded: 'Package details exceed the 20,000-character limit',
  packageItemTitleMin: 'Line item title is required',
  packageItemTitleMax: 'Line item title must be at most 120 characters',
  packageItemDescMax: 'Line item description must be at most 500 characters',
  packageItemQtyInvalid: 'Quantity must be a whole number between 1 and 10,000',
  packageItemUnitPriceInvalid: 'Unit price must be 0 or greater',
  packageItemUnitPriceDecimals: 'Unit price can have at most 2 decimal places',
  timelineMaxItems: 'At most 15 timeline milestones are allowed',
  timelineSizeExceeded: 'Proposed timeline exceeds the 20,000-character limit',
  timelineTitleMin: 'Milestone title is required',
  timelineTitleMax: 'Milestone title must be at most 120 characters',
  timelineDueDateInvalid: 'Enter a valid milestone date (YYYY-MM-DD)',
  timelineNotesMax: 'Milestone notes must be at most 300 characters',
  validUntilInvalid: 'Enter a valid bid expiration date and time',
  validUntilBounds:
    'Bid validity must be after the bidding deadline and not later than 00:00 (Asia/Dhaka) on the event date',
  hostNotesMax: 'Host notes must be at most 2,000 characters',
  declineReasonMax: 'Decline reason must be at most 300 characters',
};

function hasAtMostTwoDecimals(value: number): boolean {
  if (!Number.isFinite(value)) {
    return false;
  }
  const scaled = value * 100;
  return Math.abs(scaled - Math.round(scaled)) < 1e-6;
}

export function roundBdt(value: number): number {
  return Math.round(value * 100) / 100;
}

export interface PackageLineItem {
  title: string;
  description: string;
  quantity: number;
  unit_price: number;
}

export interface TimelineItem {
  title: string;
  due_date: string | null;
  notes: string;
}

export interface BidPayloadContext {
  biddingDeadline?: string;
  eventDate?: string;
}

export function createPackageLineItemSchema(
  msgs: BidValidationMessages = DEFAULT_BID_VALIDATION_MESSAGES
) {
  return z.object({
    title: z
      .string()
      .trim()
      .min(1, msgs.packageItemTitleMin)
      .max(120, msgs.packageItemTitleMax),
    description: z
      .string()
      .trim()
      .max(500, msgs.packageItemDescMax)
      .optional()
      .nullable()
      .transform((val) => val ?? ''),
    quantity: z
      .union([z.number(), z.string()])
      .transform((val, ctx) => {
        const num = typeof val === 'number' ? val : Number(String(val).trim());
        if (!Number.isInteger(num) || num < 1 || num > 10_000) {
          ctx.addIssue({ code: 'custom', message: msgs.packageItemQtyInvalid });
          return z.NEVER;
        }
        return num;
      }),
    unit_price: z
      .union([z.number(), z.string()])
      .transform((val, ctx) => {
        const num = typeof val === 'number' ? val : Number(String(val).trim());
        if (!Number.isFinite(num) || num < 0 || num > 9_999_999_999.99) {
          ctx.addIssue({
            code: 'custom',
            message: msgs.packageItemUnitPriceInvalid,
          });
          return z.NEVER;
        }
        if (!hasAtMostTwoDecimals(num)) {
          ctx.addIssue({
            code: 'custom',
            message: msgs.packageItemUnitPriceDecimals,
          });
          return z.NEVER;
        }
        return roundBdt(num);
      }),
  });
}

export function createTimelineItemSchema(
  msgs: BidValidationMessages = DEFAULT_BID_VALIDATION_MESSAGES
) {
  return z.object({
    title: z
      .string()
      .trim()
      .min(1, msgs.timelineTitleMin)
      .max(120, msgs.timelineTitleMax),
    due_date: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((val) => (val && val.length > 0 ? val : null))
      .refine((val) => val === null || isValidIsoDateString(val), {
        message: msgs.timelineDueDateInvalid,
      }),
    notes: z
      .string()
      .trim()
      .max(300, msgs.timelineNotesMax)
      .optional()
      .nullable()
      .transform((val) => val ?? ''),
  });
}

export function createBidPayloadSchema(
  msgs: BidValidationMessages = DEFAULT_BID_VALIDATION_MESSAGES,
  context: BidPayloadContext = {}
) {
  const itemSchema = createPackageLineItemSchema(msgs);
  const timelineSchema = createTimelineItemSchema(msgs);

  return z
    .object({
      proposedAmount: z
        .union([z.number(), z.string()])
        .transform((val, ctx) => {
          const num =
            typeof val === 'number' ? val : Number(String(val).trim());
          if (!Number.isFinite(num) || num <= 0 || num > 9_999_999_999.99) {
            ctx.addIssue({
              code: 'custom',
              message: msgs.proposedAmountInvalid,
            });
            return z.NEVER;
          }
          if (!hasAtMostTwoDecimals(num)) {
            ctx.addIssue({
              code: 'custom',
              message: msgs.proposedAmountDecimals,
            });
            return z.NEVER;
          }
          return roundBdt(num);
        }),
      coverLetter: z
        .string()
        .trim()
        .min(50, msgs.coverLetterMin)
        .max(3000, msgs.coverLetterMax),
      packageDetails: z
        .array(itemSchema)
        .min(BID_PACKAGE_MIN_ITEMS, msgs.packageMinItems)
        .max(BID_PACKAGE_MAX_ITEMS, msgs.packageMaxItems)
        .refine(
          (items) => JSON.stringify(items).length <= BID_JSON_MAX_CHARS,
          { message: msgs.packageSizeExceeded }
        ),
      proposedTimeline: z
        .array(timelineSchema)
        .max(BID_TIMELINE_MAX_ITEMS, msgs.timelineMaxItems)
        .default([])
        .refine(
          (items) => JSON.stringify(items).length <= BID_JSON_MAX_CHARS,
          { message: msgs.timelineSizeExceeded }
        ),
      validUntil: z
        .string()
        .trim()
        .refine((val) => !Number.isNaN(Date.parse(val)), {
          message: msgs.validUntilInvalid,
        }),
    })
    .superRefine((data, ctx) => {
      if (
        context.biddingDeadline &&
        context.eventDate &&
        !isValidBidValidUntil(
          data.validUntil,
          context.biddingDeadline,
          context.eventDate
        )
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['validUntil'],
          message: msgs.validUntilBounds,
        });
      }
    });
}

export function createSubmitBidSchema(
  msgs: BidValidationMessages = DEFAULT_BID_VALIDATION_MESSAGES,
  context: BidPayloadContext = {}
) {
  return createBidPayloadSchema(msgs, context).extend({
    eventId: z.string().uuid(),
  });
}

export function createUpdateBidSchema(
  msgs: BidValidationMessages = DEFAULT_BID_VALIDATION_MESSAGES,
  context: BidPayloadContext = {}
) {
  return createBidPayloadSchema(msgs, context).extend({
    bidId: z.string().uuid(),
  });
}

export const withdrawBidSchema = z.object({
  bidId: z.string().uuid(),
});

export const bidPayloadSchema = createBidPayloadSchema();
export const submitBidSchema = createSubmitBidSchema();
export const updateBidSchema = createUpdateBidSchema();

export type SubmitBidInput = z.input<typeof submitBidSchema>;
export type UpdateBidInput = z.input<typeof updateBidSchema>;
export type WithdrawBidInput = z.infer<typeof withdrawBidSchema>;

/**
 * Pure helper computing itemized BDT subtotal with integer-paisa rounding.
 */
export function computePackageSubtotal(
  items: ReadonlyArray<{ quantity: number; unit_price: number }>
): number {
  let totalPaisa = 0;
  for (const item of items) {
    const qty = Number(item.quantity);
    const price = Number(item.unit_price);
    if (!Number.isFinite(qty) || !Number.isFinite(price) || qty < 0 || price < 0) {
      continue;
    }
    totalPaisa += Math.round(qty * Math.round(price * 100));
  }
  return totalPaisa / 100;
}

export interface ParsedJobBoardFilters {
  tab: JobBoardTab;
  q: string;
  category: string;
  division: string;
  district: string;
  budgetMin: number | null;
  budgetMax: number | null;
  guestsMin: number | null;
  guestsMax: number | null;
  dateFrom: string;
  dateTo: string;
  sort: JobBoardSort;
  page: number;
}

function parseOptionalPositiveInt(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.floor(num);
}

function parseOptionalNonNegNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return roundBdt(num);
}

export function normalizeJobBoardTab(raw: string | undefined): JobBoardTab {
  return raw === 'invited' ? 'invited' : 'all';
}

export function normalizeJobBoardSort(raw: string | undefined): JobBoardSort {
  if (raw === 'deadline' || raw === 'budget_high') {
    return raw;
  }
  return 'newest';
}

export function parseJobBoardFilters(raw: {
  tab?: string;
  q?: string;
  category?: string;
  division?: string;
  district?: string;
  budgetMin?: string;
  budgetMax?: string;
  guestsMin?: string;
  guestsMax?: string;
  dateFrom?: string;
  dateTo?: string;
  sort?: string;
  page?: string;
}): ParsedJobBoardFilters {
  const division =
    raw.division && isValidDivision(raw.division.trim())
      ? raw.division.trim()
      : '';
  const districtRaw = raw.district?.trim() ?? '';
  const district =
    division &&
    districtRaw &&
    isValidDivision(division) &&
    isValidDistrictForDivision(division, districtRaw)
      ? districtRaw
      : '';

  const parsedBudgetMin = parseOptionalNonNegNumber(raw.budgetMin);
  let parsedBudgetMax = parseOptionalNonNegNumber(raw.budgetMax);
  if (
    parsedBudgetMin !== null &&
    parsedBudgetMax !== null &&
    parsedBudgetMax < parsedBudgetMin
  ) {
    parsedBudgetMax = parsedBudgetMin;
  }

  const parsedGuestsMin = parseOptionalPositiveInt(raw.guestsMin);
  let parsedGuestsMax = parseOptionalPositiveInt(raw.guestsMax);
  if (
    parsedGuestsMin !== null &&
    parsedGuestsMax !== null &&
    parsedGuestsMax < parsedGuestsMin
  ) {
    parsedGuestsMax = parsedGuestsMin;
  }

  const dateFrom =
    raw.dateFrom && isValidIsoDateString(raw.dateFrom.trim())
      ? raw.dateFrom.trim()
      : '';
  const dateToRaw =
    raw.dateTo && isValidIsoDateString(raw.dateTo.trim())
      ? raw.dateTo.trim()
      : '';
  const dateTo = dateFrom && dateToRaw && dateToRaw < dateFrom ? dateFrom : dateToRaw;

  const pageNum = Number.parseInt(raw.page ?? '1', 10);
  const page = Number.isFinite(pageNum) && pageNum > 0 ? pageNum : 1;

  return {
    tab: normalizeJobBoardTab(raw.tab),
    q: (raw.q ?? '').trim().slice(0, 100),
    category: (raw.category ?? '').trim(),
    division,
    district,
    budgetMin: parsedBudgetMin,
    budgetMax: parsedBudgetMax,
    guestsMin: parsedGuestsMin,
    guestsMax: parsedGuestsMax,
    dateFrom,
    dateTo,
    sort: normalizeJobBoardSort(raw.sort),
    page,
  };
}

/**
 * Checks whether an event's BDT budget interval overlaps a filter range.
 */
export function doesBudgetOverlap(
  eventMin: number,
  eventMax: number,
  filterMin: number | null,
  filterMax: number | null
): boolean {
  if (filterMin !== null && eventMax < filterMin) {
    return false;
  }
  if (filterMax !== null && eventMin > filterMax) {
    return false;
  }
  return true;
}

export const shortlistOrRejectBidSchema = z.object({
  bidId: z.string().uuid(),
  decision: z.enum(['shortlisted', 'rejected']),
});

export function createSaveBidHostNotesSchema(
  msgs: Pick<BidValidationMessages, 'hostNotesMax'> = DEFAULT_BID_VALIDATION_MESSAGES
) {
  const maxMsg =
    msgs.hostNotesMax ?? DEFAULT_BID_VALIDATION_MESSAGES.hostNotesMax!;
  return z.object({
    bidId: z.string().uuid(),
    hostNotes: z
      .string()
      .trim()
      .max(HOST_NOTES_MAX_LEN, maxMsg),
  });
}

export const saveBidHostNotesSchema = createSaveBidHostNotesSchema();

export const awardEventToBidSchema = z.object({
  eventId: z.string().uuid(),
  bidId: z.string().uuid(),
});

export function createDeclineInvitationSchema(
  msgs: Pick<BidValidationMessages, 'declineReasonMax'> = DEFAULT_BID_VALIDATION_MESSAGES
) {
  const maxMsg =
    msgs.declineReasonMax ?? DEFAULT_BID_VALIDATION_MESSAGES.declineReasonMax!;
  return z.object({
    eventId: z.string().uuid(),
    reason: z
      .string()
      .trim()
      .max(DECLINE_REASON_MAX_LEN, maxMsg)
      .optional()
      .nullable()
      .transform((val) => (val && val.length > 0 ? val : null)),
  });
}

export const declineInvitationSchema = createDeclineInvitationSchema();

export type ShortlistOrRejectBidInput = z.infer<typeof shortlistOrRejectBidSchema>;
export type SaveBidHostNotesInput = z.input<typeof saveBidHostNotesSchema>;
export type AwardEventToBidInput = z.infer<typeof awardEventToBidSchema>;
export type DeclineInvitationInput = z.input<typeof declineInvitationSchema>;

export interface BudgetDeltaSummary {
  status: 'below' | 'within' | 'above';
  deltaAmount: number;
  deltaPercent: number | null;
}

/**
 * Computes how a bid's proposed amount compares to the host's [budgetMin, budgetMax] range.
 */
export function computeBudgetDelta(
  proposedAmount: number,
  budgetMin: number,
  budgetMax: number
): BudgetDeltaSummary {
  if (proposedAmount < budgetMin) {
    const diff = roundBdt(proposedAmount - budgetMin);
    const pct =
      budgetMin > 0 ? Math.round(((proposedAmount - budgetMin) / budgetMin) * 100) : null;
    return { status: 'below', deltaAmount: diff, deltaPercent: pct };
  }
  if (proposedAmount > budgetMax) {
    const diff = roundBdt(proposedAmount - budgetMax);
    const pct =
      budgetMax > 0 ? Math.round(((proposedAmount - budgetMax) / budgetMax) * 100) : null;
    return { status: 'above', deltaAmount: diff, deltaPercent: pct };
  }
  return { status: 'within', deltaAmount: 0, deltaPercent: 0 };
}

export function normalizeHostBidSort(raw: string | undefined): HostBidSort {
  if (raw === 'price_desc' || raw === 'rating_desc') {
    return raw;
  }
  return 'price_asc';
}

export function sortHostBids<
  T extends {
    proposedAmount: number;
    createdAt: string;
    company: { avgRating: number; reviewCount: number };
  },
>(bids: readonly T[], sortBy: HostBidSort): T[] {
  const copy = [...bids];
  copy.sort((a, b) => {
    if (sortBy === 'price_desc') {
      if (b.proposedAmount !== a.proposedAmount) {
        return b.proposedAmount - a.proposedAmount;
      }
      if (b.company.avgRating !== a.company.avgRating) {
        return b.company.avgRating - a.company.avgRating;
      }
      return Date.parse(a.createdAt) - Date.parse(b.createdAt);
    }

    if (sortBy === 'rating_desc') {
      if (b.company.avgRating !== a.company.avgRating) {
        return b.company.avgRating - a.company.avgRating;
      }
      if (b.company.reviewCount !== a.company.reviewCount) {
        return b.company.reviewCount - a.company.reviewCount;
      }
      return a.proposedAmount - b.proposedAmount;
    }

    // price_asc (default)
    if (a.proposedAmount !== b.proposedAmount) {
      return a.proposedAmount - b.proposedAmount;
    }
    if (b.company.avgRating !== a.company.avgRating) {
      return b.company.avgRating - a.company.avgRating;
    }
    return Date.parse(a.createdAt) - Date.parse(b.createdAt);
  });
  return copy;
}
