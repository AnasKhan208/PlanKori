import { z } from 'zod';
import { calculateLineItemsTotal } from '@/lib/utils/currency';
import {
  isValidIsoDateString,
  isValidQuotationValidUntil,
  isValidRfqResponseDeadline,
} from '@/lib/utils/date';

export const RFQ_LINE_ITEMS_MAX_CHARS = 20_000;
export const RFQ_LINE_ITEMS_MIN = 1;
export const RFQ_LINE_ITEMS_MAX = 30;
export const RFQ_PAGE_SIZE = 20;

export const COMPANY_RFQ_TABS = [
  'all',
  'sent',
  'quoted',
  'negotiating',
  'accepted',
  'declined',
  'cancelled',
  'expired',
] as const;
export type CompanyRfqTab = (typeof COMPANY_RFQ_TABS)[number];

export const VENDOR_RFQ_TABS = [
  'new',
  'quoted',
  'negotiating',
  'accepted',
  'closed',
] as const;
export type VendorRfqTab = (typeof VENDOR_RFQ_TABS)[number];

export interface RfqValidationMessages {
  eventRequired: string;
  vendorRequired: string;
  categoryRequired: string;
  titleMin: string;
  titleMax: string;
  requirementsMin: string;
  requirementsMax: string;
  serviceDateInvalid: string;
  guestCountInvalid: string;
  targetBudgetInvalid: string;
  targetBudgetDecimals: string;
  deliveryLocationMin: string;
  deliveryLocationMax: string;
  responseDeadlineInvalid: string;
  responseDeadlineBounds: string;
  noteMax300: string;
  noteMax1000: string;
  quotedAmountInvalid: string;
  quotedAmountDecimals: string;
  quotedAmountMismatch: string;
  lineItemsMin: string;
  lineItemsMax: string;
  lineItemsSizeExceeded: string;
  lineItemTitleMin: string;
  lineItemTitleMax: string;
  lineItemDescMax: string;
  lineItemQtyInvalid: string;
  lineItemUnitPriceInvalid: string;
  lineItemUnitPriceDecimals: string;
  inclusionsMax: string;
  exclusionsMax: string;
  termsMax: string;
  validUntilInvalid: string;
  validUntilBounds: string;
  counterAmountInvalid: string;
  counterAmountDecimals: string;
}

export const DEFAULT_RFQ_VALIDATION_MESSAGES: RfqValidationMessages = {
  eventRequired: 'Select an awarded event',
  vendorRequired: 'Select a verified vendor',
  categoryRequired: 'Select a vendor service category',
  titleMin: 'RFQ title must be at least 5 characters',
  titleMax: 'RFQ title must be at most 120 characters',
  requirementsMin: 'Requirements description must be at least 20 characters',
  requirementsMax: 'Requirements description must be at most 3,000 characters',
  serviceDateInvalid: 'Enter a valid service date (YYYY-MM-DD)',
  guestCountInvalid: 'Guest or unit count must be a whole number from 1 to 100,000',
  targetBudgetInvalid: 'Target budget must be greater than 0 BDT',
  targetBudgetDecimals: 'Target budget can have at most 2 decimal places',
  deliveryLocationMin: 'Delivery location must be at least 5 characters',
  deliveryLocationMax: 'Delivery location must be at most 300 characters',
  responseDeadlineInvalid: 'Enter a valid response deadline',
  responseDeadlineBounds:
    'Response deadline must be 24 hours to 14 days from now and before 00:00 (Asia/Dhaka) on the service date',
  noteMax300: 'Note or reason must be at most 300 characters',
  noteMax1000: 'Note must be at most 1,000 characters',
  quotedAmountInvalid: 'Quoted amount must be greater than 0 BDT',
  quotedAmountDecimals: 'Amount can have at most 2 decimal places',
  quotedAmountMismatch: 'Quoted amount must equal the sum of all line items',
  lineItemsMin: 'Add at least 1 quotation line item',
  lineItemsMax: 'At most 30 quotation line items are allowed',
  lineItemsSizeExceeded: 'Line items exceed the 20,000-character limit',
  lineItemTitleMin: 'Line item title is required',
  lineItemTitleMax: 'Line item title must be at most 120 characters',
  lineItemDescMax: 'Line item description must be at most 500 characters',
  lineItemQtyInvalid: 'Quantity must be a whole number from 1 to 10,000',
  lineItemUnitPriceInvalid: 'Unit price must be 0 or greater',
  lineItemUnitPriceDecimals: 'Unit price can have at most 2 decimal places',
  inclusionsMax: 'Inclusions must be at most 2,000 characters',
  exclusionsMax: 'Exclusions must be at most 2,000 characters',
  termsMax: 'Terms and conditions must be at most 3,000 characters',
  validUntilInvalid: 'Enter a valid quotation validity date and time',
  validUntilBounds:
    'Quotation validity must be in the future and at most 30 days ahead',
  counterAmountInvalid: 'Counter-offer amount must be greater than 0 BDT',
  counterAmountDecimals: 'Counter-offer amount can have at most 2 decimal places',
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

export interface QuotationLineItem {
  title: string;
  description: string;
  quantity: number;
  unit_price: number;
}

export type NegotiationAction =
  | 'quote'
  | 'counter'
  | 'revise'
  | 'withdraw'
  | 'cancel'
  | 'accept';

export interface NegotiationHistoryEntry {
  seq: number;
  actor: 'vendor' | 'company';
  action: NegotiationAction;
  amount: number | null;
  note: string | null;
  at: string;
}

export function parseQuotationLineItems(raw: unknown): QuotationLineItem[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const items: QuotationLineItem[] = [];
  for (const entry of raw) {
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const obj = entry as Record<string, unknown>;
      items.push({
        title: typeof obj.title === 'string' ? obj.title : '',
        description: typeof obj.description === 'string' ? obj.description : '',
        quantity: typeof obj.quantity === 'number' ? obj.quantity : 1,
        unit_price: typeof obj.unit_price === 'number' ? obj.unit_price : 0,
      });
    }
  }
  return items;
}

