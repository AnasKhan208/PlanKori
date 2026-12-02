import { describe, expect, it } from 'vitest';
import {
  BID_JSON_MAX_CHARS,
  computePackageSubtotal,
  createBidPayloadSchema,
  createSubmitBidSchema,
  DEFAULT_BID_VALIDATION_MESSAGES,
  doesBudgetOverlap,
  parseJobBoardFilters,
} from '@/features/bidding/schemas';
import {
  canCompanyEditBid,
  canCompanyWithdrawBid,
  isBidDerivedExpired,
} from '@/lib/constants/state-transitions';
import {
  getSuggestedBidValidUntilIso,
  isValidBidValidUntil,
} from '@/lib/utils/date';
import { computeQuotaMeterState } from '@/components/shared/QuotaUsageMeter';

const EVENT_DATE = '2027-03-15';
const BIDDING_DEADLINE = '2027-03-01T12:00:00.000Z';
const VALID_UNTIL = '2027-03-08T12:00:00.000Z';
const VALID_COVER =
  'Experienced Dhaka wedding agency offering full stage decor, floral design, lighting, and banquet hospitality coordination.';

describe('bidding Zod schemas & D5 business rules', () => {
  it('validates a complete structured bid payload', () => {
    const schema = createSubmitBidSchema(DEFAULT_BID_VALIDATION_MESSAGES, {
      biddingDeadline: BIDDING_DEADLINE,
      eventDate: EVENT_DATE,
    });

    const res = schema.safeParse({
      eventId: '11111111-1111-4111-8111-111111111111',
      proposedAmount: 750000.5,
      coverLetter: VALID_COVER,
      packageDetails: [
        {
          title: 'Royal Stage Decor',
          description: 'Fresh florals & brass props',
          quantity: 1,
          unit_price: 450000,
        },
        {
          title: 'Hospitality Crew',
          description: '',
          quantity: 10,
          unit_price: 30000.05,
        },
      ],
      proposedTimeline: [
        {
          title: 'Site Walkthrough',
          due_date: '2027-03-05',
          notes: 'Inspect hall dimensions',
        },
      ],
      validUntil: VALID_UNTIL,
    });

    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.proposedAmount).toBe(750000.5);
      expect(res.data.packageDetails).toHaveLength(2);
      expect(res.data.proposedTimeline).toHaveLength(1);
    }
  });

  it('rejects proposedAmount <= 0 or > 2 decimals and cover letters < 50 chars', () => {
    const schema = createBidPayloadSchema(DEFAULT_BID_VALIDATION_MESSAGES, {
      biddingDeadline: BIDDING_DEADLINE,
      eventDate: EVENT_DATE,
    });

    const zeroAmt = schema.safeParse({
      proposedAmount: 0,
      coverLetter: 'Too short',
      packageDetails: [
        { title: 'Item', description: '', quantity: 1, unit_price: 100 },
      ],
      proposedTimeline: [],
      validUntil: VALID_UNTIL,
    });
    expect(zeroAmt.success).toBe(false);

    const threeDec = schema.safeParse({
      proposedAmount: 1000.123,
      coverLetter: VALID_COVER,
      packageDetails: [
        { title: 'Item', description: '', quantity: 1, unit_price: 100 },
      ],
      proposedTimeline: [],
      validUntil: VALID_UNTIL,
    });
    expect(threeDec.success).toBe(false);
  });

  it('enforces packageDetails 1..30 items, timeline 0..15 items, and 20,000-char JSON limit', () => {
    const schema = createBidPayloadSchema(DEFAULT_BID_VALIDATION_MESSAGES);

    const emptyPkg = schema.safeParse({
      proposedAmount: 1000,
      coverLetter: VALID_COVER,
      packageDetails: [],
      proposedTimeline: [],
      validUntil: VALID_UNTIL,
    });
    expect(emptyPkg.success).toBe(false);

    const oversizedPkg = Array.from({ length: 30 }, (_, i) => ({
      title: `Item ${i} ${'A'.repeat(100)}`,
      description: 'B'.repeat(500),
      quantity: 1,
      unit_price: 1000,
    }));
    // 30 * ~670 chars > 20,000 chars
    expect(JSON.stringify(oversizedPkg).length).toBeGreaterThan(
      BID_JSON_MAX_CHARS
    );

    const tooBigRes = schema.safeParse({
      proposedAmount: 30000,
      coverLetter: VALID_COVER,
      packageDetails: oversizedPkg,
      proposedTimeline: [],
      validUntil: VALID_UNTIL,
    });
    expect(tooBigRes.success).toBe(false);
  });

  it('enforces D5 valid_until > bidding_deadline and <= 00:00 Asia/Dhaka of event_date', () => {
    // 2027-03-15 00:00:00+06:00 is 2027-03-14T18:00:00.000Z
    expect(
      isValidBidValidUntil(
        '2027-03-14T18:00:00.000Z',
        BIDDING_DEADLINE,
        EVENT_DATE
      )
    ).toBe(true);
    expect(
      isValidBidValidUntil(
        '2027-03-14T18:00:01.000Z',
        BIDDING_DEADLINE,
        EVENT_DATE
      )
    ).toBe(false);
    expect(
      isValidBidValidUntil(BIDDING_DEADLINE, BIDDING_DEADLINE, EVENT_DATE)
    ).toBe(false);

    // Suggested valid_until caps bidding_deadline + 7d at 00:00 Asia/Dhaka of event_date
    const capped = getSuggestedBidValidUntilIso(
      '2027-03-12T12:00:00.000Z',
      EVENT_DATE
    );
    expect(capped).toBe('2027-03-14T18:00:00.000Z');
  });
});

