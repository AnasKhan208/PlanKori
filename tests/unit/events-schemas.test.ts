import { describe, expect, it } from 'vitest';
import {
  createCancelEventSchema,
  createEventDraftSchema,
  createPublishedEventEditSchema,
} from '@/features/events/schemas';
import { dhakaLocalDateTimeToIso } from '@/lib/utils/date';

const FIXED_NOW = new Date('2027-01-10T06:00:00.000Z'); // 2027-01-10 12:00 Asia/Dhaka
const VALID_CATEGORY_ID = '00000000-0000-4000-8000-000000000001';

function makeValidDraft(overrides: Record<string, unknown> = {}) {
  return {
    categoryId: VALID_CATEGORY_ID,
    title: 'Dhanmondi Biye & Reception 2027',
    description:
      'Full wedding reception planning with stage floral design, lighting, and banquet hospitality.',
    eventDate: '2027-03-10',
    eventEndDate: '2027-03-11',
    startTime: '18:30',
    division: 'Dhaka',
    district: 'Dhaka',
    venueName: 'Sena Malancha',
    addressLine: 'House 28, Road 9/A, Dhanmondi',
    guestCount: 400,
    budgetMin: 600000,
    budgetMax: 900000,
    biddingDeadline: dhakaLocalDateTimeToIso('2027-03-09', '23:59')!,
    isInviteOnly: false,
    ...overrides,
  };
}

describe('Event draft & cancel Zod schemas', () => {
  const schema = createEventDraftSchema(undefined, { now: FIXED_NOW });

  it('accepts a valid event draft including 23:59 Dhaka the day before eventDate', () => {
    const parsed = schema.safeParse(makeValidDraft());
    expect(parsed.success).toBe(true);
  });

  it('enforces title length (5..120) and description length (20..5000)', () => {
    expect(schema.safeParse(makeValidDraft({ title: 'Biye' })).success).toBe(false);
    expect(
      schema.safeParse(makeValidDraft({ title: 'x'.repeat(121) })).success
    ).toBe(false);
    expect(
      schema.safeParse(makeValidDraft({ description: 'Too short brief' })).success
    ).toBe(false);
  });

  it('rejects budgetMax < budgetMin, negative amounts, and >2 decimals', () => {
    expect(
      schema.safeParse(makeValidDraft({ budgetMin: 500000, budgetMax: 400000 }))
        .success
    ).toBe(false);
    expect(
      schema.safeParse(makeValidDraft({ budgetMin: -1 })).success
    ).toBe(false);
    expect(
      schema.safeParse(makeValidDraft({ budgetMax: 1000.123 })).success
    ).toBe(false);
    expect(
      schema.safeParse(makeValidDraft({ budgetMin: 1000.5, budgetMax: 1000.5 }))
        .success
    ).toBe(true);
  });

  it('rejects guestCount < 1 and non-integer guestCount', () => {
    expect(schema.safeParse(makeValidDraft({ guestCount: 0 })).success).toBe(
      false
    );
    expect(schema.safeParse(makeValidDraft({ guestCount: 10.5 })).success).toBe(
      false
    );
  });

  it('rejects eventDate <= today in Asia/Dhaka and eventEndDate < eventDate', () => {
    expect(
      schema.safeParse(makeValidDraft({ eventDate: '2027-01-10' })).success
    ).toBe(false);
    expect(
      schema.safeParse(
        makeValidDraft({ eventDate: '2027-03-10', eventEndDate: '2027-03-09' })
      ).success
    ).toBe(false);
  });

  it('rejects biddingDeadline in the past or >= 00:00 Asia/Dhaka on eventDate', () => {
    // At 00:00 Asia/Dhaka of eventDate -> rejected
    expect(
      schema.safeParse(
        makeValidDraft({
          biddingDeadline: dhakaLocalDateTimeToIso('2027-03-10', '00:00')!,
        })
      ).success
    ).toBe(false);

    // Past deadline -> rejected
    expect(
      schema.safeParse(
        makeValidDraft({
          biddingDeadline: dhakaLocalDateTimeToIso('2027-01-10', '11:59')!,
        })
      ).success
    ).toBe(false);
  });

  it('rejects mismatched division and district', () => {
    expect(
      schema.safeParse(
        makeValidDraft({ division: 'Dhaka', district: 'Sylhet' })
      ).success
    ).toBe(false);
  });

  it('validates published limited-edit schema and cancel reason >= 10 chars', () => {
    const pubSchema = createPublishedEventEditSchema();
    expect(
      pubSchema.safeParse({
        eventId: VALID_CATEGORY_ID,
        title: 'Updated Wedding Reception',
        description:
          'Updated description with full event details exceeding twenty characters.',
        venueName: 'Radisson Blu',
        addressLine: null,
        startTime: '19:30',
      }).success
    ).toBe(true);

    const cancelSchema = createCancelEventSchema();
    expect(
      cancelSchema.safeParse({ eventId: VALID_CATEGORY_ID, reason: 'too short' })
        .success
    ).toBe(false);
    expect(
      cancelSchema.safeParse({
        eventId: VALID_CATEGORY_ID,
        reason: 'Venue unavailable on this date',
      }).success
    ).toBe(true);
  });
});