export function parseNegotiationHistory(
  raw: unknown
): NegotiationHistoryEntry[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const entries: NegotiationHistoryEntry[] = [];
  for (const item of raw) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const obj = item as Record<string, unknown>;
      const actor = obj.actor === 'company' ? 'company' : 'vendor';
      const actionRaw = typeof obj.action === 'string' ? obj.action : 'quote';
      const action: NegotiationAction =
        actionRaw === 'counter' ||
        actionRaw === 'revise' ||
        actionRaw === 'withdraw' ||
        actionRaw === 'cancel' ||
        actionRaw === 'accept'
          ? actionRaw
          : 'quote';
      entries.push({
        seq: typeof obj.seq === 'number' ? obj.seq : entries.length + 1,
        actor,
        action,
        amount:
          typeof obj.amount === 'number' && Number.isFinite(obj.amount)
            ? obj.amount
            : null,
        note: typeof obj.note === 'string' ? obj.note : null,
        at: typeof obj.at === 'string' ? obj.at : '',
      });
    }
  }
  return entries.sort((a, b) => a.seq - b.seq);
}

export function createQuotationLineItemSchema(
  msgs: RfqValidationMessages = DEFAULT_RFQ_VALIDATION_MESSAGES
) {
  return z.object({
    title: z
      .string()
      .trim()
      .min(1, msgs.lineItemTitleMin)
      .max(120, msgs.lineItemTitleMax),
    description: z
      .string()
      .trim()
      .max(500, msgs.lineItemDescMax)
      .optional()
      .nullable()
      .transform((val) => val ?? ''),
    quantity: z
      .union([z.number(), z.string()])
      .transform((val, ctx) => {
        const num = typeof val === 'number' ? val : Number(String(val).trim());
        if (!Number.isInteger(num) || num < 1 || num > 10_000) {
          ctx.addIssue({ code: 'custom', message: msgs.lineItemQtyInvalid });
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
            message: msgs.lineItemUnitPriceInvalid,
          });
          return z.NEVER;
        }
        if (!hasAtMostTwoDecimals(num)) {
          ctx.addIssue({
            code: 'custom',
            message: msgs.lineItemUnitPriceDecimals,
          });
          return z.NEVER;
        }
        return roundBdt(num);
      }),
  });
}

function createPositiveBdtAmountSchema(
  invalidMsg: string,
  decimalsMsg: string
) {
  return z.union([z.number(), z.string()]).transform((val, ctx) => {
    const num = typeof val === 'number' ? val : Number(String(val).trim());
    if (!Number.isFinite(num) || num <= 0 || num > 9_999_999_999.99) {
      ctx.addIssue({ code: 'custom', message: invalidMsg });
      return z.NEVER;
    }
    if (!hasAtMostTwoDecimals(num)) {
      ctx.addIssue({ code: 'custom', message: decimalsMsg });
      return z.NEVER;
    }
    return roundBdt(num);
  });
}

