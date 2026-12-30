import { z } from 'zod';
import {
  isValidDistrictForDivision,
  isValidDivision,
  type BdDivisionName,
} from '@/lib/constants/bd-locations';
import {
  isDeadlineBeforeEventDateInDhaka,
  isDeadlineInFuture,
  isEventDateAfterTodayInDhaka,
  isValidIsoDateString,
  normalizeTimeToHHMM,
} from '@/lib/utils/date';
import {
  EVENT_ATTACHMENT_ALLOWED_MIME_TYPES,
  EVENT_ATTACHMENT_MAX_BYTES,
} from '@/lib/utils/storage-safety';

export interface EventValidationMessages {
  categoryRequired: string;
  titleMin: string;
  titleMax: string;
  descriptionMin: string;
  descriptionMax: string;
  eventDateInvalid: string;
  eventDateFuture: string;
  eventEndDateInvalid: string;
  eventEndDateOrder: string;
  startTimeInvalid: string;
  divisionRequired: string;
  districtRequired: string;
  districtMismatch: string;
  venueNameMax: string;
  addressLineMax: string;
  guestCountMin: string;
  guestCountMax: string;
  budgetMinInvalid: string;
  budgetMaxInvalid: string;
  budgetDecimals: string;
  budgetOrder: string;
  biddingDeadlineInvalid: string;
  biddingDeadlineFuture: string;
  biddingDeadlineBeforeEvent: string;
  cancelReasonMin: string;
  cancelReasonMax: string;
  inviteMessageMax?: string;
}

export const DEFAULT_EVENT_VALIDATION_MESSAGES: EventValidationMessages = {
  categoryRequired: 'Select an event category',
  titleMin: 'Event title must be at least 5 characters',
  titleMax: 'Event title must be at most 120 characters',
  descriptionMin: 'Event description must be at least 20 characters',
  descriptionMax: 'Event description must be at most 5,000 characters',
  eventDateInvalid: 'Enter a valid event date (YYYY-MM-DD)',
  eventDateFuture: 'Event date must be after today (Asia/Dhaka)',
  eventEndDateInvalid: 'Enter a valid end date (YYYY-MM-DD)',
  eventEndDateOrder: 'Event end date must be on or after the start date',
  startTimeInvalid: 'Enter a valid start time (HH:MM)',
  divisionRequired: 'Select a Bangladesh division',
  districtRequired: 'Select a district',
  districtMismatch: 'Selected district does not belong to the chosen division',
  venueNameMax: 'Venue name must be at most 160 characters',
  addressLineMax: 'Address line must be at most 300 characters',
  guestCountMin: 'Guest count must be at least 1',
  guestCountMax: 'Guest count must be at most 500,000',
  budgetMinInvalid: 'Minimum budget must be 0 or greater',
  budgetMaxInvalid: 'Maximum budget must be 0 or greater',
  budgetDecimals: 'BDT amount can have at most 2 decimal places',
  budgetOrder: 'Maximum budget must be greater than or equal to minimum budget',
  biddingDeadlineInvalid: 'Enter a valid bidding deadline date and time',
  biddingDeadlineFuture: 'Bidding deadline must be in the future',
  biddingDeadlineBeforeEvent:
    'Bidding deadline must be before 00:00 (Asia/Dhaka) on the event date',
  cancelReasonMin: 'Cancellation reason must be at least 10 characters',
  cancelReasonMax: 'Cancellation reason must be at most 1,000 characters',
  inviteMessageMax: 'Invitation message must be at most 500 characters',
};

export const INVITE_MESSAGE_MAX_LEN = 500;
export const INVITABLE_COMPANIES_PAGE_SIZE = 10;

const TIME_24H_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

