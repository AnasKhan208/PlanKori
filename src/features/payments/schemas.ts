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

export type InitiateMilestonePaymentInput = z.infer<
  typeof initiateMilestonePaymentSchema
>;
export type InitiateSubscriptionCheckoutInput = z.infer<
  typeof initiateSubscriptionCheckoutSchema
>;
