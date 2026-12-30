'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import type { z } from 'zod';
import {
  addEventAttachmentSchema,
  closeEventBiddingSchema,
  createCancelEventSchema,
  createCompanyWithdrawSchema,
  createEventDraftSchema,
  createInviteCompanySchema,
  createPublishedEventEditSchema,
  publishEventSchema,
  removeEventAttachmentSchema,
  searchInvitableCompaniesSchema,
  setEventInviteOnlySchema,
  type EventValidationMessages,
} from '@/features/events/schemas';
import {
  searchInvitableCompanies,
  type InvitableCompaniesResult,
} from '@/features/events/queries';
import type { EventStatus, UserRole } from '@/lib/supabase/database.types';
import { createServerSupabase } from '@/lib/supabase/server';
import {
  actionError,
  actionSuccess,
  type ActionResult,
} from '@/lib/utils/action-result';
import { normalizeTimeToHHMM } from '@/lib/utils/date';
import { scheduleEmailDispatch } from '@/lib/email/dispatcher';
import { enforceUserRateLimit } from '@/lib/utils/rate-limit';
import {
  EVENT_ATTACHMENT_MAX_COUNT,
  parseEventAttachmentPath,
  validateVerificationFileMetadata,
} from '@/lib/utils/storage-safety';

const DRAFT_RATE_LIMIT_MAX = 30;
const EVENT_ACTION_RATE_LIMIT_MAX = 20;
const CANCEL_ACTION_RATE_LIMIT_MAX = 10;
const INVITE_RATE_LIMIT_MAX = 30;
const UPLOAD_RATE_LIMIT_MAX = 20;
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

async function loadEventValidationMessages(): Promise<EventValidationMessages> {
  const t = await getTranslations('events.validation');
  return {
    categoryRequired: t('categoryRequired'),
    titleMin: t('titleMin'),
    titleMax: t('titleMax'),
    descriptionMin: t('descriptionMin'),
    descriptionMax: t('descriptionMax'),
    eventDateInvalid: t('eventDateInvalid'),
    eventDateFuture: t('eventDateFuture'),
    eventEndDateInvalid: t('eventEndDateInvalid'),
    eventEndDateOrder: t('eventEndDateOrder'),
    startTimeInvalid: t('startTimeInvalid'),
    divisionRequired: t('divisionRequired'),
    districtRequired: t('districtRequired'),
    districtMismatch: t('districtMismatch'),
    venueNameMax: t('venueNameMax'),
    addressLineMax: t('addressLineMax'),
    guestCountMin: t('guestCountMin'),
    guestCountMax: t('guestCountMax'),
    budgetMinInvalid: t('budgetMinInvalid'),
    budgetMaxInvalid: t('budgetMaxInvalid'),
    budgetDecimals: t('budgetDecimals'),
    budgetOrder: t('budgetOrder'),
    biddingDeadlineInvalid: t('biddingDeadlineInvalid'),
    biddingDeadlineFuture: t('biddingDeadlineFuture'),
    biddingDeadlineBeforeEvent: t('biddingDeadlineBeforeEvent'),
    cancelReasonMin: t('cancelReasonMin'),
    cancelReasonMax: t('cancelReasonMax'),
  };
}

async function getAuthenticatedActiveHost(): Promise<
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
    profile.role !== 'host'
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

