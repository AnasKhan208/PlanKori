import { describe, expect, it } from 'vitest';
import {
  awardEventToBidSchema,
  computeBudgetDelta,
  declineInvitationSchema,
  saveBidHostNotesSchema,
  shortlistOrRejectBidSchema,
  sortHostBids,
} from '@/features/bidding/schemas';
import {
  getInviteQuotaState,
  inviteCompanySchema,
  searchInvitableCompaniesSchema,
} from '@/features/events/schemas';
import {
  getAwardWindowDeadlineIso,
  isWithinAwardWindow,
} from '@/lib/utils/date';

const UUID_A = '11111111-1111-4111-8111-111111111111';
const UUID_B = '22222222-2222-4222-8222-222222222222';

describe('S5 award window helpers', () => {
  it('computes deadline + 7 days and enforces inclusive boundary', () => {
    const biddingDeadline = '2027-03-01T12:00:00.000Z';
    const awardEnd = getAwardWindowDeadlineIso(biddingDeadline);
    expect(awardEnd).toBe('2027-03-08T12:00:00.000Z');

    expect(
      isWithinAwardWindow(biddingDeadline, new Date('2027-03-08T12:00:00.000Z'))
    ).toBe(true);
    expect(
      isWithinAwardWindow(biddingDeadline, new Date('2027-03-08T12:00:00.001Z'))
    ).toBe(false);
    expect(isWithinAwardWindow('not-a-date', new Date())).toBe(false);
  });
});

describe('S5 invite quota & schema validation', () => {
  it('computes invite quota for capped and unlimited plans', () => {
    expect(getInviteQuotaState(2, 3)).toEqual({
      sent: 2,
      limit: 3,
      remaining: 1,
      isReached: false,
    });
    expect(getInviteQuotaState(3, 3)).toEqual({
      sent: 3,
      limit: 3,
      remaining: 0,
      isReached: true,
    });
    expect(getInviteQuotaState(25, null)).toEqual({
      sent: 25,
      limit: null,
      remaining: null,
      isReached: false,
    });
  });

  it('validates inviteCompanySchema and normalizes blank message to null', () => {
    const ok = inviteCompanySchema.safeParse({
      eventId: UUID_A,
      companyId: UUID_B,
      message: '   ',
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.message).toBeNull();
    }

    expect(
      inviteCompanySchema.safeParse({
        eventId: UUID_A,
        companyId: UUID_B,
        message: 'x'.repeat(501),
      }).success
    ).toBe(false);
  });

  it('validates searchInvitableCompaniesSchema defaults', () => {
    const parsed = searchInvitableCompaniesSchema.parse({ eventId: UUID_A });
    expect(parsed).toEqual({
      eventId: UUID_A,
      q: '',
      division: '',
      serviceAreaOnly: false,
      page: 1,
    });
  });
});

describe('S5 comparison helpers & bidding decision schemas', () => {
  it('computes budget delta below, within, and above host range', () => {
    expect(computeBudgetDelta(450000, 500000, 700000)).toEqual({
      status: 'below',
      deltaAmount: -50000,
      deltaPercent: -10,
    });
    expect(computeBudgetDelta(600000, 500000, 700000)).toEqual({
      status: 'within',
      deltaAmount: 0,
      deltaPercent: 0,
    });
    expect(computeBudgetDelta(840000, 500000, 700000)).toEqual({
      status: 'above',
      deltaAmount: 140000,
      deltaPercent: 20,
    });
  });

  it('sorts host bids deterministically across price_asc, price_desc, and rating_desc', () => {
    const bids = [
      {
        id: 'b1',
        proposedAmount: 300000,
        createdAt: '2027-01-01T10:00:00Z',
        company: { avgRating: 4.5, reviewCount: 10 },
      },
      {
        id: 'b2',
        proposedAmount: 250000,
        createdAt: '2027-01-02T10:00:00Z',
        company: { avgRating: 4.2, reviewCount: 25 },
      },
      {
        id: 'b3',
        proposedAmount: 350000,
        createdAt: '2027-01-03T10:00:00Z',
        company: { avgRating: 4.9, reviewCount: 5 },
      },
    ];

    expect(sortHostBids(bids, 'price_asc').map((b) => b.id)).toEqual([
      'b2',
      'b1',
      'b3',
    ]);
    expect(sortHostBids(bids, 'price_desc').map((b) => b.id)).toEqual([
      'b3',
      'b1',
      'b2',
    ]);
    expect(sortHostBids(bids, 'rating_desc').map((b) => b.id)).toEqual([
      'b3',
      'b1',
      'b2',
    ]);
  });

  it('validates shortlist/reject, hostNotes (2000 max), declineReason (300 max), and award input', () => {
    expect(
      shortlistOrRejectBidSchema.safeParse({
        bidId: UUID_A,
        decision: 'shortlisted',
      }).success
    ).toBe(true);
    expect(
      shortlistOrRejectBidSchema.safeParse({
        bidId: UUID_A,
        decision: 'accepted',
      }).success
    ).toBe(false);

    expect(
      saveBidHostNotesSchema.safeParse({
        bidId: UUID_A,
        hostNotes: 'x'.repeat(2000),
      }).success
    ).toBe(true);
    expect(
      saveBidHostNotesSchema.safeParse({
        bidId: UUID_A,
        hostNotes: 'x'.repeat(2001),
      }).success
    ).toBe(false);

    const decOk = declineInvitationSchema.safeParse({
      eventId: UUID_A,
      reason: '  Already booked that weekend  ',
    });
    expect(decOk.success).toBe(true);
    expect(
      declineInvitationSchema.safeParse({
        eventId: UUID_A,
        reason: 'x'.repeat(301),
      }).success
    ).toBe(false);

    expect(
      awardEventToBidSchema.safeParse({ eventId: UUID_A, bidId: UUID_B })
        .success
    ).toBe(true);
  });
});
