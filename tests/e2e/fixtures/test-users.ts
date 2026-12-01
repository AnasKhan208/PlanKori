import { randomBytes } from 'node:crypto';
import {
  cleanupSingleUserMedia,
  createThrowawayTestUser,
  deleteThrowawayTestUsers,
  PLANKORI_TEST_EMAIL_SUFFIX,
  readCompanyByOwnerWithAdmin,
  readProfileByEmailWithAdmin,
  readProfileByIdWithAdmin,
  readVendorByOwnerWithAdmin,
  seedCompanyVerificationDocWithAdmin,
  type CreateThrowawayTestUserInput,
  type ThrowawayTestUser,
} from '../../../scripts/seed/admin-users';
import { loadSeedEnv } from '../../../scripts/seed/env';

export function createTestRunId(prefix = 't1'): string {
  const cleanPrefix = prefix
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 12);
  const rand = randomBytes(4).toString('hex');
  return `${cleanPrefix}-${Date.now().toString(36)}-${rand}`;
}

export function buildTestEmail(label: string, runId: string): string {
  const safeLabel = label
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, '.')
    .replace(/^\.+|\.+$/g, '');
  return `e2e.${safeLabel}.${runId}${PLANKORI_TEST_EMAIL_SUFFIX}`;
}

export function getSeedUserPasswordForTest(): string {
  return loadSeedEnv({ requireAllowDevSeed: true }).seedUserPassword;
}

export {
  cleanupSingleUserMedia,
  createThrowawayTestUser,
  deleteThrowawayTestUsers,
  readCompanyByOwnerWithAdmin,
  readProfileByEmailWithAdmin,
  readProfileByIdWithAdmin,
  readVendorByOwnerWithAdmin,
  seedCompanyVerificationDocWithAdmin,
  type CreateThrowawayTestUserInput,
  type ThrowawayTestUser,
};