function mapEventRpcError<T>(
  errorMessage: string,
  tErr: Awaited<ReturnType<typeof getTranslations<'events.errors'>>>
): ActionResult<T> {
  if (errorMessage.includes('PREVIEW_CHANGED')) {
    return actionError('PREVIEW_CHANGED', tErr('previewChanged'));
  }
  if (errorMessage.includes('SUBSCRIPTION_REQUIRED')) {
    return actionError('SUBSCRIPTION_REQUIRED', tErr('subscriptionRequired'));
  }
  if (errorMessage.includes('INVITE_LIMIT_REACHED')) {
    return actionError('INVITE_LIMIT_REACHED', tErr('inviteLimitReached'));
  }
  if (errorMessage.includes('VERIFICATION_REQUIRED')) {
    return actionError('VERIFICATION_REQUIRED', tErr('targetNotVerified'));
  }
  if (errorMessage.includes('QUOTA_EXCEEDED')) {
    return actionError('QUOTA_EXCEEDED', tErr('quotaExceeded'));
  }
  if (errorMessage.includes('UNAUTHENTICATED')) {
    return actionError('UNAUTHENTICATED', tErr('unauthenticated'));
  }
  if (errorMessage.includes('NOT_FOUND')) {
    if (errorMessage.toLowerCase().includes('company')) {
      return actionError('NOT_FOUND', tErr('companyNotFound'));
    }
    return actionError('NOT_FOUND', tErr('eventNotFound'));
  }
  if (errorMessage.includes('FORBIDDEN')) {
    if (errorMessage.toLowerCase().includes('invite-only')) {
      return actionError('FORBIDDEN', tErr('inviteOnlyUpgradeRequired'));
    }
    return actionError('FORBIDDEN', tErr('forbidden'));
  }
  if (errorMessage.includes('INVALID_STATE_TRANSITION')) {
    if (errorMessage.toLowerCase().includes('active bids exist')) {
      return actionError(
        'INVALID_STATE_TRANSITION',
        tErr('publishedBidsLocked')
      );
    }
    if (errorMessage.includes('Slice S12') || errorMessage.toLowerCase().includes('on or after the event date')) {
      return actionError('INVALID_STATE_TRANSITION', tErr('onOrAfterEventDate'));
    }
    if (errorMessage.toLowerCase().includes('pending release')) {
      return actionError('INVALID_STATE_TRANSITION', tErr('pendingReleaseBlocksCancel'));
    }
    if (errorMessage.includes('Slice S11')) {
      return actionError('INVALID_STATE_TRANSITION', tErr('cancelAfterAwardS11'));
    }
    if (errorMessage.toLowerCase().includes('invited')) {
      return actionError('INVALID_STATE_TRANSITION', tErr('inviteEventNotOpen'));
    }
    return actionError('INVALID_STATE_TRANSITION', tErr('invalidStateTransition'));
  }
  if (errorMessage.includes('VALIDATION_ERROR')) {
    if (errorMessage.toLowerCase().includes('already been invited')) {
      return actionError('VALIDATION_ERROR', tErr('alreadyInvited'));
    }
    if (errorMessage.toLowerCase().includes('invitation message')) {
      return actionError('VALIDATION_ERROR', tErr('inviteMessageTooLong'));
    }
    if (errorMessage.includes('20 draft')) {
      return actionError('VALIDATION_ERROR', tErr('draftLimitReached'));
    }
    if (errorMessage.includes('5 attachments')) {
      return actionError('VALIDATION_ERROR', tErr('maxAttachmentsReached'));
    }
    if (errorMessage.toLowerCase().includes('cancellation reason')) {
      return actionError('VALIDATION_ERROR', tErr('cancelReasonInvalid'));
    }
    if (errorMessage.toLowerCase().includes('bidding deadline')) {
      return actionError('VALIDATION_ERROR', tErr('invalidBiddingDeadline'));
    }
    if (errorMessage.toLowerCase().includes('event date')) {
      return actionError('VALIDATION_ERROR', tErr('invalidEventDate'));
    }
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }
  return actionError('INTERNAL_ERROR', tErr('internalError'));
}

function revalidateHostEventPaths(eventId?: string): void {
  revalidatePath('/host/dashboard');
  revalidatePath('/host/events');
  revalidatePath('/host/events/new');
  revalidatePath('/host/payments');
  revalidatePath('/company/dashboard');
  revalidatePath('/company/events');
  revalidatePath('/company/bookings');
  revalidatePath('/company/payments');
  revalidatePath('/vendor/dashboard');
  revalidatePath('/vendor/bookings');
  revalidatePath('/vendor/availability');
  revalidatePath('/vendor/payments');
  revalidatePath('/messages');
  if (eventId) {
    revalidatePath(`/host/events/${eventId}`);
    revalidatePath(`/company/events/${eventId}`);
  }
}

