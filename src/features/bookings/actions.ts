'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import type { z } from 'zod';
import {
  createCancelBookingSchema,
  createConfirmBookingCompletedSchema,
  createEventSignOffSchema,
  createMarkDeliveredSchema,
  createReorderEventTasksSchema,
  createSetTaskStatusSchema,
  createStartDeliverySchema,
  createUpsertEventTaskSchema,
  type BookingsValidationMessages,
  type CancelBookingInput,
  type ConfirmBookingCompletedInput,
  type EventSignOffInput,
  type MarkDeliveredInput,
  type ReorderEventTasksInput,
  type SetTaskStatusInput,
  type StartDeliveryInput,
  type UpsertEventTaskInput,
} from '@/features/bookings/schemas';
import type {
  BookingStatus,
  EventStatus,
  TaskStatus,
  UserRole,
} from '@/lib/supabase/database.types';
import { createServerSupabase } from '@/lib/supabase/server';
import {
  actionError,
  actionSuccess,
  type ActionResult,
} from '@/lib/utils/action-result';
import { enforceUserRateLimit } from '@/lib/utils/rate-limit';

const BOOKING_ACTION_RATE_LIMIT_MAX = 30;
const TASK_WRITE_RATE_LIMIT_MAX = 120;
const TASK_REORDER_RATE_LIMIT_MAX = 60;
const EVENT_COMPLETE_RATE_LIMIT_MAX = 20;
const RATE_LIMIT_WINDOW_SEC = 3600;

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

async function loadBookingsValidationMessages(): Promise<BookingsValidationMessages> {
  const t = await getTranslations('bookings.validation');
  return {
    bookingRequired: t('bookingRequired'),
    eventRequired: t('eventRequired'),
    taskRequired: t('taskRequired'),
    titleMin: t('titleMin'),
    titleMax: t('titleMax'),
    descriptionMax: t('descriptionMax'),
    dueAtInvalid: t('dueAtInvalid'),
    taskStatusInvalid: t('taskStatusInvalid'),
    taskNoteMax: t('taskNoteMax'),
    taskIdsRequired: t('taskIdsRequired'),
    deliveryNoteMax: t('deliveryNoteMax'),
    cancellationReasonMin: t('cancellationReasonMin'),
    cancellationReasonMax: t('cancellationReasonMax'),
  };
}

