import type {
  BidStatus,
  BookingStatus,
  EventStatus,
  MilestoneStatus,
  QuotationStatus,
  RfqStatus,
  TaskStatus,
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

export const HOST_CANCELABLE_AWARDED_STATUSES: readonly EventStatus[] = [
  'awarded',
  'in_progress',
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

export function canHostCancelAwardedEvent(status: EventStatus): boolean {
  return HOST_CANCELABLE_AWARDED_STATUSES.includes(status);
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

// ============================================================================
// Slice S8: Booking Lifecycle, Task Permissions, Progress & Completion Sign-Off
// ============================================================================

export type BookingActorRole = 'company' | 'vendor' | 'system';

export const BOOKING_STATE_TRANSITIONS: Readonly<
  Record<BookingStatus, readonly BookingStatus[]>
> = {
  pending_advance: ['confirmed', 'cancelled'],
  confirmed: ['in_delivery', 'cancelled', 'disputed'],
  in_delivery: ['delivered', 'cancelled', 'disputed'],
  delivered: ['completed', 'disputed'],
  disputed: ['confirmed', 'completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

export function canTransitionBookingStatus(
  from: BookingStatus,
  to: BookingStatus
): boolean {
  return BOOKING_STATE_TRANSITIONS[from].includes(to);
}

export function canActorTransitionBooking(
  from: BookingStatus,
  to: BookingStatus,
  actor: BookingActorRole
): boolean {
  if (!canTransitionBookingStatus(from, to)) {
    return false;
  }
  if (from === 'pending_advance' && to === 'confirmed') {
    return actor === 'system';
  }
  if (from === 'pending_advance' && to === 'cancelled') {
    return actor === 'company' || actor === 'vendor';
  }
  if (from === 'confirmed' && to === 'in_delivery') {
    return actor === 'vendor';
  }
  if (from === 'confirmed' && to === 'cancelled') {
    // S11c: company cancels as payer (tier refund, >=1d before), vendor as payee (100% refund + strike)
    return actor === 'company' || actor === 'vendor' || actor === 'system';
  }
  if (from === 'in_delivery' && to === 'cancelled') {
    // S11c: vendor may cancel in_delivery (100% refund + strike); system via event cancel cascade
    return actor === 'vendor' || actor === 'system';
  }
  if (from === 'in_delivery' && to === 'delivered') {
    return actor === 'vendor';
  }
  if (from === 'delivered' && to === 'completed') {
    return actor === 'company' || actor === 'system';
  }
  return false;
}

export function canCancelBookingInS8(status: BookingStatus): boolean {
  return status === 'pending_advance';
}

export const COMPANY_ALLOWED_TASK_STATUSES: readonly TaskStatus[] = [
  'todo',
  'in_progress',
  'blocked',
  'done',
  'cancelled',
];

export const VENDOR_ALLOWED_TASK_STATUSES: readonly TaskStatus[] = [
  'todo',
  'in_progress',
  'blocked',
  'done',
];

export function canRoleSetTaskStatus(
  role: 'company' | 'vendor' | 'host',
  currentStatus: TaskStatus,
  nextStatus: TaskStatus,
  hasLinkedOwnBooking: boolean
): boolean {
  if (role === 'company') {
    return COMPANY_ALLOWED_TASK_STATUSES.includes(nextStatus);
  }
  if (role === 'vendor') {
    if (!hasLinkedOwnBooking || currentStatus === 'cancelled') {
      return false;
    }
    return VENDOR_ALLOWED_TASK_STATUSES.includes(nextStatus);
  }
  return false;
}

export interface TaskProgressSummary {
  totalCount: number;
  doneCount: number;
  percentage: number;
}

/**
 * Computes checklist completion progress excluding `cancelled` tasks (and optionally
 * internal tasks when `hostVisibleOnly` is true).
 */
export function calculateTaskProgress(
  tasks: ReadonlyArray<{ status: TaskStatus; isVisibleToHost?: boolean }>,
  options?: { hostVisibleOnly?: boolean }
): TaskProgressSummary {
  const hostOnly = options?.hostVisibleOnly ?? false;
  const activeTasks = tasks.filter((t) => {
    if (t.status === 'cancelled') {
      return false;
    }
    if (hostOnly && t.isVisibleToHost === false) {
      return false;
    }
    return true;
  });

  const totalCount = activeTasks.length;
  if (totalCount === 0) {
    return { totalCount: 0, doneCount: 0, percentage: 0 };
  }

  const doneCount = activeTasks.filter((t) => t.status === 'done').length;
  const percentage = Math.round((doneCount / totalCount) * 100);
  return { totalCount, doneCount, percentage };
}

export interface EventCompletionReadiness {
  isEventInProgress: boolean;
  hasEventDatePassed: boolean;
  allBookingsClosed: boolean;
  openBookingsCount: number;
  isReadyMarked: boolean;
  isFinalFunded: boolean;
  isFinalRequested: boolean;
  isFinalApproved: boolean;
  canCompanyMarkReady: boolean;
  canHostApproveFinalAndComplete: boolean;
}

const FUNDED_OR_LATER_MILESTONE_STATUSES = new Set<MilestoneStatus>([
  'funded',
  'release_requested',
  'approved_for_release',
  'released',
]);

const REQUESTED_OR_LATER_MILESTONE_STATUSES = new Set<MilestoneStatus>([
  'release_requested',
  'approved_for_release',
  'released',
]);

const APPROVED_OR_LATER_MILESTONE_STATUSES = new Set<MilestoneStatus>([
  'approved_for_release',
  'released',
]);

export function evaluateEventCompletionReadiness(params: {
  eventStatus: EventStatus;
  hasEventDatePassed: boolean;
  bookingStatuses: readonly BookingStatus[];
  readyForCompletionAt: string | null;
  finalMilestoneStatus?: MilestoneStatus | null;
}): EventCompletionReadiness {
  const isEventInProgress = params.eventStatus === 'in_progress';
  const openBookingsCount = params.bookingStatuses.filter(
    (s) => s !== 'completed' && s !== 'cancelled'
  ).length;
  const allBookingsClosed = openBookingsCount === 0;
  const isReadyMarked = params.readyForCompletionAt !== null;
  const finalStatus = params.finalMilestoneStatus ?? null;

  const isFinalFunded =
    finalStatus !== null && FUNDED_OR_LATER_MILESTONE_STATUSES.has(finalStatus);
  const isFinalRequested =
    finalStatus !== null && REQUESTED_OR_LATER_MILESTONE_STATUSES.has(finalStatus);
  const isFinalApproved =
    finalStatus !== null && APPROVED_OR_LATER_MILESTONE_STATUSES.has(finalStatus);

  const canCompanyMarkReady =
    isEventInProgress &&
    params.hasEventDatePassed &&
    allBookingsClosed &&
    !isReadyMarked;

  const canHostApproveFinalAndComplete =
    isEventInProgress &&
    params.hasEventDatePassed &&
    allBookingsClosed &&
    isReadyMarked &&
    finalStatus === 'release_requested';

  return {
    isEventInProgress,
    hasEventDatePassed: params.hasEventDatePassed,
    allBookingsClosed,
    openBookingsCount,
    isReadyMarked,
    isFinalFunded,
    isFinalRequested,
    isFinalApproved,
    canCompanyMarkReady,
    canHostApproveFinalAndComplete,
  };
}