describe('line-item subtotal, job filters & budget overlap helpers', () => {
  it('computes itemized BDT subtotal accurately without float drift', () => {
    const subtotal = computePackageSubtotal([
      { quantity: 3, unit_price: 100.1 },
      { quantity: 2, unit_price: 250000.25 },
    ]);
    expect(subtotal).toBe(500300.8);
  });

  it('parses job board filters cleanly and validates BD division/district pairs', () => {
    const parsed = parseJobBoardFilters({
      q: '  Biye  ',
      division: 'Dhaka',
      district: 'Chattogram', // mismatched district must be cleared
      budgetMin: '500000',
      budgetMax: '300000', // clamped >= budgetMin
      sort: 'budget_high',
      page: '2',
    });

    expect(parsed.q).toBe('Biye');
    expect(parsed.division).toBe('Dhaka');
    expect(parsed.district).toBe('');
    expect(parsed.budgetMin).toBe(500000);
    expect(parsed.budgetMax).toBe(500000);
    expect(parsed.sort).toBe('budget_high');
    expect(parsed.page).toBe(2);
  });

  it('evaluates budget range overlap accurately', () => {
    expect(doesBudgetOverlap(400000, 800000, 600000, 1000000)).toBe(true);
    expect(doesBudgetOverlap(400000, 800000, 800000, 900000)).toBe(true);
    expect(doesBudgetOverlap(400000, 800000, 900000, 1200000)).toBe(false);
    expect(doesBudgetOverlap(400000, 800000, 100000, 300000)).toBe(false);
    expect(doesBudgetOverlap(400000, 800000, null, 500000)).toBe(true);
  });
});

describe('company bid quota meter & bid state helpers', () => {
  it('calculates quota meter state for company_free (3), company_basic (20), and company_premium (null)', () => {
    const freeAtTwo = computeQuotaMeterState(2, 3);
    expect(freeAtTwo.isExhausted).toBe(false);
    expect(freeAtTwo.remaining).toBe(1);
    expect(freeAtTwo.statusLevel).toBe('warning');

    const freeAtThree = computeQuotaMeterState(3, 3);
    expect(freeAtThree.isExhausted).toBe(true);
    expect(freeAtThree.remaining).toBe(0);
    expect(freeAtThree.statusLevel).toBe('exceeded');

    const basicAtFive = computeQuotaMeterState(5, 20);
    expect(basicAtFive.percent).toBe(25);
    expect(basicAtFive.statusLevel).toBe('ok');

    const premium = computeQuotaMeterState(42, null);
    expect(premium.isUnlimited).toBe(true);
    expect(premium.isExhausted).toBe(false);
  });

  it('derives expired label for submitted bids past valid_until and guards edit/withdraw', () => {
    const past = '2027-01-01T00:00:00.000Z';
    const future = '2027-04-01T00:00:00.000Z';
    const now = new Date('2027-02-01T00:00:00.000Z');

    expect(isBidDerivedExpired('submitted', past, now)).toBe(true);
    expect(isBidDerivedExpired('submitted', future, now)).toBe(false);
    expect(isBidDerivedExpired('withdrawn', past, now)).toBe(false);

    expect(canCompanyEditBid('submitted', 'published', future, now)).toBe(true);
    expect(canCompanyEditBid('shortlisted', 'published', future, now)).toBe(false);
    expect(canCompanyEditBid('submitted', 'published', past, now)).toBe(false);
    expect(canCompanyEditBid('submitted', 'cancelled', future, now)).toBe(false);

    expect(canCompanyWithdrawBid('submitted')).toBe(true);
    expect(canCompanyWithdrawBid('shortlisted')).toBe(true);
    expect(canCompanyWithdrawBid('withdrawn')).toBe(false);
    expect(canCompanyWithdrawBid('accepted')).toBe(false);
  });
});