function hasAtMostTwoDecimals(value: number): boolean {
  if (!Number.isFinite(value)) {
    return false;
  }
  const scaled = value * 100;
  return Math.abs(scaled - Math.round(scaled)) < 1e-6;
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

function bdtAmountSchema(
  minErrorMsg: string,
  decimalsErrorMsg: string
) {
  return z
    .union([z.number(), z.string()])
    .transform((val, ctx) => {
      const num = typeof val === 'number' ? val : Number(String(val).trim());
      if (!Number.isFinite(num) || num < 0 || num > 9_999_999_999.99) {
        ctx.addIssue({ code: 'custom', message: minErrorMsg });
        return z.NEVER;
      }
      if (!hasAtMostTwoDecimals(num)) {
        ctx.addIssue({ code: 'custom', message: decimalsErrorMsg });
        return z.NEVER;
      }
      return Math.round(num * 100) / 100;
    });
}

export interface EventSchemaOptions {
  now?: Date;
}

export function createEventDraftSchema(
  msgs: EventValidationMessages = DEFAULT_EVENT_VALIDATION_MESSAGES,
  options: EventSchemaOptions = {}
) {
  const getNow = () => options.now ?? new Date();

  return z
    .object({
      eventId: z
        .string()
        .uuid()
        .optional()
        .nullable()
        .transform((val) => val ?? null),
      categoryId: z.string().uuid(msgs.categoryRequired),
      title: z
        .string()
        .trim()
        .min(5, msgs.titleMin)
        .max(120, msgs.titleMax),
      description: z
        .string()
        .trim()
        .min(20, msgs.descriptionMin)
        .max(5000, msgs.descriptionMax),
      eventDate: z
        .string()
        .trim()
        .refine((val) => isValidIsoDateString(val), {
          message: msgs.eventDateInvalid,
        }),
      eventEndDate: z
        .string()
        .trim()
        .optional()
        .nullable()
        .transform((val) => (val && val.length > 0 ? val : null))
        .refine((val) => val === null || isValidIsoDateString(val), {
          message: msgs.eventEndDateInvalid,
        }),
      startTime: z
        .string()
        .trim()
        .optional()
        .nullable()
        .transform((val) => {
          if (!val || val.length === 0) return null;
          const normalized = normalizeTimeToHHMM(val);
          return normalized || val;
        })
        .refine((val) => val === null || TIME_24H_REGEX.test(val), {
          message: msgs.startTimeInvalid,
        }),
      division: z
        .string()
        .trim()
        .refine((val): val is BdDivisionName => isValidDivision(val), {
          message: msgs.divisionRequired,
        }),
      district: z.string().trim().min(1, msgs.districtRequired),
      venueName: optionalTrimmedString(160, msgs.venueNameMax),
      addressLine: optionalTrimmedString(300, msgs.addressLineMax),
      guestCount: z
        .union([z.number(), z.string()])
        .transform((val, ctx) => {
          const num =
            typeof val === 'number' ? val : Number(String(val).trim());
          if (!Number.isInteger(num) || num < 1) {
            ctx.addIssue({ code: 'custom', message: msgs.guestCountMin });
            return z.NEVER;
          }
          if (num > 500_000) {
            ctx.addIssue({ code: 'custom', message: msgs.guestCountMax });
            return z.NEVER;
          }
          return num;
        }),
      budgetMin: bdtAmountSchema(msgs.budgetMinInvalid, msgs.budgetDecimals),
      budgetMax: bdtAmountSchema(msgs.budgetMaxInvalid, msgs.budgetDecimals),
      biddingDeadline: z
        .string()
        .trim()
        .refine((val) => !Number.isNaN(Date.parse(val)), {
          message: msgs.biddingDeadlineInvalid,
        }),
      isInviteOnly: z.boolean().default(false),
    })
    .superRefine((data, ctx) => {
      const now = getNow();

      if (!isEventDateAfterTodayInDhaka(data.eventDate, now)) {
        ctx.addIssue({
          code: 'custom',
          path: ['eventDate'],
          message: msgs.eventDateFuture,
        });
      }

      if (data.eventEndDate && data.eventEndDate < data.eventDate) {
        ctx.addIssue({
          code: 'custom',
          path: ['eventEndDate'],
          message: msgs.eventEndDateOrder,
        });
      }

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

      if (data.budgetMax < data.budgetMin) {
        ctx.addIssue({
          code: 'custom',
          path: ['budgetMax'],
          message: msgs.budgetOrder,
        });
      }

      if (!isDeadlineInFuture(data.biddingDeadline, now)) {
        ctx.addIssue({
          code: 'custom',
          path: ['biddingDeadline'],
          message: msgs.biddingDeadlineFuture,
        });
      }

      if (
        isValidIsoDateString(data.eventDate) &&
        !isDeadlineBeforeEventDateInDhaka(data.biddingDeadline, data.eventDate)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['biddingDeadline'],
          message: msgs.biddingDeadlineBeforeEvent,
        });
      }
    });
}

export function createPublishedEventEditSchema(
  msgs: Pick<
    EventValidationMessages,
    | 'titleMin'
    | 'titleMax'
    | 'descriptionMin'
    | 'descriptionMax'
    | 'venueNameMax'
    | 'addressLineMax'
    | 'startTimeInvalid'
  > = DEFAULT_EVENT_VALIDATION_MESSAGES
) {
  return z.object({
    eventId: z.string().uuid(),
    title: z
      .string()
      .trim()
      .min(5, msgs.titleMin)
      .max(120, msgs.titleMax),
    description: z
      .string()
      .trim()
      .min(20, msgs.descriptionMin)
      .max(5000, msgs.descriptionMax),
    venueName: optionalTrimmedString(160, msgs.venueNameMax),
    addressLine: optionalTrimmedString(300, msgs.addressLineMax),
    startTime: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((val) => {
        if (!val || val.length === 0) return null;
        const normalized = normalizeTimeToHHMM(val);
        return normalized || val;
      })
      .refine((val) => val === null || TIME_24H_REGEX.test(val), {
        message: msgs.startTimeInvalid,
      }),
    isInviteOnly: z.boolean().optional(),
  });
}

export const publishEventSchema = z.object({
  eventId: z.string().uuid(),
});

