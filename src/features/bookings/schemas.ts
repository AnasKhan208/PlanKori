import { z } from 'zod';
import type { BookingStatus, TaskStatus } from '@/lib/supabase/database.types';
import { isValidIsoDateString } from '@/lib/utils/date';

export const TASK_TITLE_MIN = 3;
export const TASK_TITLE_MAX = 150;
export const TASK_DESCRIPTION_MAX = 1000;
export const MAX_EVENT_TASKS = 100;
export const DELIVERY_NOTE_MAX = 1000;
export const CANCELLATION_REASON_MIN = 10;
export const CANCELLATION_REASON_MAX = 500;
export const TASK_STATUS_NOTE_MAX = 500;
export const BOOKINGS_PAGE_SIZE = 20;

export const TASK_STATUS_VALUES = [
  'todo',
  'in_progress',
  'blocked',
  'done',
  'cancelled',
] as const satisfies readonly TaskStatus[];

export const BOOKING_FILTER_TABS = [
  'all',
  'pending_advance',
  'confirmed',
  'in_delivery',
  'delivered',
  'completed',
  'cancelled',
] as const;
export type BookingFilterTab = (typeof BOOKING_FILTER_TABS)[number];

export interface BookingsValidationMessages {
  bookingRequired: string;
  eventRequired: string;
  taskRequired: string;
  titleMin: string;
  titleMax: string;
  descriptionMax: string;
  dueAtInvalid: string;
  taskStatusInvalid: string;
  taskNoteMax: string;
  taskIdsRequired: string;
  deliveryNoteMax: string;
  cancellationReasonMin: string;
  cancellationReasonMax: string;
}

export const DEFAULT_BOOKINGS_VALIDATION_MESSAGES: BookingsValidationMessages = {
  bookingRequired: 'Invalid booking reference',
  eventRequired: 'Invalid event reference',
  taskRequired: 'Invalid task reference',
  titleMin: 'Task title must be at least 3 characters',
  titleMax: 'Task title must be at most 150 characters',
  descriptionMax: 'Task description must be at most 1,000 characters',
  dueAtInvalid: 'Enter a valid due date and time',
  taskStatusInvalid: 'Select a valid task status',
  taskNoteMax: 'Status note must be at most 500 characters',
  taskIdsRequired: 'Provide at least one task to reorder',
  deliveryNoteMax: 'Delivery note must be at most 1,000 characters',
  cancellationReasonMin: 'Cancellation reason must be at least 10 characters',
  cancellationReasonMax: 'Cancellation reason must be at most 500 characters',
};

const optionalUuidSchema = z
  .string()
  .uuid()
  .nullable()
  .optional()
  .or(z.literal('').transform(() => null));

export function createStartDeliverySchema(
  messages: BookingsValidationMessages = DEFAULT_BOOKINGS_VALIDATION_MESSAGES
) {
  return z.object({
    bookingId: z.string().uuid(messages.bookingRequired),
  });
}

export function createMarkDeliveredSchema(
  messages: BookingsValidationMessages = DEFAULT_BOOKINGS_VALIDATION_MESSAGES
) {
  return z.object({
    bookingId: z.string().uuid(messages.bookingRequired),
    note: z
      .string()
      .trim()
      .max(DELIVERY_NOTE_MAX, messages.deliveryNoteMax)
      .nullable()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : null)),
  });
}

export function createConfirmBookingCompletedSchema(
  messages: BookingsValidationMessages = DEFAULT_BOOKINGS_VALIDATION_MESSAGES
) {
  return z.object({
    bookingId: z.string().uuid(messages.bookingRequired),
  });
}

export function createCancelBookingSchema(
  messages: BookingsValidationMessages = DEFAULT_BOOKINGS_VALIDATION_MESSAGES
) {
  return z.object({
    bookingId: z.string().uuid(messages.bookingRequired),
    reason: z
      .string()
      .trim()
      .min(CANCELLATION_REASON_MIN, messages.cancellationReasonMin)
      .max(CANCELLATION_REASON_MAX, messages.cancellationReasonMax),
  });
}