async function fetchRealAttachmentObjectMetadata(
  supabase: Awaited<ReturnType<typeof createServerSupabase>>,
  folderPath: string,
  fileName: string,
  normalizedPath: string
): Promise<{ sizeBytes: number; mimeType: string } | null> {
  const { data: infoData, error: infoError } = await supabase.storage
    .from('event-attachments')
    .info(normalizedPath);

  if (!infoError && infoData) {
    const infoSize =
      typeof infoData.size === 'number'
        ? infoData.size
        : typeof infoData.metadata?.size === 'number'
          ? infoData.metadata.size
          : undefined;
    const infoMime =
      typeof infoData.contentType === 'string' && infoData.contentType
        ? infoData.contentType
        : typeof infoData.metadata?.mimetype === 'string'
          ? infoData.metadata.mimetype
          : undefined;

    if (typeof infoSize === 'number' && typeof infoMime === 'string') {
      return { sizeBytes: infoSize, mimeType: infoMime };
    }
  }

  const { data: listed, error: listError } = await supabase.storage
    .from('event-attachments')
    .list(folderPath, {
      limit: 25,
      search: fileName,
    });

  if (listError || !listed) {
    return null;
  }

  const exactFile = listed.find(
    (entry) => entry.id !== null && entry.name === fileName
  );
  if (
    !exactFile ||
    !exactFile.metadata ||
    typeof exactFile.metadata.size !== 'number' ||
    typeof exactFile.metadata.mimetype !== 'string'
  ) {
    return null;
  }

  return {
    sizeBytes: exactFile.metadata.size,
    mimeType: exactFile.metadata.mimetype,
  };
}

/**
 * Creates a new draft or updates an existing `draft` (full content) or
 * `published` (limited fields per D5) event using D1 column-limited privileges.
 */
