import type {
  BidStatus,
  EventStatus,
  QuotationStatus,
  RfqStatus,
} from '@/lib/supabase/database.types';

/**
 * Canonical Event state transition table aligned with docs/05 §1.1.
 * Used for friendly client/server pre-checks; PostgreSQL RPCs remain authoritative.
 */
export const EVENT_STATE_TRANSITIONS: Readonly<
  Record<EventStatus, readonly EventStatus[]>
> = {
  draft: ['published', 'cancelled'],
  published: ['bidding_closed', 'awarded', 'cancelled', 'expired'],
  bidding_closed: ['awarded', 'cancelled', 'expired'],
  awarded: ['in_progress', 'cancelled', 'disputed'],
  in_progress: ['completed', 'cancelled', 'disputed'],
  disputed: ['in_progress', 'completed', 'cancelled'],
  completed: [],
  cancelled: [],
  expired: [],
};

/**
 * Canonical Bid state transition table aligned with docs/05 §1.2.
 */
export const BID_STATE_TRANSITIONS: Readonly<
  Record<BidStatus, readonly BidStatus[]>
> = {
  submitted: ['shortlisted', 'accepted', 'rejected', 'withdrawn', 'expired'],
  shortlisted: ['accepted', 'rejected', 'withdrawn', 'expired'],
  accepted: [],
  rejected: [],
  withdrawn: [],
  expired: [],
};

export const ACTIVE_BID_STATUSES: readonly BidStatus[] = [
  'submitted',
  'shortlisted',
];

export const ACTIVE_EVENT_STATUSES: readonly EventStatus[] = [
  'published',
  'bidding_closed',
  'awarded',
  'in_progress',
];

export const HOST_CANCELABLE_S3_STATUSES: readonly EventStatus[] = [
  'draft',
  'published',
  'bidding_closed',
];

export const HOST_EDITABLE_EVENT_STATUSES: readonly EventStatus[] = [
  'draft',
  'published',
];

export function canTransitionEventStatus(
  from: EventStatus,
  to: EventStatus
): boolean {
  return EVENT_STATE_TRANSITIONS[from].includes(to);
}

export function canHostCancelEventInS3(status: EventStatus): boolean {
  return HOST_CANCELABLE_S3_STATUSES.includes(status);
}

export function canHostEditEventContent(status: EventStatus): boolean {
  return HOST_EDITABLE_EVENT_STATUSES.includes(status);
}

export function isActiveEventStatus(status: EventStatus): boolean {
  return ACTIVE_EVENT_STATUSES.includes(status);
}

export function canTransitionBidStatus(
  from: BidStatus,
  to: BidStatus
): boolean {
  return BID_STATE_TRANSITIONS[from].includes(to);
}

export function isActiveBidStatus(status: BidStatus): boolean {
  return ACTIVE_BID_STATUSES.includes(status);
}

export function canCompanyWithdrawBid(status: BidStatus): boolean {
  return status === 'submitted' || status === 'shortlisted';
}

export function canCompanyEditBid(
  bidStatus: BidStatus,
  eventStatus: EventStatus,
  biddingDeadlineIso: string,
  now: Date = new Date()
): boolean {
  if (bidStatus !== 'submitted' || eventStatus !== 'published') {
    return false;
  }
  const deadlineMs = Date.parse(biddingDeadlineIso);
  if (Number.isNaN(deadlineMs)) {
    return false;
  }
  return deadlineMs > now.getTime();
}

/**
 * Derived UI label check (D5): a `submitted` bid whose `valid_until` has passed
 * displays "Expired" until the S14 daily cron updates DB status.
 */
export function isBidDerivedExpired(
  status: BidStatus,
  validUntilIso: string,
  now: Date = new Date()
): boolean {
  if (status !== 'submitted') {
    return false;
  }
  const validUntilMs = Date.parse(validUntilIso);
  if (Number.isNaN(validUntilMs)) {
    return false;
  }
  return validUntilMs <= now.getTime();
}

/**
 * Maximum quotation versions per RFQ (v1 initial + up to 4 counter/revision cycles = v5 max, D5).
 */
export const MAX_QUOTATION_REVISIONS = 5;

export const RFQ_STATE_TRANSITIONS: Readonly<
  Record<RfqStatus, readonly RfqStatus[]>
