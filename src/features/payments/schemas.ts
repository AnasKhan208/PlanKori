import { z } from 'zod';

export const paymentGatewaySchema = z.enum(['sslcommerz', 'bkash']);

export const initiateMilestonePaymentSchema = z.object({
  milestoneId: z.string().uuid('Invalid milestone ID.'),
  gateway: paymentGatewaySchema,
});

export const initiateSubscriptionCheckoutSchema = z.object({
  planCode: z.enum(['host_monthly', 'company_pro', 'vendor_pro']),
  billingCycle: z.enum(['monthly', 'annual']),
  gateway: paymentGatewaySchema,
});

export const reconcilePaymentSchema = z.object({
  paymentReference: z.string().trim().min(5).max(30),
});

export const RELEASE_NOTE_MAX_LEN = 500;
export const LEDGER_PAGE_SIZE = 15;

export const requestMilestoneReleaseSchema = z.object({
  milestoneId: z.string().uuid('Invalid milestone ID.'),
  note: z
    .string()
    .trim()
    .max(RELEASE_NOTE_MAX_LEN, 'Release note must be at most 500 characters.')
    .nullable()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : null)),
});

export const approveMilestoneReleaseSchema = z.object({
  milestoneId: z.string().uuid('Invalid milestone ID.'),
});

export const previewCancellationSchema = z.object({
  targetType: z.enum(['event', 'company_withdrawal', 'booking']),
  targetId: z.string().uuid('Invalid target ID.'),
});

export type PreviewCancellationInput = z.infer<
  typeof previewCancellationSchema
>;

export type RequestMilestoneReleaseInput = z.infer<
  typeof requestMilestoneReleaseSchema
>;
export type ApproveMilestoneReleaseInput = z.infer<
  typeof approveMilestoneReleaseSchema
>;

export type HostLedgerTab = 'payments' | 'milestones';

export interface ParsedLedgerSearchParams {
  tab: HostLedgerTab;
  eventId: string;
  status: string;
  from: string;
  to: string;
  page: number;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function pickSingleParam(
  raw: string | string[] | undefined
): string {
  if (Array.isArray(raw)) {
    return typeof raw[0] === 'string' ? raw[0].trim() : '';
  }
  return typeof raw === 'string' ? raw.trim() : '';
}

export function parseLedgerSearchParams(
  raw: Record<string, string | string[] | undefined>
): ParsedLedgerSearchParams {
  const tabRaw = pickSingleParam(raw.tab);
  const tab: HostLedgerTab = tabRaw === 'milestones' ? 'milestones' : 'payments';

  const eventRaw = pickSingleParam(raw.eventId);
  const eventId = UUID_REGEX.test(eventRaw) ? eventRaw : '';

  const status = pickSingleParam(raw.status);
  const fromRaw = pickSingleParam(raw.from);
  const toRaw = pickSingleParam(raw.to);
  const from = DATE_YMD_REGEX.test(fromRaw) ? fromRaw : '';
  const to = DATE_YMD_REGEX.test(toRaw) ? toRaw : '';

  const pageNum = Number.parseInt(pickSingleParam(raw.page), 10);
  const page = Number.isFinite(pageNum) && pageNum >= 1 ? pageNum : 1;

  return { tab, eventId, status, from, to, page };
}

export type InitiateMilestonePaymentInput = z.infer<
  typeof initiateMilestonePaymentSchema
>;
export type InitiateSubscriptionCheckoutInput = z.infer<
  typeof initiateSubscriptionCheckoutSchema
>;
