import { z } from 'zod';
import {
  COMMISSION_MAX_PCT,
  COMMISSION_MIN_PCT,
  PAID_PLAN_CODES,
  hasAtMostTwoDecimals,
} from '@/features/subscriptions/helpers';

export const initiateCheckoutSchema = z.object({
  planCode: z.enum(PAID_PLAN_CODES),
  billingCycle: z.enum(['monthly', 'annual']),
});

export type InitiateCheckoutInput = z.infer<typeof initiateCheckoutSchema>;

export const adminGrantSubscriptionSchema = z.object({
  userId: z.string().uuid(),
  planCode: z.enum(PAID_PLAN_CODES),
  days: z.coerce.number().int().min(1).max(365),
  status: z.enum(['trialing', 'active']),
  reason: z.string().trim().min(3).max(500),
});

export type AdminGrantSubscriptionInput = z.infer<
  typeof adminGrantSubscriptionSchema
>;

export const adminRevokeSubscriptionSchema = z.object({
  userId: z.string().uuid(),
  reason: z.string().trim().min(3).max(500),
});

export type AdminRevokeSubscriptionInput = z.infer<
  typeof adminRevokeSubscriptionSchema
>;

export const adminSetCommissionRateSchema = z.object({
  party: z.enum(['company', 'vendor']),
  pct: z.coerce
    .number()
    .finite()
    .min(COMMISSION_MIN_PCT)
    .max(COMMISSION_MAX_PCT)
    .refine((value) => hasAtMostTwoDecimals(value), {
      message: 'Commission rate may have at most 2 decimal places',
    }),
});

export type AdminSetCommissionRateInput = z.infer<
  typeof adminSetCommissionRateSchema
>;

export const adminSearchSubscriptionsSchema = z.object({
  query: z.string().trim().max(100).optional().default(''),
});

export type AdminSearchSubscriptionsInput = z.infer<
  typeof adminSearchSubscriptionsSchema
>;
