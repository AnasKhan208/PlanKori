'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import type { z } from 'zod';
import {
  createSubmitBidSchema,
  createUpdateBidSchema,
  withdrawBidSchema,
  type BidValidationMessages,
} from '@/features/bidding/schemas';
import type { BidStatus, UserRole } from '@/lib/supabase/database.types';
import type { Json } from '@/lib/supabase/database.types';
import { createServerSupabase } from '@/lib/supabase/server';
import {
  actionError,
  actionSuccess,
  type ActionResult,
} from '@/lib/utils/action-result';
import { enforceUserRateLimit } from '@/lib/utils/rate-limit';

const SUBMIT_BID_RATE_LIMIT_MAX = 10;
const MANAGE_BID_RATE_LIMIT_MAX = 20;
const RATE_LIMIT_WINDOW_SEC = 3600;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function extractFieldErrors(
  issues: z.core.$ZodIssue[]
): Record<string, string[]> {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of issues) {
    const key = issue.path.map(String).join('.') || 'form';
    const existing = fieldErrors[key];
    if (existing) {
      existing.push(issue.message);
    } else {
      fieldErrors[key] = [issue.message];
    }
  }
  return fieldErrors;
}

async function loadBidValidationMessages(): Promise<BidValidationMessages> {
  const t = await getTranslations('bidding.validation');
  return {
    proposedAmountInvalid: t('proposedAmountInvalid'),
    proposedAmountDecimals: t('proposedAmountDecimals'),
    coverLetterMin: t('coverLetterMin'),
    coverLetterMax: t('coverLetterMax'),
    packageMinItems: t('packageMinItems'),
    packageMaxItems: t('packageMaxItems'),
    packageSizeExceeded: t('packageSizeExceeded'),
    packageItemTitleMin: t('packageItemTitleMin'),
    packageItemTitleMax: t('packageItemTitleMax'),
    packageItemDescMax: t('packageItemDescMax'),
    packageItemQtyInvalid: t('packageItemQtyInvalid'),
    packageItemUnitPriceInvalid: t('packageItemUnitPriceInvalid'),
    packageItemUnitPriceDecimals: t('packageItemUnitPriceDecimals'),
    timelineMaxItems: t('timelineMaxItems'),
    timelineSizeExceeded: t('timelineSizeExceeded'),
    timelineTitleMin: t('timelineTitleMin'),
    timelineTitleMax: t('timelineTitleMax'),
    timelineDueDateInvalid: t('timelineDueDateInvalid'),
    timelineNotesMax: t('timelineNotesMax'),
    validUntilInvalid: t('validUntilInvalid'),
    validUntilBounds: t('validUntilBounds'),
  };
}

async function getAuthenticatedActiveCompany(): Promise<
  | {
      ok: true;
      userId: string;
      role: UserRole;
      supabase: Awaited<ReturnType<typeof createServerSupabase>>;
    }
  | { ok: false; code: 'UNAUTHENTICATED' | 'FORBIDDEN' }
> {
  const supabase = await createServerSupabase();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return { ok: false, code: 'UNAUTHENTICATED' };
  }

  // Authoritative server role lookup from public.profiles (ADR-021)
  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role, is_active, deleted_at')
    .eq('id', user.id)
    .maybeSingle();

  if (
    !profile ||
    !profile.is_active ||
    profile.deleted_at !== null ||
    profile.role !== 'company'
  ) {
    return { ok: false, code: 'FORBIDDEN' };
  }

  return {
    ok: true,
    userId: profile.id,
    role: profile.role,
    supabase,
  };
}

function mapBidRpcError<T>(
  errorMessage: string,
  tErr: Awaited<ReturnType<typeof getTranslations<'bidding.errors'>>>
): ActionResult<T> {
  if (errorMessage.includes('VERIFICATION_REQUIRED')) {
    return actionError('VERIFICATION_REQUIRED', tErr('verificationRequired'));
  }
  if (errorMessage.includes('QUOTA_EXCEEDED')) {
    return actionError('QUOTA_EXCEEDED', tErr('quotaExceeded'));
  }
  if (errorMessage.includes('DUPLICATE_BID')) {
    return actionError('DUPLICATE_BID', tErr('duplicateBid'));
  }
  if (errorMessage.includes('UNAUTHENTICATED')) {
    return actionError('UNAUTHENTICATED', tErr('unauthenticated'));
  }
  if (errorMessage.includes('NOT_FOUND')) {
    return actionError('NOT_FOUND', tErr('notFound'));
  }
  if (errorMessage.includes('FORBIDDEN')) {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }
  if (errorMessage.includes('INVALID_STATE_TRANSITION')) {
    return actionError(
      'INVALID_STATE_TRANSITION',
      tErr('invalidStateTransition')
    );
  }
  if (errorMessage.includes('VALIDATION_ERROR')) {
    if (errorMessage.toLowerCase().includes('bid validity')) {
      return actionError('VALIDATION_ERROR', tErr('validUntilBounds'));
    }
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }
  return actionError('INTERNAL_ERROR', tErr('internalError'));
}

function revalidateBiddingPaths(eventId?: string): void {
  revalidatePath('/company/dashboard');
  revalidatePath('/company/jobs');
  revalidatePath('/company/bids');
  revalidatePath('/host/dashboard');
  revalidatePath('/host/events');
  if (eventId) {
    revalidatePath(`/company/jobs/${eventId}`);
    revalidatePath(`/host/events/${eventId}`);
  }
}