async function getAuthenticatedActiveRoleCaller(
  allowedRoles: readonly ('host' | 'company' | 'vendor')[]
): Promise<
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

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role, is_active, deleted_at')
    .eq('id', user.id)
    .maybeSingle();

  if (
    !profile ||
    !profile.is_active ||
    profile.deleted_at !== null ||
    !(allowedRoles as readonly string[]).includes(profile.role)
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

function mapBookingsRpcError<T>(
  errorMessage: string,
  tErr: Awaited<ReturnType<typeof getTranslations<'bookings.errors'>>>
): ActionResult<T> {
  if (errorMessage.includes('UNAUTHENTICATED')) {
    return actionError('UNAUTHENTICATED', tErr('unauthenticated'));
  }
  if (errorMessage.includes('VERIFICATION_REQUIRED')) {
    return actionError('VERIFICATION_REQUIRED', tErr('verificationRequired'));
  }
  if (errorMessage.includes('DATE_UNAVAILABLE')) {
    return actionError('DATE_UNAVAILABLE', tErr('dateUnavailable'));
  }
  if (errorMessage.includes('NOT_FOUND')) {
    return actionError('NOT_FOUND', tErr('notFound'));
  }
  if (errorMessage.includes('FORBIDDEN')) {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }
  if (errorMessage.includes('INVALID_STATE_TRANSITION')) {
    if (errorMessage.includes('Slice S11')) {
      return actionError('INVALID_STATE_TRANSITION', tErr('cancelFundedS11'));
    }
    if (errorMessage.includes('one day before service date')) {
      return actionError(
        'INVALID_STATE_TRANSITION',
        tErr('deliveryWindowNotOpen')
      );
    }
    if (errorMessage.includes('disputed escrow milestone')) {
      return actionError(
        'INVALID_STATE_TRANSITION',
        tErr('bookingHasDisputedMilestone')
      );
    }
    if (errorMessage.includes('Event date')) {
      return actionError('INVALID_STATE_TRANSITION', tErr('eventDateNotPassed'));
    }
    if (errorMessage.includes('All event bookings')) {
      return actionError(
        'INVALID_STATE_TRANSITION',
        tErr('openBookingsRemain')
      );
    }
    if (errorMessage.includes('mark the event ready')) {
      return actionError('INVALID_STATE_TRANSITION', tErr('eventNotMarkedReady'));
    }
    return actionError(
      'INVALID_STATE_TRANSITION',
      tErr('invalidStateTransition')
    );
  }
  if (errorMessage.includes('VALIDATION_ERROR')) {
    if (errorMessage.includes('100 non-cancelled')) {
      return actionError('VALIDATION_ERROR', tErr('taskLimitReached'));
    }
    return actionError('VALIDATION_ERROR', tErr('validationFailed'));
  }
  return actionError('INTERNAL_ERROR', tErr('unexpectedError'));
}

function revalidateBookingAndEventPaths(bookingId?: string, eventId?: string) {
  revalidatePath('/company/bookings');
  revalidatePath('/vendor/bookings');
  revalidatePath('/vendor/availability');
  revalidatePath('/vendor/dashboard');
  revalidatePath('/company/dashboard');
  revalidatePath('/company/events');
  revalidatePath('/host/dashboard');
  revalidatePath('/host/events');
  if (bookingId) {
    revalidatePath(`/company/bookings/${bookingId}`);
    revalidatePath(`/vendor/bookings/${bookingId}`);
  }
  if (eventId) {
    revalidatePath(`/company/events/${eventId}`);
    revalidatePath(`/host/events/${eventId}`);
  }
}

export async function startDelivery(
  rawInput: StartDeliveryInput
): Promise<ActionResult<{ bookingId: string; status: BookingStatus }>> {
  const [tErr, messages] = await Promise.all([
    getTranslations('bookings.errors'),
    loadBookingsValidationMessages(),
  ]);

  const parsed = createStartDeliverySchema(messages).safeParse(rawInput);
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationFailed'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const caller = await getAuthenticatedActiveRoleCaller(['vendor']);
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const allowed = await enforceUserRateLimit({
    scope: 'booking-action',
    userId: caller.userId,
    maxRequests: BOOKING_ACTION_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  const { data: status, error } = await caller.supabase.rpc('start_delivery', {
    p_booking_id: parsed.data.bookingId,
  });

  if (error || !status) {
    return mapBookingsRpcError(error?.message ?? '', tErr);
  }

  revalidateBookingAndEventPaths(parsed.data.bookingId);
  return actionSuccess({ bookingId: parsed.data.bookingId, status });
}

export async function markDelivered(
  rawInput: MarkDeliveredInput
): Promise<ActionResult<{ bookingId: string; status: BookingStatus }>> {
  const [tErr, messages] = await Promise.all([
    getTranslations('bookings.errors'),
    loadBookingsValidationMessages(),
  ]);

  const parsed = createMarkDeliveredSchema(messages).safeParse(rawInput);
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationFailed'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const caller = await getAuthenticatedActiveRoleCaller(['vendor']);
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const allowed = await enforceUserRateLimit({
    scope: 'booking-action',
    userId: caller.userId,
    maxRequests: BOOKING_ACTION_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  const { data: status, error } = await caller.supabase.rpc('mark_delivered', {
    p_booking_id: parsed.data.bookingId,
    p_note: parsed.data.note ?? null,
  });

  if (error || !status) {
    return mapBookingsRpcError(error?.message ?? '', tErr);
  }

  revalidateBookingAndEventPaths(parsed.data.bookingId);
  return actionSuccess({ bookingId: parsed.data.bookingId, status });
}

export async function confirmBookingCompleted(
  rawInput: ConfirmBookingCompletedInput
): Promise<ActionResult<{ bookingId: string; status: BookingStatus }>> {
  const [tErr, messages] = await Promise.all([
    getTranslations('bookings.errors'),
    loadBookingsValidationMessages(),
  ]);

  const parsed = createConfirmBookingCompletedSchema(messages).safeParse(rawInput);
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationFailed'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const caller = await getAuthenticatedActiveRoleCaller(['company']);
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const allowed = await enforceUserRateLimit({
    scope: 'booking-action',
    userId: caller.userId,
    maxRequests: BOOKING_ACTION_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  const { data: status, error } = await caller.supabase.rpc(
    'confirm_booking_completed',
    {
      p_booking_id: parsed.data.bookingId,
    }
  );

  if (error || !status) {
    return mapBookingsRpcError(error?.message ?? '', tErr);
  }

  revalidateBookingAndEventPaths(parsed.data.bookingId);
  return actionSuccess({ bookingId: parsed.data.bookingId, status });
}

export async function cancelBooking(
  rawInput: CancelBookingInput
): Promise<ActionResult<{ bookingId: string; status: BookingStatus }>> {
  const [tErr, messages] = await Promise.all([
    getTranslations('bookings.errors'),
    loadBookingsValidationMessages(),
  ]);

  const parsed = createCancelBookingSchema(messages).safeParse(rawInput);
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationFailed'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const caller = await getAuthenticatedActiveRoleCaller(['company', 'vendor']);
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const allowed = await enforceUserRateLimit({
    scope: 'booking-action',
    userId: caller.userId,
    maxRequests: BOOKING_ACTION_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  const { data: status, error } = await caller.supabase.rpc('cancel_booking', {
    p_booking_id: parsed.data.bookingId,
    p_reason: parsed.data.reason,
  });

  if (error || !status) {
    return mapBookingsRpcError(error?.message ?? '', tErr);
  }

  revalidateBookingAndEventPaths(parsed.data.bookingId);
  return actionSuccess({ bookingId: parsed.data.bookingId, status });
}

export async function upsertEventTask(
  rawInput: UpsertEventTaskInput
): Promise<ActionResult<{ taskId: string }>> {
  const [tErr, messages] = await Promise.all([
    getTranslations('bookings.errors'),
    loadBookingsValidationMessages(),
  ]);

  const parsed = createUpsertEventTaskSchema(messages).safeParse(rawInput);
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationFailed'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const caller = await getAuthenticatedActiveRoleCaller(['company']);
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const allowed = await enforceUserRateLimit({
    scope: 'task-write',
    userId: caller.userId,
    maxRequests: TASK_WRITE_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  const { data: taskId, error } = await caller.supabase.rpc(
    'upsert_event_task',
    {
      p_event_id: parsed.data.eventId,
      p_task_id: parsed.data.taskId ?? null,
      p_title: parsed.data.title,
      p_description: parsed.data.description ?? null,
      p_due_at: parsed.data.dueAt ?? null,
      p_booking_id: parsed.data.bookingId ?? null,
      p_assigned_to_profile_id: parsed.data.assignedToProfileId ?? null,
      p_is_visible_to_host: parsed.data.isVisibleToHost,
      p_status: parsed.data.status,
    }
  );

  if (error || !taskId) {
    return mapBookingsRpcError(error?.message ?? '', tErr);
  }

  revalidateBookingAndEventPaths(
    parsed.data.bookingId ?? undefined,
    parsed.data.eventId
  );
  return actionSuccess({ taskId });
}

export async function setTaskStatus(
  rawInput: SetTaskStatusInput
): Promise<ActionResult<{ taskId: string; status: TaskStatus }>> {
  const [tErr, messages] = await Promise.all([
    getTranslations('bookings.errors'),
    loadBookingsValidationMessages(),
  ]);

  const parsed = createSetTaskStatusSchema(messages).safeParse(rawInput);
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationFailed'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const caller = await getAuthenticatedActiveRoleCaller(['company', 'vendor']);
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const allowed = await enforceUserRateLimit({
    scope: 'task-write',
    userId: caller.userId,
    maxRequests: TASK_WRITE_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  const { data: status, error } = await caller.supabase.rpc('set_task_status', {
    p_task_id: parsed.data.taskId,
    p_status: parsed.data.status,
    p_note: parsed.data.note ?? null,
  });

  if (error || !status) {
    return mapBookingsRpcError(error?.message ?? '', tErr);
  }

  revalidateBookingAndEventPaths();
  return actionSuccess({ taskId: parsed.data.taskId, status });
}

export async function reorderEventTasks(
  rawInput: ReorderEventTasksInput
): Promise<ActionResult<{ updatedCount: number }>> {
  const [tErr, messages] = await Promise.all([
    getTranslations('bookings.errors'),
    loadBookingsValidationMessages(),
  ]);

  const parsed = createReorderEventTasksSchema(messages).safeParse(rawInput);
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationFailed'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const caller = await getAuthenticatedActiveRoleCaller(['company']);
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const allowed = await enforceUserRateLimit({
    scope: 'task-reorder',
    userId: caller.userId,
    maxRequests: TASK_REORDER_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  const { data: updatedCount, error } = await caller.supabase.rpc(
    'reorder_event_tasks',
    {
      p_event_id: parsed.data.eventId,
      p_task_ids: parsed.data.taskIds,
    }
  );

  if (error || updatedCount === null) {
    return mapBookingsRpcError(error?.message ?? '', tErr);
  }

  revalidateBookingAndEventPaths(undefined, parsed.data.eventId);
  return actionSuccess({ updatedCount });
}

export async function markEventReady(
  rawInput: EventSignOffInput
): Promise<ActionResult<{ eventId: string; readyForCompletionAt: string }>> {
  const [tErr, messages] = await Promise.all([
    getTranslations('bookings.errors'),
    loadBookingsValidationMessages(),
  ]);

  const parsed = createEventSignOffSchema(messages).safeParse(rawInput);
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationFailed'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const caller = await getAuthenticatedActiveRoleCaller(['company']);
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const allowed = await enforceUserRateLimit({
    scope: 'event-complete',
    userId: caller.userId,
    maxRequests: EVENT_COMPLETE_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  const { data: readyForCompletionAt, error } = await caller.supabase.rpc(
    'mark_event_ready',
    {
      p_event_id: parsed.data.eventId,
    }
  );

  if (error || !readyForCompletionAt) {
    return mapBookingsRpcError(error?.message ?? '', tErr);
  }

  revalidateBookingAndEventPaths(undefined, parsed.data.eventId);
  return actionSuccess({
    eventId: parsed.data.eventId,
    readyForCompletionAt,
  });
}

export async function confirmEventCompleted(
  rawInput: EventSignOffInput
): Promise<ActionResult<{ eventId: string; status: EventStatus }>> {
  const [tErr, messages] = await Promise.all([
    getTranslations('bookings.errors'),
    loadBookingsValidationMessages(),
  ]);

  const parsed = createEventSignOffSchema(messages).safeParse(rawInput);
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationFailed'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const caller = await getAuthenticatedActiveRoleCaller(['host']);
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const allowed = await enforceUserRateLimit({
    scope: 'event-complete',
    userId: caller.userId,
    maxRequests: EVENT_COMPLETE_RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SEC,
  });
  if (!allowed) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  const { data: status, error } = await caller.supabase.rpc(
    'confirm_event_completed',
    {
      p_event_id: parsed.data.eventId,
    }
  );

  if (error || !status) {
    return mapBookingsRpcError(error?.message ?? '', tErr);
  }

  revalidateBookingAndEventPaths(undefined, parsed.data.eventId);
  return actionSuccess({ eventId: parsed.data.eventId, status });
}