export function createUpsertEventTaskSchema(
  messages: BookingsValidationMessages = DEFAULT_BOOKINGS_VALIDATION_MESSAGES
) {
  return z.object({
    eventId: z.string().uuid(messages.eventRequired),
    taskId: optionalUuidSchema,
    title: z
      .string()
      .trim()
      .min(TASK_TITLE_MIN, messages.titleMin)
      .max(TASK_TITLE_MAX, messages.titleMax),
    description: z
      .string()
      .trim()
      .max(TASK_DESCRIPTION_MAX, messages.descriptionMax)
      .nullable()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : null)),
    dueAt: z
      .string()
      .nullable()
      .optional()
      .transform((val) => (val && val.trim().length > 0 ? val.trim() : null))
      .refine(
        (val) => val === null || !Number.isNaN(Date.parse(val)),
        messages.dueAtInvalid
      ),
    bookingId: optionalUuidSchema,
    assignedToProfileId: optionalUuidSchema,
    isVisibleToHost: z.boolean().default(true),
    status: z.enum(TASK_STATUS_VALUES, {
      message: messages.taskStatusInvalid,
    }),
  });
}

export function createSetTaskStatusSchema(
  messages: BookingsValidationMessages = DEFAULT_BOOKINGS_VALIDATION_MESSAGES
) {
  return z.object({
    taskId: z.string().uuid(messages.taskRequired),
    status: z.enum(TASK_STATUS_VALUES, {
      message: messages.taskStatusInvalid,
    }),
    note: z
      .string()
      .trim()
      .max(TASK_STATUS_NOTE_MAX, messages.taskNoteMax)
      .nullable()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : null)),
  });
}

export function createReorderEventTasksSchema(
  messages: BookingsValidationMessages = DEFAULT_BOOKINGS_VALIDATION_MESSAGES
) {
  return z.object({
    eventId: z.string().uuid(messages.eventRequired),
    taskIds: z
      .array(z.string().uuid(messages.taskRequired))
      .min(1, messages.taskIdsRequired)
      .max(200)
      .refine((ids) => new Set(ids).size === ids.length, {
        message: messages.taskIdsRequired,
      }),
  });
}

export function createEventSignOffSchema(
  messages: BookingsValidationMessages = DEFAULT_BOOKINGS_VALIDATION_MESSAGES
) {
  return z.object({
    eventId: z.string().uuid(messages.eventRequired),
  });
}

export type StartDeliveryInput = z.infer<
  ReturnType<typeof createStartDeliverySchema>
>;
export type MarkDeliveredInput = z.infer<
  ReturnType<typeof createMarkDeliveredSchema>
>;
export type ConfirmBookingCompletedInput = z.infer<
  ReturnType<typeof createConfirmBookingCompletedSchema>
>;
export type CancelBookingInput = z.infer<
  ReturnType<typeof createCancelBookingSchema>
>;
export type UpsertEventTaskInput = z.input<
  ReturnType<typeof createUpsertEventTaskSchema>
>;
export type SetTaskStatusInput = z.infer<
  ReturnType<typeof createSetTaskStatusSchema>
>;
export type ReorderEventTasksInput = z.infer<
  ReturnType<typeof createReorderEventTasksSchema>
>;
export type EventSignOffInput = z.infer<
  ReturnType<typeof createEventSignOffSchema>
>;

export interface ParsedCompanyBookingsSearchParams {
  status: BookingFilterTab;
  eventId: string;
  vendorId: string;
  date: string;
  q: string;
  page: number;
}

export interface ParsedVendorBookingsSearchParams {
  status: BookingFilterTab;
  page: number;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeBookingFilterTab(
  raw: string | undefined
): BookingFilterTab {
  if (!raw) return 'all';
  if ((BOOKING_FILTER_TABS as readonly string[]).includes(raw)) {
    return raw as BookingFilterTab;
  }
  return 'all';
}

export function isBookingStatusTab(
  tab: BookingFilterTab
): tab is Exclude<BookingStatus, 'disputed'> {
  return tab !== 'all';
}

export function parseCompanyBookingsSearchParams(raw: {
  status?: string;
  eventId?: string;
  vendorId?: string;
  date?: string;
  q?: string;
  page?: string;
}): ParsedCompanyBookingsSearchParams {
  const status = normalizeBookingFilterTab(raw.status);
  const eventId =
    raw.eventId && UUID_REGEX.test(raw.eventId) ? raw.eventId : '';
  const vendorId =
    raw.vendorId && UUID_REGEX.test(raw.vendorId) ? raw.vendorId : '';
  const date = raw.date && isValidIsoDateString(raw.date) ? raw.date : '';
  const q = raw.q ? raw.q.trim().slice(0, 80) : '';
  const parsedPage = Number.parseInt(raw.page ?? '1', 10);
  const page =
    Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

  return { status, eventId, vendorId, date, q, page };
}

export function parseVendorBookingsSearchParams(raw: {
  status?: string;
  page?: string;
}): ParsedVendorBookingsSearchParams {
  const status = normalizeBookingFilterTab(raw.status);
  const parsedPage = Number.parseInt(raw.page ?? '1', 10);
  const page =
    Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
  return { status, page };
}