export async function createOrUpdateEventDraft(
  rawInput: unknown
): Promise<ActionResult<{ eventId: string }>> {
  const tErr = await getTranslations('events.errors');
  const validationMsgs = await loadEventValidationMessages();

  const caller = await getAuthenticatedActiveHost();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const withinLimit = await enforceUserRateLimit({
    scope: 'event-draft',
    userId: caller.userId,
    maxRequests: DRAFT_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });

  if (!withinLimit) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  const rawRecord =
    typeof rawInput === 'object' && rawInput !== null
      ? (rawInput as Record<string, unknown>)
      : null;
  const candidateEventId =
    rawRecord && typeof rawRecord.eventId === 'string'
      ? rawRecord.eventId.trim()
      : '';

  try {
    if (candidateEventId) {
      if (!UUID_REGEX.test(candidateEventId)) {
        return actionError('VALIDATION_ERROR', tErr('validationError'));
      }

      const { data: existingEvent } = await caller.supabase
        .from('events')
        .select(
          'id, host_id, status, category_id, event_date, event_end_date, division, district, guest_count, budget_min, budget_max, bidding_deadline, is_invite_only'
        )
        .eq('id', candidateEventId)
        .is('deleted_at', null)
        .maybeSingle();

      if (!existingEvent) {
        return actionError('NOT_FOUND', tErr('eventNotFound'));
      }

      if (existingEvent.host_id !== caller.userId) {
        return actionError('FORBIDDEN', tErr('forbidden'));
      }

      if (existingEvent.status === 'published') {
        const { count: activeBidsCount } = await caller.supabase
          .from('bids')
          .select('id', { count: 'exact', head: true })
          .eq('event_id', existingEvent.id)
          .in('status', ['submitted', 'shortlisted']);

        if ((activeBidsCount ?? 0) > 0) {
          return actionError(
            'INVALID_STATE_TRANSITION',
            tErr('publishedBidsLocked')
          );
        }

        // D5(b): published events only allow edits to title, description, venue_name, address_line, start_time
        const parsedPub =
          createPublishedEventEditSchema(validationMsgs).safeParse(rawInput);
        if (!parsedPub.success) {
          return actionError(
            'VALIDATION_ERROR',
            tErr('validationError'),
            extractFieldErrors(parsedPub.error.issues)
          );
        }

        // Reject attempts to alter locked fields on a published event
        if (rawRecord) {
          const lockedMismatch =
            (rawRecord.categoryId !== undefined &&
              rawRecord.categoryId !== existingEvent.category_id) ||
            (rawRecord.eventDate !== undefined &&
              rawRecord.eventDate !== existingEvent.event_date) ||
            (rawRecord.eventEndDate !== undefined &&
              (rawRecord.eventEndDate || null) !==
                (existingEvent.event_end_date ?? null)) ||
            (rawRecord.division !== undefined &&
              rawRecord.division !== existingEvent.division) ||
            (rawRecord.district !== undefined &&
              rawRecord.district !== existingEvent.district) ||
            (rawRecord.guestCount !== undefined &&
              Number(rawRecord.guestCount) !== existingEvent.guest_count) ||
            (rawRecord.budgetMin !== undefined &&
              Number(rawRecord.budgetMin) !== Number(existingEvent.budget_min)) ||
            (rawRecord.budgetMax !== undefined &&
              Number(rawRecord.budgetMax) !== Number(existingEvent.budget_max)) ||
            (rawRecord.biddingDeadline !== undefined &&
              Date.parse(String(rawRecord.biddingDeadline)) !==
                Date.parse(existingEvent.bidding_deadline));

          if (lockedMismatch) {
            return actionError(
              'VALIDATION_ERROR',
              tErr('publishedFieldsLocked')
            );
          }
        }

        const { error: pubUpdateError } = await caller.supabase
          .from('events')
          .update({
            title: parsedPub.data.title,
            description: parsedPub.data.description,
            venue_name: parsedPub.data.venueName,
            address_line: parsedPub.data.addressLine,
            start_time: parsedPub.data.startTime,
          })
          .eq('id', existingEvent.id)
          .eq('host_id', caller.userId);

        if (pubUpdateError) {
          return mapEventRpcError(pubUpdateError.message, tErr);
        }

        if (
          parsedPub.data.isInviteOnly !== undefined &&
          parsedPub.data.isInviteOnly !== existingEvent.is_invite_only
        ) {
          const { error: invErr } = await caller.supabase.rpc(
            'set_event_invite_only',
            {
              p_event_id: existingEvent.id,
              p_value: parsedPub.data.isInviteOnly,
            }
          );
          if (invErr) {
            return mapEventRpcError(invErr.message, tErr);
          }
        }

        revalidateHostEventPaths(existingEvent.id);
        return actionSuccess({ eventId: existingEvent.id });
      }

      if (existingEvent.status !== 'draft') {
        return actionError(
          'INVALID_STATE_TRANSITION',
          tErr('invalidStateTransition')
        );
      }
    }

    // New draft OR existing draft
    const parsed = createEventDraftSchema(validationMsgs).safeParse(rawInput);
    if (!parsed.success) {
      return actionError(
        'VALIDATION_ERROR',
        tErr('validationError'),
        extractFieldErrors(parsed.error.issues)
      );
    }

    // Verify category exists and is active
    const { data: categoryRow } = await caller.supabase
      .from('event_categories')
      .select('id')
      .eq('id', parsed.data.categoryId)
      .eq('is_active', true)
      .maybeSingle();

    if (!categoryRow) {
      return actionError('VALIDATION_ERROR', validationMsgs.categoryRequired, {
        categoryId: [validationMsgs.categoryRequired],
      });
    }

    if (parsed.data.eventId) {
      // Update existing draft (D1 content columns only)
      const { error: updateErr } = await caller.supabase
        .from('events')
        .update({
          category_id: parsed.data.categoryId,
          title: parsed.data.title,
          description: parsed.data.description,
          event_date: parsed.data.eventDate,
          event_end_date: parsed.data.eventEndDate,
          start_time: parsed.data.startTime,
          division: parsed.data.division,
          district: parsed.data.district,
          venue_name: parsed.data.venueName,
          address_line: parsed.data.addressLine,
          guest_count: parsed.data.guestCount,
          budget_min: parsed.data.budgetMin,
          budget_max: parsed.data.budgetMax,
          bidding_deadline: parsed.data.biddingDeadline,
        })
        .eq('id', parsed.data.eventId)
        .eq('host_id', caller.userId);

      if (updateErr) {
        return mapEventRpcError(updateErr.message, tErr);
      }

      const { error: invErr } = await caller.supabase.rpc(
        'set_event_invite_only',
        {
          p_event_id: parsed.data.eventId,
          p_value: parsed.data.isInviteOnly,
        }
      );

      if (invErr) {
        return mapEventRpcError(invErr.message, tErr);
      }

      revalidateHostEventPaths(parsed.data.eventId);
      return actionSuccess({ eventId: parsed.data.eventId });
    }

    // Insert new draft (strictly D1-granted INSERT columns; never status/is_invite_only)
    const { data: inserted, error: insertErr } = await caller.supabase
      .from('events')
      .insert({
        host_id: caller.userId,
        category_id: parsed.data.categoryId,
        title: parsed.data.title,
        description: parsed.data.description,
        event_date: parsed.data.eventDate,
        event_end_date: parsed.data.eventEndDate,
        start_time: parsed.data.startTime,
        division: parsed.data.division,
        district: parsed.data.district,
        venue_name: parsed.data.venueName,
        address_line: parsed.data.addressLine,
        guest_count: parsed.data.guestCount,
        budget_min: parsed.data.budgetMin,
        budget_max: parsed.data.budgetMax,
        bidding_deadline: parsed.data.biddingDeadline,
      })
      .select('id')
      .single();

    if (insertErr || !inserted) {
      return mapEventRpcError(insertErr?.message ?? '', tErr);
    }

    if (parsed.data.isInviteOnly) {
      const { error: invErr } = await caller.supabase.rpc(
        'set_event_invite_only',
        {
          p_event_id: inserted.id,
          p_value: true,
        }
      );
      if (invErr) {
        return mapEventRpcError(invErr.message, tErr);
      }
    }

    revalidateHostEventPaths(inserted.id);
    return actionSuccess({ eventId: inserted.id });
  } catch (err) {
    console.error('[events:createOrUpdateEventDraft] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function publishEvent(
  rawInput: unknown
): Promise<ActionResult<{ eventId: string; status: 'published' }>> {
  const tErr = await getTranslations('events.errors');

  const caller = await getAuthenticatedActiveHost();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = publishEventSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  const withinLimit = await enforceUserRateLimit({
    scope: 'event-action',
    userId: caller.userId,
    maxRequests: EVENT_ACTION_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });

  if (!withinLimit) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { error } = await caller.supabase.rpc('publish_event', {
      p_event_id: parsed.data.eventId,
    });

    if (error) {
      return mapEventRpcError(error.message, tErr);
    }

    revalidateHostEventPaths(parsed.data.eventId);
    return actionSuccess({
      eventId: parsed.data.eventId,
      status: 'published',
    });
  } catch (err) {
    console.error('[events:publishEvent] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function addEventAttachment(
  rawInput: unknown
): Promise<ActionResult<{ attachmentId: string }>> {
  const tErr = await getTranslations('events.errors');

  const caller = await getAuthenticatedActiveHost();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = addEventAttachmentSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const parsedPath = parseEventAttachmentPath(parsed.data.filePath);
  if (
    !parsedPath ||
    parsedPath.hostId !== caller.userId.toLowerCase() ||
    parsedPath.eventId !== parsed.data.eventId.toLowerCase()
  ) {
    return actionError('FORBIDDEN', tErr('invalidStoragePath'));
  }

  const withinLimit = await enforceUserRateLimit({
    scope: 'upload',
    userId: caller.userId,
    maxRequests: UPLOAD_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });

  if (!withinLimit) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const [eventRes, countRes] = await Promise.all([
      caller.supabase
        .from('events')
        .select('id, host_id, status')
        .eq('id', parsed.data.eventId)
        .is('deleted_at', null)
        .maybeSingle(),
      caller.supabase
        .from('event_attachments')
        .select('id', { count: 'exact', head: true })
        .eq('event_id', parsed.data.eventId),
    ]);

    if (!eventRes.data) {
      return actionError('NOT_FOUND', tErr('eventNotFound'));
    }

    if (eventRes.data.host_id !== caller.userId) {
      return actionError('FORBIDDEN', tErr('forbidden'));
    }

    if (
      eventRes.data.status !== 'draft' &&
      eventRes.data.status !== 'published'
    ) {
      return actionError(
        'INVALID_STATE_TRANSITION',
        tErr('attachmentsLocked')
      );
    }

    if ((countRes.count ?? 0) >= EVENT_ATTACHMENT_MAX_COUNT) {
      return actionError('VALIDATION_ERROR', tErr('maxAttachmentsReached'));
    }

    // D7: Verify object exists and inspect real byte size and MIME type from storage metadata
    const storageMeta = await fetchRealAttachmentObjectMetadata(
      caller.supabase,
      `${parsedPath.hostId}/${parsedPath.eventId}`,
      parsedPath.fileName,
      parsedPath.normalizedPath
    );

    if (!storageMeta) {
      return actionError('NOT_FOUND', tErr('uploadedObjectNotFound'));
    }

    const checkedMeta = validateVerificationFileMetadata(storageMeta);
    if (!checkedMeta.valid || !checkedMeta.sizeBytes || !checkedMeta.mimeType) {
      if (checkedMeta.reason === 'FILE_TOO_LARGE') {
        return actionError('VALIDATION_ERROR', tErr('attachmentTooLarge'));
      }
      return actionError('VALIDATION_ERROR', tErr('attachmentInvalidMime'));
    }

    const { data: inserted, error: insertErr } = await caller.supabase
      .from('event_attachments')
      .insert({
        event_id: parsed.data.eventId,
        uploaded_by: caller.userId,
        file_path: parsedPath.normalizedPath,
        file_name: parsed.data.fileName,
        mime_type: checkedMeta.mimeType,
        file_size_bytes: checkedMeta.sizeBytes,
      })
      .select('id')
      .single();

    if (insertErr || !inserted) {
      return mapEventRpcError(insertErr?.message ?? '', tErr);
    }

    revalidateHostEventPaths(parsed.data.eventId);
    return actionSuccess({ attachmentId: inserted.id });
  } catch (err) {
    console.error('[events:addEventAttachment] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function removeEventAttachment(
  rawInput: unknown
): Promise<ActionResult<{ attachmentId: string }>> {
  const tErr = await getTranslations('events.errors');

  const caller = await getAuthenticatedActiveHost();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = removeEventAttachmentSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  const withinLimit = await enforceUserRateLimit({
    scope: 'upload',
    userId: caller.userId,
    maxRequests: UPLOAD_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });

  if (!withinLimit) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const [eventRes, attRes] = await Promise.all([
      caller.supabase
        .from('events')
        .select('id, host_id, status')
        .eq('id', parsed.data.eventId)
        .is('deleted_at', null)
        .maybeSingle(),
      caller.supabase
        .from('event_attachments')
        .select('id, event_id, uploaded_by, file_path')
        .eq('id', parsed.data.attachmentId)
        .eq('event_id', parsed.data.eventId)
        .maybeSingle(),
    ]);

    if (!eventRes.data || !attRes.data) {
      return actionError('NOT_FOUND', tErr('attachmentNotFound'));
    }

    if (
      eventRes.data.host_id !== caller.userId ||
      attRes.data.uploaded_by !== caller.userId
    ) {
      return actionError('FORBIDDEN', tErr('forbidden'));
    }

    if (
      eventRes.data.status !== 'draft' &&
      eventRes.data.status !== 'published'
    ) {
      return actionError(
        'INVALID_STATE_TRANSITION',
        tErr('attachmentsLocked')
      );
    }

    const { error: deleteErr } = await caller.supabase
      .from('event_attachments')
      .delete()
      .eq('id', attRes.data.id)
      .eq('uploaded_by', caller.userId);

    if (deleteErr) {
      return mapEventRpcError(deleteErr.message, tErr);
    }

    // D7: Remove storage object when attachment row is deleted
    await caller.supabase.storage
      .from('event-attachments')
      .remove([attRes.data.file_path]);

    revalidateHostEventPaths(parsed.data.eventId);
    return actionSuccess({ attachmentId: attRes.data.id });
  } catch (err) {
    console.error('[events:removeEventAttachment] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function closeEventBidding(
  rawInput: unknown
): Promise<ActionResult<{ status: 'bidding_closed' }>> {
  const tErr = await getTranslations('events.errors');

  const caller = await getAuthenticatedActiveHost();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = closeEventBiddingSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  const withinLimit = await enforceUserRateLimit({
    scope: 'event-action',
    userId: caller.userId,
    maxRequests: EVENT_ACTION_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });

  if (!withinLimit) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { error } = await caller.supabase.rpc('close_event_bidding', {
      p_event_id: parsed.data.eventId,
    });

    if (error) {
      return mapEventRpcError(error.message, tErr);
    }

    revalidateHostEventPaths(parsed.data.eventId);
    return actionSuccess({ status: 'bidding_closed' });
  } catch (err) {
    console.error('[events:closeEventBidding] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function cancelEvent(
  rawInput: unknown
): Promise<ActionResult<{ status: 'cancelled' }>> {
  const tErr = await getTranslations('events.errors');
  const validationMsgs = await loadEventValidationMessages();

  const caller = await getAuthenticatedActiveHost();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = createCancelEventSchema(validationMsgs).safeParse(rawInput);
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const withinLimit = await enforceUserRateLimit({
    scope: 'cancel-action',
    userId: caller.userId,
    maxRequests: CANCEL_ACTION_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });

  if (!withinLimit) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { error } = await caller.supabase.rpc('cancel_event', {
      p_event_id: parsed.data.eventId,
      p_reason: parsed.data.reason,
      p_expected_hash: parsed.data.expectedHash ?? null,
    });

    if (error) {
      return mapEventRpcError(error.message, tErr);
    }

    scheduleEmailDispatch();
    revalidateHostEventPaths(parsed.data.eventId);
    return actionSuccess({ status: 'cancelled' });
  } catch (err) {
    console.error('[events:cancelEvent] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function companyWithdrawFromEvent(
  rawInput: unknown
): Promise<ActionResult<{ eventId: string; status: 'cancelled'; strikesLast90d: number }>> {
  const tErr = await getTranslations('events.errors');
  const validationMsgs = await loadEventValidationMessages();

  const supabase = await createServerSupabase();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return actionError('UNAUTHENTICATED', tErr('unauthenticated'));
  }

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
    return actionError('FORBIDDEN', tErr('forbidden'));
  }

  const parsed = createCompanyWithdrawSchema(validationMsgs).safeParse(rawInput);
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const withinLimit = await enforceUserRateLimit({
    scope: 'cancel-action',
    userId: profile.id,
    maxRequests: CANCEL_ACTION_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });

  if (!withinLimit) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { data, error } = await supabase.rpc('company_withdraw_from_event', {
      p_event_id: parsed.data.eventId,
      p_reason: parsed.data.reason,
      p_expected_hash: parsed.data.expectedHash,
    });

    if (error) {
      return mapEventRpcError(error.message, tErr);
    }

    const payload =
      data && typeof data === 'object' && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : {};

    scheduleEmailDispatch();
    revalidateHostEventPaths(parsed.data.eventId);
    return actionSuccess({
      eventId: parsed.data.eventId,
      status: 'cancelled',
      strikesLast90d: Number(payload.strikes_last_90d ?? 1),
    });
  } catch (err) {
    console.error('[events:companyWithdrawFromEvent] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function setEventInviteOnly(
  rawInput: unknown
): Promise<ActionResult<{ eventId: string; isInviteOnly: boolean }>> {
  const tErr = await getTranslations('events.errors');

  const caller = await getAuthenticatedActiveHost();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = setEventInviteOnlySchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  const withinLimit = await enforceUserRateLimit({
    scope: 'event-action',
    userId: caller.userId,
    maxRequests: EVENT_ACTION_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });

  if (!withinLimit) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { error } = await caller.supabase.rpc('set_event_invite_only', {
      p_event_id: parsed.data.eventId,
      p_value: parsed.data.isInviteOnly,
    });

    if (error) {
      return mapEventRpcError(error.message, tErr);
    }

    revalidateHostEventPaths(parsed.data.eventId);
    return actionSuccess({
      eventId: parsed.data.eventId,
      isInviteOnly: parsed.data.isInviteOnly,
    });
  } catch (err) {
    console.error('[events:setEventInviteOnly] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function inviteCompanyToEvent(
  rawInput: unknown
): Promise<ActionResult<{ invitationId: string }>> {
  const tErr = await getTranslations('events.errors');
  const tVal = await getTranslations('events.validation');

  const caller = await getAuthenticatedActiveHost();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = createInviteCompanySchema({
    inviteMessageMax: tVal('inviteMessageMax'),
  }).safeParse(rawInput);

  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const withinLimit = await enforceUserRateLimit({
    scope: 'event-invite',
    userId: caller.userId,
    maxRequests: INVITE_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });

  if (!withinLimit) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { data, error } = await caller.supabase.rpc('invite_company_to_event', {
      p_event_id: parsed.data.eventId,
      p_company_id: parsed.data.companyId,
      p_message: parsed.data.message,
    });

    if (error || !data) {
      return mapEventRpcError(error?.message ?? '', tErr);
    }

    revalidateHostEventPaths(parsed.data.eventId);
    revalidatePath('/company/jobs');
    revalidatePath(`/company/jobs/${parsed.data.eventId}`);
    revalidatePath('/company/dashboard');
    scheduleEmailDispatch();

    return actionSuccess({ invitationId: data });
  } catch (err) {
    console.error('[events:inviteCompanyToEvent] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function searchInvitableCompaniesAction(
  rawInput: unknown
): Promise<ActionResult<InvitableCompaniesResult>> {
  const tErr = await getTranslations('events.errors');

  const caller = await getAuthenticatedActiveHost();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = searchInvitableCompaniesSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  try {
    const { data: evt } = await caller.supabase
      .from('events')
      .select('id, host_id, division')
      .eq('id', parsed.data.eventId)
      .is('deleted_at', null)
      .maybeSingle();

    if (!evt) {
      return actionError('NOT_FOUND', tErr('eventNotFound'));
    }
    if (evt.host_id !== caller.userId) {
      return actionError('FORBIDDEN', tErr('forbidden'));
    }

    const result = await searchInvitableCompanies({
      eventId: evt.id,
      eventDivision: evt.division,
      q: parsed.data.q,
      division: parsed.data.division,
      serviceAreaOnly: parsed.data.serviceAreaOnly,
      page: parsed.data.page,
    });

    return actionSuccess(result);
  } catch (err) {
    console.error('[events:searchInvitableCompaniesAction] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export type { EventStatus };
export { normalizeTimeToHHMM };