export async function submitBid(
  rawInput: unknown
): Promise<ActionResult<{ bidId: string }>> {
  const tErr = await getTranslations('bidding.errors');
  const validationMsgs = await loadBidValidationMessages();

  const caller = await getAuthenticatedActiveCompany();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const withinLimit = await enforceUserRateLimit({
    scope: 'bid-submit',
    userId: caller.userId,
    maxRequests: SUBMIT_BID_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });

  if (!withinLimit) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  // Load event dates from masked open view if eventId is a valid UUID
  const rawObj =
    typeof rawInput === 'object' && rawInput !== null
      ? (rawInput as Record<string, unknown>)
      : null;
  const candidateEventId =
    rawObj && typeof rawObj.eventId === 'string' ? rawObj.eventId.trim() : '';

  let eventBounds: { biddingDeadline?: string; eventDate?: string } = {};
  if (UUID_REGEX.test(candidateEventId)) {
    const { data: openEvt } = await caller.supabase
      .from('company_open_events')
      .select('bidding_deadline, event_date')
      .eq('id', candidateEventId)
      .maybeSingle();

    if (openEvt) {
      eventBounds = {
        biddingDeadline: openEvt.bidding_deadline,
        eventDate: openEvt.event_date,
      };
    }
  }

  const parsed = createSubmitBidSchema(validationMsgs, eventBounds).safeParse(
    rawInput
  );
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  try {
    const { data, error } = await caller.supabase.rpc('submit_bid', {
      p_event_id: parsed.data.eventId,
      p_proposed_amount: parsed.data.proposedAmount,
      p_cover_letter: parsed.data.coverLetter,
      p_package_details: parsed.data.packageDetails as unknown as Json,
      p_proposed_timeline: parsed.data.proposedTimeline as unknown as Json,
      p_valid_until: parsed.data.validUntil,
    });

    if (error || !data) {
      return mapBidRpcError(error?.message ?? '', tErr);
    }

    revalidateBiddingPaths(parsed.data.eventId);
    return actionSuccess({ bidId: data });
  } catch (err) {
    console.error('[bidding:submitBid] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function updateBid(
  rawInput: unknown
): Promise<ActionResult<{ bidId: string }>> {
  const tErr = await getTranslations('bidding.errors');
  const validationMsgs = await loadBidValidationMessages();

  const caller = await getAuthenticatedActiveCompany();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const withinLimit = await enforceUserRateLimit({
    scope: 'bid-manage',
    userId: caller.userId,
    maxRequests: MANAGE_BID_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });

  if (!withinLimit) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  const rawObj =
    typeof rawInput === 'object' && rawInput !== null
      ? (rawInput as Record<string, unknown>)
      : null;
  const candidateBidId =
    rawObj && typeof rawObj.bidId === 'string' ? rawObj.bidId.trim() : '';

  let eventIdForRevalidate: string | undefined;
  let eventBounds: { biddingDeadline?: string; eventDate?: string } = {};

  if (UUID_REGEX.test(candidateBidId)) {
    const { data: bidRow } = await caller.supabase
      .from('bids')
      .select('id, event_id')
      .eq('id', candidateBidId)
      .maybeSingle();

    if (bidRow) {
      eventIdForRevalidate = bidRow.event_id;
      const { data: evtRow } = await caller.supabase
        .from('company_bidded_events')
        .select('bidding_deadline, event_date')
        .eq('id', bidRow.event_id)
        .maybeSingle();

      if (evtRow) {
        eventBounds = {
          biddingDeadline: evtRow.bidding_deadline,
          eventDate: evtRow.event_date,
        };
      }
    }
  }

  const parsed = createUpdateBidSchema(validationMsgs, eventBounds).safeParse(
    rawInput
  );
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  try {
    const { data, error } = await caller.supabase.rpc('update_bid', {
      p_bid_id: parsed.data.bidId,
      p_proposed_amount: parsed.data.proposedAmount,
      p_cover_letter: parsed.data.coverLetter,
      p_package_details: parsed.data.packageDetails as unknown as Json,
      p_proposed_timeline: parsed.data.proposedTimeline as unknown as Json,
      p_valid_until: parsed.data.validUntil,
    });

    if (error || !data) {
      return mapBidRpcError(error?.message ?? '', tErr);
    }

    revalidateBiddingPaths(eventIdForRevalidate);
    return actionSuccess({ bidId: data });
  } catch (err) {
    console.error('[bidding:updateBid] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function withdrawBid(
  rawInput: unknown
): Promise<ActionResult<{ bidId: string; status: BidStatus }>> {
  const tErr = await getTranslations('bidding.errors');

  const caller = await getAuthenticatedActiveCompany();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = withdrawBidSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  const withinLimit = await enforceUserRateLimit({
    scope: 'bid-manage',
    userId: caller.userId,
    maxRequests: MANAGE_BID_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });

  if (!withinLimit) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  const { data: bidRow } = await caller.supabase
    .from('bids')
    .select('id, event_id')
    .eq('id', parsed.data.bidId)
    .maybeSingle();

  try {
    const { data, error } = await caller.supabase.rpc('withdraw_bid', {
      p_bid_id: parsed.data.bidId,
    });

    if (error || !data) {
      return mapBidRpcError(error?.message ?? '', tErr);
    }

    revalidateBiddingPaths(bidRow?.event_id);
    return actionSuccess({ bidId: parsed.data.bidId, status: data });
  } catch (err) {
    console.error('[bidding:withdrawBid] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}
