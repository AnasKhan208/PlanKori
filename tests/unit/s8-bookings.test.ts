import { describe, expect, it } from 'vitest';
import redactionVectors from '../fixtures/contact-redaction-vectors.json';
import {
  createCancelBookingSchema,
  createEventSignOffSchema,
  createMarkDeliveredSchema,
  createReorderEventTasksSchema,
  createSetTaskStatusSchema,
  createUpsertEventTaskSchema,
  normalizeBookingFilterTab,
  parseCompanyBookingsSearchParams,
  parseVendorBookingsSearchParams,
} from '@/features/bookings/schemas';
import {
  BOOKING_STATE_TRANSITIONS,
  calculateTaskProgress,
  canActorTransitionBooking,
  canCancelBookingInS8,
  canRoleSetTaskStatus,
  canTransitionBookingStatus,
  evaluateEventCompletionReadiness,
} from '@/lib/constants/state-transitions';
import {
  canVendorStartDeliveryInDhaka,
  expandBookingServiceDates,
  hasEventDatePassedInDhaka,
} from '@/lib/utils/date';
import { redactContactInfo } from '@/lib/utils/sanitize';

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const UUID_3 = '33333333-3333-4333-8333-333333333333';

describe('S8 Booking Lifecycle, Availability Locking, Checklist & Sign-Off Rules', () => {
  describe('Booking State Transitions (D3, D4)', () => {
    it('defines expected allowed next states', () => {
      expect(BOOKING_STATE_TRANSITIONS.pending_advance).toEqual([
        'confirmed',
        'cancelled',
      ]);
      expect(BOOKING_STATE_TRANSITIONS.confirmed).toEqual([
        'in_delivery',
        'cancelled',
        'disputed',
      ]);
      expect(BOOKING_STATE_TRANSITIONS.in_delivery).toEqual([
        'delivered',
        'cancelled',
        'disputed',
      ]);
      expect(BOOKING_STATE_TRANSITIONS.delivered).toEqual([
        'completed',
        'disputed',
      ]);
      expect(BOOKING_STATE_TRANSITIONS.completed).toEqual([]);
      expect(BOOKING_STATE_TRANSITIONS.cancelled).toEqual([]);
    });

    it('rejects backward or terminal transitions', () => {
      expect(canTransitionBookingStatus('pending_advance', 'in_delivery')).toBe(
        false
      );
      expect(canTransitionBookingStatus('confirmed', 'delivered')).toBe(false);
      expect(canTransitionBookingStatus('completed', 'cancelled')).toBe(false);
      expect(canTransitionBookingStatus('cancelled', 'confirmed')).toBe(false);
    });

    it('enforces party ownership and S8 cancel restriction per transition', () => {
      expect(
        canActorTransitionBooking('pending_advance', 'confirmed', 'system')
      ).toBe(true);
      expect(
        canActorTransitionBooking('pending_advance', 'confirmed', 'company')
      ).toBe(false);
      expect(
        canActorTransitionBooking('pending_advance', 'confirmed', 'vendor')
      ).toBe(false);

      expect(
        canActorTransitionBooking('pending_advance', 'cancelled', 'company')
      ).toBe(true);
      expect(
        canActorTransitionBooking('pending_advance', 'cancelled', 'vendor')
      ).toBe(true);
      // S11c: company and vendor may cancel confirmed; vendor may cancel in_delivery
      expect(
        canActorTransitionBooking('confirmed', 'cancelled', 'company')
      ).toBe(true);
      expect(canActorTransitionBooking('confirmed', 'cancelled', 'vendor')).toBe(
        true
      );
      expect(
        canActorTransitionBooking('in_delivery', 'cancelled', 'vendor')
      ).toBe(true);
      expect(
        canActorTransitionBooking('in_delivery', 'cancelled', 'company')
      ).toBe(false);

      expect(
        canActorTransitionBooking('confirmed', 'in_delivery', 'vendor')
      ).toBe(true);
      expect(
        canActorTransitionBooking('confirmed', 'in_delivery', 'company')
      ).toBe(false);

      expect(
        canActorTransitionBooking('in_delivery', 'delivered', 'vendor')
      ).toBe(true);
      expect(
        canActorTransitionBooking('in_delivery', 'delivered', 'company')
      ).toBe(false);

      expect(
        canActorTransitionBooking('delivered', 'completed', 'company')
      ).toBe(true);
      expect(
        canActorTransitionBooking('delivered', 'completed', 'vendor')
      ).toBe(false);

      expect(canCancelBookingInS8('pending_advance')).toBe(true);
      expect(canCancelBookingInS8('confirmed')).toBe(false);
      expect(canCancelBookingInS8('in_delivery')).toBe(false);
      expect(canCancelBookingInS8('delivered')).toBe(false);
    });
  });

  describe('Asia/Dhaka Delivery Window (canVendorStartDeliveryInDhaka)', () => {
    it('returns false 2 days before service_date and true from service_date - 1 in Asia/Dhaka', () => {
      const serviceDate = '2026-06-15';
      // 2026-06-13 23:59:59+06:00 -> still 2 days before
      const twoDaysBeforeLate = new Date('2026-06-13T17:59:59Z');
      // 2026-06-14 00:00:00+06:00 -> 18:00Z on June 13 -> service_date - 1 opens!
      const oneDayBeforeMidnightDhaka = new Date('2026-06-13T18:00:00Z');
      const onServiceDay = new Date('2026-06-15T06:00:00Z');
      const afterServiceDay = new Date('2026-06-17T06:00:00Z');

      expect(canVendorStartDeliveryInDhaka(serviceDate, twoDaysBeforeLate)).toBe(
        false
      );
      expect(
        canVendorStartDeliveryInDhaka(serviceDate, oneDayBeforeMidnightDhaka)
      ).toBe(true);
      expect(canVendorStartDeliveryInDhaka(serviceDate, onServiceDay)).toBe(
        true
      );
      expect(canVendorStartDeliveryInDhaka(serviceDate, afterServiceDay)).toBe(
        true
      );
      expect(canVendorStartDeliveryInDhaka('invalid-date')).toBe(false);
    });
  });

  describe('Multi-day Booking Date Expansion (D4)', () => {
    it('expands single-day and multi-day ranges inclusively', () => {
      expect(expandBookingServiceDates('2026-07-10', null)).toEqual([
        '2026-07-10',
      ]);
      expect(expandBookingServiceDates('2026-07-10', '2026-07-12')).toEqual([
        '2026-07-10',
        '2026-07-11',
        '2026-07-12',
      ]);
    });

    it('rejects end dates earlier than start date or malformed start dates', () => {
      expect(() =>
        expandBookingServiceDates('2026-07-10', '2026-07-08')
      ).toThrow();
      expect(() => expandBookingServiceDates('not-a-date')).toThrow();
    });
  });

  describe('Event Completion Readiness (D6)', () => {
    it('evaluates Asia/Dhaka date passing using COALESCE(event_end_date, event_date)', () => {
      // 2026-06-15 10:00:00+06:00
      const dhakaJune15 = new Date('2026-06-15T04:00:00Z');
      expect(hasEventDatePassedInDhaka('2026-06-16', null, dhakaJune15)).toBe(
        false
      );
      expect(hasEventDatePassedInDhaka('2026-06-15', null, dhakaJune15)).toBe(
        true
      );
      expect(
        hasEventDatePassedInDhaka('2026-06-14', '2026-06-16', dhakaJune15)
      ).toBe(false);
      expect(
        hasEventDatePassedInDhaka('2026-06-14', '2026-06-15', dhakaJune15)
      ).toBe(true);
    });

    it('requires in_progress + date passed + zero open bookings + ready_for_completion_at sequence', () => {
      expect(
        evaluateEventCompletionReadiness({
          eventStatus: 'awarded',
          hasEventDatePassed: true,
          bookingStatuses: ['completed'],
          readyForCompletionAt: null,
        })
      ).toMatchObject({
        isEventInProgress: false,
        canCompanyMarkReady: false,
        canHostApproveFinalAndComplete: false,
      });

      expect(
        evaluateEventCompletionReadiness({
          eventStatus: 'in_progress',
          hasEventDatePassed: true,
          bookingStatuses: ['completed', 'delivered', 'disputed'],
          readyForCompletionAt: null,
        })
      ).toMatchObject({
        allBookingsClosed: false,
        openBookingsCount: 2,
        canCompanyMarkReady: false,
        canHostApproveFinalAndComplete: false,
      });

      expect(
        evaluateEventCompletionReadiness({
          eventStatus: 'in_progress',
          hasEventDatePassed: true,
          bookingStatuses: ['completed', 'cancelled'],
          readyForCompletionAt: null,
        })
      ).toMatchObject({
        allBookingsClosed: true,
        openBookingsCount: 0,
        canCompanyMarkReady: true,
        canHostApproveFinalAndComplete: false,
      });

      expect(
        evaluateEventCompletionReadiness({
          eventStatus: 'in_progress',
          hasEventDatePassed: true,
          bookingStatuses: ['completed', 'cancelled'],
          readyForCompletionAt: '2026-06-15T12:00:00Z',
          finalMilestoneStatus: 'funded',
        })
      ).toMatchObject({
        isReadyMarked: true,
        isFinalFunded: true,
        isFinalRequested: false,
        canCompanyMarkReady: false,
        canHostApproveFinalAndComplete: false,
      });

      expect(
        evaluateEventCompletionReadiness({
          eventStatus: 'in_progress',
          hasEventDatePassed: true,
          bookingStatuses: ['completed', 'cancelled'],
          readyForCompletionAt: '2026-06-15T12:00:00Z',
          finalMilestoneStatus: 'release_requested',
        })
      ).toMatchObject({
        isReadyMarked: true,
        isFinalFunded: true,
        isFinalRequested: true,
        canCompanyMarkReady: false,
        canHostApproveFinalAndComplete: true,
      });
    });
  });

  describe('Checklist Task Permissions & Progress Math (D2, D7)', () => {
    it('restricts vendor status transitions and host read-only access', () => {
      expect(canRoleSetTaskStatus('company', 'todo', 'done', false)).toBe(true);
      expect(canRoleSetTaskStatus('company', 'todo', 'cancelled', false)).toBe(
        true
      );
      expect(
        canRoleSetTaskStatus('company', 'cancelled', 'todo', false)
      ).toBe(true);

      expect(canRoleSetTaskStatus('vendor', 'todo', 'in_progress', true)).toBe(
        true
      );
      expect(canRoleSetTaskStatus('vendor', 'in_progress', 'done', true)).toBe(
        true
      );
      expect(canRoleSetTaskStatus('vendor', 'todo', 'cancelled', true)).toBe(
        false
      );
      expect(canRoleSetTaskStatus('vendor', 'cancelled', 'done', true)).toBe(
        false
      );
      expect(canRoleSetTaskStatus('vendor', 'todo', 'done', false)).toBe(false);

      expect(canRoleSetTaskStatus('host', 'todo', 'done', false)).toBe(false);
    });

    it('calculates task progress excluding cancelled tasks and optionally internal tasks', () => {
      expect(calculateTaskProgress([])).toEqual({
        totalCount: 0,
        doneCount: 0,
        percentage: 0,
      });

      const sample = [
        { status: 'done' as const, isVisibleToHost: true },
        { status: 'done' as const, isVisibleToHost: true },
        { status: 'in_progress' as const, isVisibleToHost: true },
        { status: 'cancelled' as const, isVisibleToHost: true },
        { status: 'done' as const, isVisibleToHost: false },
        { status: 'todo' as const, isVisibleToHost: false },
      ];

      // All non-cancelled: 3 done / 5 total = 60%
      expect(calculateTaskProgress(sample)).toEqual({
        totalCount: 5,
        doneCount: 3,
        percentage: 60,
      });

      // Host-visible non-cancelled: 2 done / 3 total = 67%
      expect(calculateTaskProgress(sample, { hostVisibleOnly: true })).toEqual({
        totalCount: 3,
        doneCount: 2,
        percentage: 67,
      });
    });
  });

  describe('Zod Schemas & Search Param Parsers', () => {
    it('validates upsertEventTask bounds and empty string transforms', () => {
      const schema = createUpsertEventTaskSchema();
      expect(
        schema.safeParse({
          eventId: UUID_1,
          title: 'Ab',
          status: 'todo',
        }).success
      ).toBe(false);

      expect(
        schema.safeParse({
          eventId: UUID_1,
          title: 'A'.repeat(151),
          status: 'todo',
        }).success
      ).toBe(false);

      const ok = schema.safeParse({
        eventId: UUID_1,
        taskId: '',
        title: '  Confirm main generator fuel  ',
        description: '  ',
        dueAt: '',
        bookingId: '',
        assignedToProfileId: '',
        isVisibleToHost: false,
        status: 'in_progress',
      });
      expect(ok.success).toBe(true);
      if (ok.success) {
        expect(ok.data.taskId).toBeNull();
        expect(ok.data.title).toBe('Confirm main generator fuel');
        expect(ok.data.description).toBeNull();
        expect(ok.data.dueAt).toBeNull();
        expect(ok.data.bookingId).toBeNull();
        expect(ok.data.assignedToProfileId).toBeNull();
        expect(ok.data.isVisibleToHost).toBe(false);
      }
    });

    it('validates setTaskStatus, reorderEventTasks, markDelivered, cancelBooking & signOff', () => {
      const statusSchema = createSetTaskStatusSchema();
      expect(
        statusSchema.safeParse({ taskId: UUID_1, status: 'blocked', note: '   ' })
          .success
      ).toBe(true);
      expect(
        statusSchema.safeParse({
          taskId: UUID_1,
          status: 'todo',
          note: 'x'.repeat(501),
        }).success
      ).toBe(false);

      const reorderSchema = createReorderEventTasksSchema();
      expect(
        reorderSchema.safeParse({
          eventId: UUID_1,
          taskIds: [UUID_2, UUID_2],
        }).success
      ).toBe(false);
      expect(
        reorderSchema.safeParse({
          eventId: UUID_1,
          taskIds: [UUID_2, UUID_3],
        }).success
      ).toBe(true);

      const deliverSchema = createMarkDeliveredSchema();
      expect(
        deliverSchema.safeParse({ bookingId: UUID_1, note: 'x'.repeat(1001) })
          .success
      ).toBe(false);
      const deliverOk = deliverSchema.safeParse({
        bookingId: UUID_1,
        note: '  Handover completed cleanly. ',
      });
      expect(deliverOk.success).toBe(true);

      const cancelSchema = createCancelBookingSchema();
      expect(
        cancelSchema.safeParse({ bookingId: UUID_1, reason: 'too short' }).success
      ).toBe(false);
      expect(
        cancelSchema.safeParse({
          bookingId: UUID_1,
          reason: 'Schedule shifted to next month by mutual agreement.',
        }).success
      ).toBe(true);

      expect(
        createEventSignOffSchema().safeParse({ eventId: 'not-uuid' }).success
      ).toBe(false);
    });

    it('normalizes booking URL filter parameters safely', () => {
      expect(normalizeBookingFilterTab('bogus')).toBe('all');
      expect(normalizeBookingFilterTab('disputed')).toBe('all');
      expect(normalizeBookingFilterTab('in_delivery')).toBe('in_delivery');

      expect(
        parseCompanyBookingsSearchParams({
          status: 'confirmed',
          eventId: 'bad-id',
          vendorId: UUID_2,
          date: '2026-99-99',
          q: '  BK-2026  ',
          page: '-5',
        })
      ).toEqual({
        status: 'confirmed',
        eventId: '',
        vendorId: UUID_2,
        date: '',
        q: 'BK-2026',
        page: 1,
      });

      expect(
        parseVendorBookingsSearchParams({ status: 'delivered', page: '3' })
      ).toEqual({
        status: 'delivered',
        page: 3,
      });
    });
  });

  describe('Contact Redaction Vectors for Tasks, Delivery Notes & Cancellation Reasons', () => {
    it.each(redactionVectors)(
      '$name matches shared redaction output in task/delivery text',
      (vec) => {
        const result = redactContactInfo(vec.input);
        expect(result.sanitized).toBe(vec.expected);
        expect(result.wasRedacted).toBe(vec.expectRedacted);
      }
    );
  });
});