> = {
  draft: [], // Unused in S7 per D4
  sent: ['quoted', 'declined', 'cancelled', 'expired'],
  quoted: ['negotiating', 'accepted', 'declined', 'cancelled', 'expired'],
  negotiating: ['accepted', 'declined', 'cancelled', 'expired'],
  accepted: [],
  declined: [],
  cancelled: [],
  expired: [],
};

export const QUOTATION_STATE_TRANSITIONS: Readonly<
  Record<QuotationStatus, readonly QuotationStatus[]>
> = {
  submitted: ['countered_by_company', 'accepted', 'rejected', 'withdrawn', 'expired'],
  countered_by_company: ['revised_by_vendor', 'rejected', 'withdrawn', 'expired'],
  revised_by_vendor: ['countered_by_company', 'accepted', 'rejected', 'withdrawn', 'expired'],
  accepted: [],
  rejected: [],
  withdrawn: [],
  expired: [],
};

export function isRfqDerivedExpired(
  status: RfqStatus,
  responseDeadlineIso: string,
  now: Date = new Date()
): boolean {
  if (status !== 'sent') {
    return false;
  }
  const deadlineMs = Date.parse(responseDeadlineIso);
  if (Number.isNaN(deadlineMs)) {
    return false;
  }
  return deadlineMs <= now.getTime();
}

export function isQuotationDerivedExpired(
  status: QuotationStatus,
  validUntilIso: string,
  now: Date = new Date()
): boolean {
  if (
    status !== 'submitted' &&
    status !== 'countered_by_company' &&
    status !== 'revised_by_vendor'
  ) {
    return false;
  }
  const validUntilMs = Date.parse(validUntilIso);
  if (Number.isNaN(validUntilMs)) {
    return false;
  }
  return validUntilMs <= now.getTime();
}

export function canVendorSubmitQuotation(
  rfqStatus: RfqStatus,
  responseDeadlineIso: string,
  now: Date = new Date()
): boolean {
  if (rfqStatus !== 'sent') {
    return false;
  }
  return !isRfqDerivedExpired(rfqStatus, responseDeadlineIso, now);
}

export function canVendorDeclineRfq(rfqStatus: RfqStatus): boolean {
  return rfqStatus === 'sent';
}

export function canCompanyCancelRfq(rfqStatus: RfqStatus): boolean {
  return rfqStatus === 'sent' || rfqStatus === 'quoted' || rfqStatus === 'negotiating';
}

export function canCompanyCounterQuotation(
  rfqStatus: RfqStatus,
  quotationStatus: QuotationStatus,
  revisionNumber: number,
  validUntilIso: string,
  now: Date = new Date()
): boolean {
  if (rfqStatus !== 'quoted' && rfqStatus !== 'negotiating') {
    return false;
  }
  if (quotationStatus !== 'submitted' && quotationStatus !== 'revised_by_vendor') {
    return false;
  }
  if (revisionNumber >= MAX_QUOTATION_REVISIONS) {
    return false;
  }
  return !isQuotationDerivedExpired(quotationStatus, validUntilIso, now);
}

export function canVendorReviseQuotation(
  rfqStatus: RfqStatus,
  quotationStatus: QuotationStatus,
  revisionNumber: number
): boolean {
  return (
    rfqStatus === 'negotiating' &&
    quotationStatus === 'countered_by_company' &&
    revisionNumber < MAX_QUOTATION_REVISIONS
  );
}

export function canVendorWithdrawQuotation(
  rfqStatus: RfqStatus,
  quotationStatus: QuotationStatus
): boolean {
  if (rfqStatus !== 'quoted' && rfqStatus !== 'negotiating') {
    return false;
  }
  return (
    quotationStatus === 'submitted' ||
    quotationStatus === 'countered_by_company' ||
    quotationStatus === 'revised_by_vendor'
  );
}

export function canCompanyAcceptQuotation(
  rfqStatus: RfqStatus,
  quotationStatus: QuotationStatus,
  validUntilIso: string,
  now: Date = new Date()
): boolean {
  if (rfqStatus !== 'quoted' && rfqStatus !== 'negotiating') {
    return false;
  }
  if (quotationStatus !== 'submitted' && quotationStatus !== 'revised_by_vendor') {
    return false;
  }
  return !isQuotationDerivedExpired(quotationStatus, validUntilIso, now);
}