export const closeEventBiddingSchema = z.object({
  eventId: z.string().uuid(),
});

export function createCancelEventSchema(
  msgs: Pick<
    EventValidationMessages,
    'cancelReasonMin' | 'cancelReasonMax'
  > = DEFAULT_EVENT_VALIDATION_MESSAGES
) {
  return z.object({
    eventId: z.string().uuid(),
    reason: z
      .string()
      .trim()
      .min(10, msgs.cancelReasonMin)
      .max(1000, msgs.cancelReasonMax),
    expectedHash: z
      .string()
      .trim()
      .min(16)
      .max(128)
      .nullable()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : null)),
  });
}

export function createCompanyWithdrawSchema(
  msgs: Pick<
    EventValidationMessages,
    'cancelReasonMin' | 'cancelReasonMax'
  > = DEFAULT_EVENT_VALIDATION_MESSAGES
) {
  return z.object({
    eventId: z.string().uuid(),
    reason: z
      .string()
      .trim()
      .min(10, msgs.cancelReasonMin)
      .max(500, msgs.cancelReasonMax),
    expectedHash: z.string().trim().min(16).max(128),
  });
}

export const setEventInviteOnlySchema = z.object({
  eventId: z.string().uuid(),
  isInviteOnly: z.boolean(),
});

export const addEventAttachmentSchema = z.object({
  eventId: z.string().uuid(),
  filePath: z.string().trim().min(5).max(360),
  fileName: z
    .string()
    .trim()
    .min(1, 'File name is required')
    .max(180, 'File name is too long'),
  mimeType: z.enum(EVENT_ATTACHMENT_ALLOWED_MIME_TYPES).optional(),
  fileSizeBytes: z
    .number()
    .int()
    .positive()
    .max(EVENT_ATTACHMENT_MAX_BYTES)
    .optional(),
});

export const removeEventAttachmentSchema = z.object({
  eventId: z.string().uuid(),
  attachmentId: z.string().uuid(),
});

export const eventDraftSchema = createEventDraftSchema();
export const publishedEventEditSchema = createPublishedEventEditSchema();
export const cancelEventSchema = createCancelEventSchema();
export const companyWithdrawSchema = createCompanyWithdrawSchema();

export type EventDraftInput = z.input<typeof eventDraftSchema>;
export type EventDraftParsed = z.output<typeof eventDraftSchema>;
export type PublishedEventEditInput = z.input<typeof publishedEventEditSchema>;
export type CancelEventInput = z.input<typeof cancelEventSchema>;
export type CompanyWithdrawInput = z.input<typeof companyWithdrawSchema>;
export type AddEventAttachmentInput = z.infer<typeof addEventAttachmentSchema>;
export type RemoveEventAttachmentInput = z.infer<
  typeof removeEventAttachmentSchema
>;
export type SetEventInviteOnlyInput = z.infer<typeof setEventInviteOnlySchema>;

export function createInviteCompanySchema(
  msgs: Pick<EventValidationMessages, 'inviteMessageMax'> = DEFAULT_EVENT_VALIDATION_MESSAGES
) {
  const maxMsg =
    msgs.inviteMessageMax ??
    DEFAULT_EVENT_VALIDATION_MESSAGES.inviteMessageMax!;
  return z.object({
    eventId: z.string().uuid(),
    companyId: z.string().uuid(),
    message: z
      .string()
      .trim()
      .max(INVITE_MESSAGE_MAX_LEN, maxMsg)
      .optional()
      .nullable()
      .transform((val) => (val && val.length > 0 ? val : null)),
  });
}

export const inviteCompanySchema = createInviteCompanySchema();

export const searchInvitableCompaniesSchema = z.object({
  eventId: z.string().uuid(),
  q: z
    .string()
    .trim()
    .max(100)
    .optional()
    .default(''),
  division: z
    .string()
    .trim()
    .max(60)
    .optional()
    .default(''),
  serviceAreaOnly: z.boolean().optional().default(false),
  page: z.number().int().min(1).max(100).optional().default(1),
});

export type InviteCompanyInput = z.input<typeof inviteCompanySchema>;
export type SearchInvitableCompaniesInput = z.input<
  typeof searchInvitableCompaniesSchema
>;

export interface InviteQuotaState {
  sent: number;
  limit: number | null;
  remaining: number | null;
  isReached: boolean;
}

export function getInviteQuotaState(
  sentCount: number,
  maxInvitesPerEvent: number | null
): InviteQuotaState {
  const safeSent = Math.max(0, Math.floor(sentCount));
  if (maxInvitesPerEvent === null) {
    return {
      sent: safeSent,
      limit: null,
      remaining: null,
      isReached: false,
    };
  }
  const safeLimit = Math.max(0, Math.floor(maxInvitesPerEvent));
  const remaining = Math.max(0, safeLimit - safeSent);
  return {
    sent: safeSent,
    limit: safeLimit,
    remaining,
    isReached: safeSent >= safeLimit,
  };
}