export function createSendRfqSchema(
  msgs: RfqValidationMessages = DEFAULT_RFQ_VALIDATION_MESSAGES
) {
  return z
    .object({
      eventId: z.string().uuid(msgs.eventRequired),
      vendorId: z.string().uuid(msgs.vendorRequired),
      vendorServiceId: z
        .string()
        .trim()
        .optional()
        .nullable()
        .transform((val) => (val && val.length > 0 ? val : null))
        .refine((val) => val === null || z.string().uuid().safeParse(val).success, {
          message: msgs.vendorRequired,
        }),
      categoryId: z.string().uuid(msgs.categoryRequired),
      title: z
        .string()
        .trim()
        .min(5, msgs.titleMin)
        .max(120, msgs.titleMax),
      requirementsDescription: z
        .string()
        .trim()
        .min(20, msgs.requirementsMin)
        .max(3000, msgs.requirementsMax),
      serviceDate: z
        .string()
        .trim()
        .refine((val) => isValidIsoDateString(val), {
          message: msgs.serviceDateInvalid,
        }),
      guestOrUnitCount: z
        .union([z.number(), z.string()])
        .transform((val, ctx) => {
          const num =
            typeof val === 'number' ? val : Number(String(val).trim());
          if (!Number.isInteger(num) || num < 1 || num > 100_000) {
            ctx.addIssue({ code: 'custom', message: msgs.guestCountInvalid });
            return z.NEVER;
          }
          return num;
        }),
      targetBudget: z
        .union([z.number(), z.string(), z.null(), z.undefined()])
        .transform((val, ctx) => {
          if (val === null || val === undefined) {
            return null;
          }
          if (typeof val === 'string' && val.trim() === '') {
            return null;
          }
          const num =
            typeof val === 'number' ? val : Number(String(val).trim());
          if (!Number.isFinite(num) || num <= 0 || num > 9_999_999_999.99) {
            ctx.addIssue({ code: 'custom', message: msgs.targetBudgetInvalid });
            return z.NEVER;
          }
          if (!hasAtMostTwoDecimals(num)) {
            ctx.addIssue({
              code: 'custom',
              message: msgs.targetBudgetDecimals,
            });
            return z.NEVER;
          }
          return roundBdt(num);
        }),
      deliveryLocation: z
        .string()
        .trim()
        .min(5, msgs.deliveryLocationMin)
        .max(300, msgs.deliveryLocationMax),
      responseDeadline: z
        .string()
        .trim()
        .refine((val) => !Number.isNaN(Date.parse(val)), {
          message: msgs.responseDeadlineInvalid,
        }),
    })
    .superRefine((data, ctx) => {
      if (!isValidRfqResponseDeadline(data.responseDeadline, data.serviceDate)) {
        ctx.addIssue({
          code: 'custom',
          path: ['responseDeadline'],
          message: msgs.responseDeadlineBounds,
        });
      }
    });
}

export type SendRfqInput = z.infer<ReturnType<typeof createSendRfqSchema>>;

export function createCancelRfqSchema(
  msgs: RfqValidationMessages = DEFAULT_RFQ_VALIDATION_MESSAGES
) {
  return z.object({
    rfqId: z.string().uuid(),
    note: z
      .string()
      .trim()
      .max(300, msgs.noteMax300)
      .optional()
      .nullable()
      .transform((val) => (val && val.length > 0 ? val : null)),
  });
}

export function createDeclineRfqSchema(
  msgs: RfqValidationMessages = DEFAULT_RFQ_VALIDATION_MESSAGES
) {
  return z.object({
    rfqId: z.string().uuid(),
    reason: z
      .string()
      .trim()
      .max(300, msgs.noteMax300)
      .optional()
      .nullable()
      .transform((val) => (val && val.length > 0 ? val : null)),
  });
}

