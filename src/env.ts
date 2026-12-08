import { z } from 'zod';

export function parsePositiveIntEnv(
  raw: string | undefined,
  fallback: number
): number {
  if (!raw || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return parsed;
}

const optionalPositiveIntString = (fallback: number) =>
  z
    .string()
    .optional()
    .transform((val) => parsePositiveIntEnv(val, fallback));

const optionalBooleanString = z
  .enum(['true', 'false', ''])
  .optional()
  .transform((val) => val === 'true');

const publicEnvSchema = z.object({
  NEXT_PUBLIC_APP_URL: z.string().url('NEXT_PUBLIC_APP_URL must be a valid URL'),
  NEXT_PUBLIC_SUPABASE_URL: z
    .string()
    .url('NEXT_PUBLIC_SUPABASE_URL must be a valid Supabase project URL'),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z
    .string()
    .min(1, 'NEXT_PUBLIC_SUPABASE_ANON_KEY is required'),
  NEXT_PUBLIC_NOTIF_POLL_MS: optionalPositiveIntString(60_000),
  NEXT_PUBLIC_E2E: optionalBooleanString,
});

const serverEnvSchema = publicEnvSchema.extend({
  SUPABASE_SERVICE_ROLE_KEY: z
    .string()
    .min(1, 'SUPABASE_SERVICE_ROLE_KEY is required on the server'),
  RESEND_API_KEY: z.string().optional(),
  RESEND_FROM_EMAIL: z.string().optional(),
  EMAIL_DAILY_CAP: optionalPositiveIntString(60),
  EMAIL_DRY_RUN: optionalBooleanString,
  SSLCOMMERZ_STORE_ID: z.string().optional(),
  SSLCOMMERZ_STORE_PASSWORD: z.string().optional(),
  SSLCOMMERZ_IS_LIVE: z.enum(['true', 'false', '']).optional(),
  BKASH_APP_KEY: z.string().optional(),
  BKASH_APP_SECRET: z.string().optional(),
  BKASH_USERNAME: z.string().optional(),
  BKASH_PASSWORD: z.string().optional(),
  BKASH_BASE_URL: z.string().url().optional().or(z.literal('')),
  PAYMENT_GATEWAYS_ENABLED: z.string().optional(),
  GATEWAY_MOCK_BASE_URL: z.string().url().optional().or(z.literal('')),
  CRON_SECRET: z.string().optional(),
});

export function validateGatewayMockGuard(input: {
  nodeEnv?: string;
  sslcommerzIsLive?: string;
  gatewayMockBaseUrl?: string;
}): void {
  const mockUrl = input.gatewayMockBaseUrl?.trim();
  if (!mockUrl) {
    return;
  }
  if (input.nodeEnv === 'production' || input.sslcommerzIsLive === 'true') {
    throw new Error(
      'GATEWAY_MOCK_BASE_URL is forbidden in production or when SSLCOMMERZ_IS_LIVE=true.'
    );
  }
}

export type PublicEnv = z.infer<typeof publicEnvSchema>;
export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cachedPublicEnv: PublicEnv | null = null;
let cachedServerEnv: ServerEnv | null = null;

function formatMissingVars(issues: z.ZodIssue[]): string {
  const keys = Array.from(
    new Set(issues.map((issue) => issue.path.join('.') || 'unknown'))
  );
  return `Invalid or missing environment variables (${keys.join(', ')}). Check .env.local against .env.example.`;
}

export function getPublicEnv(): PublicEnv {
  if (cachedPublicEnv) {
    return cachedPublicEnv;
  }

  const parsed = publicEnvSchema.safeParse({
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    NEXT_PUBLIC_NOTIF_POLL_MS: process.env.NEXT_PUBLIC_NOTIF_POLL_MS,
    NEXT_PUBLIC_E2E: process.env.NEXT_PUBLIC_E2E,
  });

  if (!parsed.success) {
    throw new Error(formatMissingVars(parsed.error.issues));
  }

  cachedPublicEnv = parsed.data;
  return cachedPublicEnv;
}

export function getServerEnv(): ServerEnv {
  if (typeof window !== 'undefined') {
    throw new Error('getServerEnv() must never be called in the browser.');
  }

  if (cachedServerEnv) {
    return cachedServerEnv;
  }

  const parsed = serverEnvSchema.safeParse({
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    NEXT_PUBLIC_NOTIF_POLL_MS: process.env.NEXT_PUBLIC_NOTIF_POLL_MS,
    NEXT_PUBLIC_E2E: process.env.NEXT_PUBLIC_E2E,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
    EMAIL_DAILY_CAP: process.env.EMAIL_DAILY_CAP,
    EMAIL_DRY_RUN: process.env.EMAIL_DRY_RUN,
    SSLCOMMERZ_STORE_ID: process.env.SSLCOMMERZ_STORE_ID,
    SSLCOMMERZ_STORE_PASSWORD: process.env.SSLCOMMERZ_STORE_PASSWORD,
    SSLCOMMERZ_IS_LIVE: process.env.SSLCOMMERZ_IS_LIVE,
    BKASH_APP_KEY: process.env.BKASH_APP_KEY,
    BKASH_APP_SECRET: process.env.BKASH_APP_SECRET,
    BKASH_USERNAME: process.env.BKASH_USERNAME,
    BKASH_PASSWORD: process.env.BKASH_PASSWORD,
    BKASH_BASE_URL: process.env.BKASH_BASE_URL,
    PAYMENT_GATEWAYS_ENABLED: process.env.PAYMENT_GATEWAYS_ENABLED,
    GATEWAY_MOCK_BASE_URL: process.env.GATEWAY_MOCK_BASE_URL,
    CRON_SECRET: process.env.CRON_SECRET,
  });

  if (!parsed.success) {
    throw new Error(formatMissingVars(parsed.error.issues));
  }

  validateGatewayMockGuard({
    nodeEnv: process.env.NODE_ENV,
    sslcommerzIsLive: parsed.data.SSLCOMMERZ_IS_LIVE,
    gatewayMockBaseUrl: parsed.data.GATEWAY_MOCK_BASE_URL,
  });

  cachedServerEnv = parsed.data;
  return cachedServerEnv;
}
