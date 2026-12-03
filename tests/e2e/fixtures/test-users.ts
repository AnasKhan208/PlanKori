import { randomBytes } from 'node:crypto';
import {
  cleanupSingleUserMedia,
  createThrowawayTestUser,
  createThrowawayVerifiedCompanies,
  createThrowawayVerifiedCompany,
  createThrowawayVerifiedVendor,
  deleteThrowawayTestUsers,
  getFirstActiveEventCategoryIdWithAdmin,
  getVendorCategoryIdBySlugWithAdmin,
  listEventsForHostWithAdmin,
  listVendorAvailabilityWithAdmin,
  listVendorServicesWithAdmin,
  PLANKORI_TEST_EMAIL_SUFFIX,
  publishEventForTestHostWithAdmin,
  readBidByIdWithAdmin,
  readCompanyByOwnerWithAdmin,
  readEventByIdWithAdmin,
  readInvitationsForEventWithAdmin,
  readMilestonesForEventWithAdmin,
  readProfileByEmailWithAdmin,
  readProfileByIdWithAdmin,
  readSubscriptionUsageWithAdmin,
  readVendorByOwnerWithAdmin,
  seedCompanyVerificationDocWithAdmin,
  seedEventAttachmentForTestUserWithAdmin,
  seedEventForTestUserWithAdmin,
  seedVendorAvailabilityWithAdmin,
  seedVendorServiceWithAdmin,
  setCompanyVerificationStatusWithAdmin,
  setEventBiddingDeadlineWithAdmin,
  setEventDateWithAdmin,
  setUserPhoneWithAdmin,
  setVendorVerificationStatusWithAdmin,
  updateBidStatusWithAdmin,
  type BidRowAdmin,
  type CreateThrowawayTestUserInput,
  type EscrowMilestoneRowAdmin,
  type EventInvitationRowAdmin,
  type EventRowAdmin,
  type ThrowawayTestUser,
  type ThrowawayVerifiedCompany,
  type ThrowawayVerifiedVendor,
  type VendorAvailabilityRowAdmin,
  type VendorServiceRowAdmin,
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
  createThrowawayVerifiedCompanies,
  createThrowawayVerifiedCompany,
  createThrowawayVerifiedVendor,
  deleteThrowawayTestUsers,
  getFirstActiveEventCategoryIdWithAdmin,
  getVendorCategoryIdBySlugWithAdmin,
  listEventsForHostWithAdmin,
  listVendorAvailabilityWithAdmin,
  listVendorServicesWithAdmin,
  publishEventForTestHostWithAdmin,
  readBidByIdWithAdmin,
  readCompanyByOwnerWithAdmin,
  readEventByIdWithAdmin,
  readInvitationsForEventWithAdmin,
  readMilestonesForEventWithAdmin,
  readProfileByEmailWithAdmin,
  readProfileByIdWithAdmin,
  readSubscriptionUsageWithAdmin,
  readVendorByOwnerWithAdmin,
  seedCompanyVerificationDocWithAdmin,
  seedEventAttachmentForTestUserWithAdmin,
  seedEventForTestUserWithAdmin,
  seedVendorAvailabilityWithAdmin,
  seedVendorServiceWithAdmin,
  setCompanyVerificationStatusWithAdmin,
  setEventBiddingDeadlineWithAdmin,
  setEventDateWithAdmin,
  setUserPhoneWithAdmin,
  setVendorVerificationStatusWithAdmin,
  updateBidStatusWithAdmin,
  type BidRowAdmin,
  type CreateThrowawayTestUserInput,
  type EscrowMilestoneRowAdmin,
  type EventInvitationRowAdmin,
  type EventRowAdmin,
  type ThrowawayTestUser,
  type ThrowawayVerifiedCompany,
  type ThrowawayVerifiedVendor,
  type VendorAvailabilityRowAdmin,
  type VendorServiceRowAdmin,
};