export function createSubmitQuotationSchema(
  msgs: RfqValidationMessages = DEFAULT_RFQ_VALIDATION_MESSAGES
) {
  const itemSchema = createQuotationLineItemSchema(msgs);
  return z
    .object({
      rfqId: z.string().uuid(),
      quotedAmount: createPositiveBdtAmountSchema(
        msgs.quotedAmountInvalid,
        msgs.quotedAmountDecimals
      ),
      lineItems: z
        .array(itemSchema)
        .min(RFQ_LINE_ITEMS_MIN, msgs.lineItemsMin)
        .max(RFQ_LINE_ITEMS_MAX, msgs.lineItemsMax)
        .refine(
          (items) => JSON.stringify(items).length <= RFQ_LINE_ITEMS_MAX_CHARS,
          { message: msgs.lineItemsSizeExceeded }
        ),
      inclusions: z
        .string()
        .trim()
        .max(2000, msgs.inclusionsMax)
        .optional()
        .nullable()
        .transform((val) => (val && val.length > 0 ? val : null)),
      exclusions: z
        .string()
        .trim()
        .max(2000, msgs.exclusionsMax)
        .optional()
        .nullable()
        .transform((val) => (val && val.length > 0 ? val : null)),
      termsAndConditions: z
        .string()
        .trim()
        .max(3000, msgs.termsMax)
        .optional()
        .nullable()
        .transform((val) => (val && val.length > 0 ? val : null)),
      validUntil: z
        .string()
        .trim()
        .refine((val) => !Number.isNaN(Date.parse(val)), {
          message: msgs.validUntilInvalid,
        }),
    })
    .superRefine((data, ctx) => {
      const computed = calculateLineItemsTotal(data.lineItems);
      if (roundBdt(data.quotedAmount) !== computed) {
        ctx.addIssue({
          code: 'custom',
          path: ['quotedAmount'],
          message: msgs.quotedAmountMismatch,
        });
      }
      if (!isValidQuotationValidUntil(data.validUntil)) {
        ctx.addIssue({
          code: 'custom',
          path: ['validUntil'],
          message: msgs.validUntilBounds,
        });
      }
    });
}

export type SubmitQuotationInput = z.infer<
  ReturnType<typeof createSubmitQuotationSchema>
>;

export function createCounterQuotationSchema(
  msgs: RfqValidationMessages = DEFAULT_RFQ_VALIDATION_MESSAGES
) {
  return z.object({
    quotationId: z.string().uuid(),
    counterAmount: createPositiveBdtAmountSchema(
      msgs.counterAmountInvalid,
      msgs.counterAmountDecimals
    ),
    note: z
      .string()
      .trim()
      .max(1000, msgs.noteMax1000)
      .optional()
      .nullable()
      .transform((val) => (val && val.length > 0 ? val : null)),
  });
}

export function createReviseQuotationSchema(
  msgs: RfqValidationMessages = DEFAULT_RFQ_VALIDATION_MESSAGES
) {
  const itemSchema = createQuotationLineItemSchema(msgs);
  return z
    .object({
      quotationId: z.string().uuid(),
      revisedAmount: createPositiveBdtAmountSchema(
        msgs.quotedAmountInvalid,
        msgs.quotedAmountDecimals
      ),
      lineItems: z
        .array(itemSchema)
        .min(RFQ_LINE_ITEMS_MIN, msgs.lineItemsMin)
        .max(RFQ_LINE_ITEMS_MAX, msgs.lineItemsMax)
        .refine(
          (items) => JSON.stringify(items).length <= RFQ_LINE_ITEMS_MAX_CHARS,
          { message: msgs.lineItemsSizeExceeded }
        ),
      note: z
        .string()
        .trim()
        .max(1000, msgs.noteMax1000)
        .optional()
        .nullable()
        .transform((val) => (val && val.length > 0 ? val : null)),
      validUntil: z
        .string()
        .trim()
        .optional()
        .nullable()
        .transform((val) => (val && val.length > 0 ? val : null)),
    })
    .superRefine((data, ctx) => {
      const computed = calculateLineItemsTotal(data.lineItems);
      if (roundBdt(data.revisedAmount) !== computed) {
        ctx.addIssue({
          code: 'custom',
          path: ['revisedAmount'],
          message: msgs.quotedAmountMismatch,
        });
      }
      if (data.validUntil !== null) {
        if (Number.isNaN(Date.parse(data.validUntil))) {
          ctx.addIssue({
            code: 'custom',
            path: ['validUntil'],
            message: msgs.validUntilInvalid,
          });
        } else if (!isValidQuotationValidUntil(data.validUntil)) {
          ctx.addIssue({
            code: 'custom',
            path: ['validUntil'],
            message: msgs.validUntilBounds,
          });
        }
      }
    });
}

export function createWithdrawQuotationSchema(
  msgs: RfqValidationMessages = DEFAULT_RFQ_VALIDATION_MESSAGES
) {
  return z.object({
    quotationId: z.string().uuid(),
    note: z
      .string()
      .trim()
      .max(300, msgs.noteMax300)
      .optional()
      .nullable()
      .transform((val) => (val && val.length > 0 ? val : null)),
  });
}

export const acceptQuotationSchema = z.object({
  quotationId: z.string().uuid(),
});
