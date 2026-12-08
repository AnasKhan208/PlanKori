import { describe, expect, it } from 'vitest';
import lineItemVectors from '../fixtures/quotation-line-items-vectors.json';
import milestoneVectors from '../fixtures/milestone-schedule-vectors.json';
import redactionVectors from '../fixtures/contact-redaction-vectors.json';
import {
  acceptQuotationSchema,
  createCancelRfqSchema,
  createCounterQuotationSchema,
  createDeclineRfqSchema,
  createReviseQuotationSchema,
  createSendRfqSchema,
  createSubmitQuotationSchema,
  createWithdrawQuotationSchema,
} from '@/features/rfq/schemas';
import {
  canCompanyAcceptQuotation,
  canCompanyCancelRfq,
  canCompanyCounterQuotation,
  canVendorDeclineRfq,
  canVendorReviseQuotation,
  canVendorSubmitQuotation,
  canVendorWithdrawQuotation,
  isQuotationDerivedExpired,
  isRfqDerivedExpired,
  MAX_QUOTATION_REVISIONS,
  QUOTATION_STATE_TRANSITIONS,
  RFQ_STATE_TRANSITIONS,
} from '@/lib/constants/state-transitions';
import {
  calculateLineItemsTotal,
  calculateMilestoneSchedule,
  calculateSourcingCostSummary,
} from '@/lib/utils/currency';
import {
  addDaysToDhakaDate,
  getQuotationValidUntilBounds,
  getRfqResponseDeadlineBounds,
  getRfqServiceDateWindow,
  getTodayInDhaka,
  isValidQuotationValidUntil,
  isValidRfqResponseDeadline,
  isValidRfqServiceDate,
} from '@/lib/utils/date';
import { redactContactInfo } from '@/lib/utils/sanitize';

const SAMPLE_UUID_1 = '11111111-1111-4111-8111-111111111111';
const SAMPLE_UUID_2 = '22222222-2222-4222-8222-222222222222';
const SAMPLE_UUID_3 = '33333333-3333-4333-8333-333333333333';

describe('S7 RFQ & Quotation Math, State Rules, Dates & Schemas', () => {
  describe('calculateLineItemsTotal vs shared vectors (D6)', () => {
    it.each(lineItemVectors)('$name matches expectedTotal', (vec) => {
      const computed = calculateLineItemsTotal(vec.items);
      expect(computed).toBe(vec.expectedTotal);
    });

    it('avoids floating point drift on 0.1 + 0.2', () => {
      const total = calculateLineItemsTotal([
        { quantity: 1, unit_price: 0.1 },
        { quantity: 1, unit_price: 0.2 },
      ]);
      expect(total).toBe(0.3);
    });

    it('computes 0 when integer quantity <= 0 or invalid', () => {
      expect(calculateLineItemsTotal([{ quantity: 0, unit_price: 500 }])).toBe(0);
      expect(calculateLineItemsTotal([{ quantity: 1.5, unit_price: 100 }])).toBe(0);
    });
  });

  describe('Track 2 calculateMilestoneSchedule vs shared vectors + docs/05 worked example (D8)', () => {
    it.each(milestoneVectors)('$name matches shared SQL/TS milestone vectors', (vec) => {
      const result = calculateMilestoneSchedule({
        totalAmount: vec.totalAmount,
        commissionRatePct: vec.commissionRatePct,
        awardDate: vec.awardDate,
        eventDate: vec.eventDate,
        eventEndDate: vec.eventEndDate,
      });
      expect(result).toEqual(vec.expected);
    });

    it('matches docs/05 Track 2 worked example: 2,00,000 BDT at platform rate 5.00%', () => {
      const result = calculateMilestoneSchedule({
        totalAmount: 200000,
        commissionRatePct: 5,
        awardDate: '2027-02-01',
        eventDate: '2027-02-20',
      });

      expect(result.map((m) => m.grossAmount)).toEqual([60000, 80000, 60000]);
      expect(result.map((m) => m.commissionAmount)).toEqual([3000, 4000, 3000]);
      expect(result.map((m) => m.netPayoutAmount)).toEqual([57000, 76000, 57000]);
      expect(result.map((m) => m.dueDate)).toEqual([
        '2027-02-01',
        '2027-02-13',
        '2027-02-20',
      ]);
    });

    it('clamps last-minute Track 2 milestone 2 due_date to service_date - 1 (or today)', () => {
      const fourDaysOut = calculateMilestoneSchedule({
        totalAmount: 100000,
        commissionRatePct: 3,
        awardDate: '2027-02-10',
        eventDate: '2027-02-14',
      });
      expect(fourDaysOut[1]?.dueDate).toBe('2027-02-13');

      const sameDay = calculateMilestoneSchedule({
        totalAmount: 100000,
        commissionRatePct: 3,
        awardDate: '2027-02-14',
        eventDate: '2027-02-14',
      });
      expect(sameDay[1]?.dueDate).toBe('2027-02-14');
    });
  });

  describe('calculateSourcingCostSummary', () => {
    it('tracks awarded total vs accepted vendor bookings and remaining margin cleanly', () => {
      const summary = calculateSourcingCostSummary(
        500000,
        [150000.5, 49999.5],
        [75000]
      );
      expect(summary).toEqual({
        awardTotal: 500000,
        acceptedVendorTotal: 200000,
        remainingMargin: 300000,
        quotedPendingTotal: 75000,
      });
    });

    it('handles null award total gracefully', () => {
      expect(calculateSourcingCostSummary(null, [10000])).toEqual({
        awardTotal: 0,
        acceptedVendorTotal: 10000,
        remainingMargin: -10000,
        quotedPendingTotal: 0,
      });
    });
  });

  describe('Negotiation round limit & state transition helpers (D5)', () => {
    const fixedNow = new Date('2027-02-10T10:00:00Z');
    const futureValidUntil = '2027-02-15T10:00:00Z';
    const pastIso = '2027-02-10T09:59:59Z';

    it('caps negotiation at MAX_QUOTATION_REVISIONS = 5 (4 counters + 4 revisions)', () => {
      expect(MAX_QUOTATION_REVISIONS).toBe(5);
      expect(
        canCompanyCounterQuotation('quoted', 'submitted', 1, futureValidUntil, fixedNow)
      ).toBe(true);
      expect(
        canCompanyCounterQuotation('negotiating', 'revised_by_vendor', 4, futureValidUntil, fixedNow)
      ).toBe(true);
      // At version 5, company may NOT counter; only accept or cancel
      expect(
        canCompanyCounterQuotation('negotiating', 'revised_by_vendor', 5, futureValidUntil, fixedNow)
      ).toBe(false);
      expect(
        canCompanyAcceptQuotation('negotiating', 'revised_by_vendor', futureValidUntil, fixedNow)
      ).toBe(true);
      expect(canCompanyCancelRfq('negotiating')).toBe(true);
      expect(canVendorWithdrawQuotation('negotiating', 'revised_by_vendor')).toBe(true);
      expect(canVendorReviseQuotation('negotiating', 'countered_by_company', 4)).toBe(true);
      expect(canVendorReviseQuotation('negotiating', 'countered_by_company', 5)).toBe(false);
    });

    it('detects derived Expired labels for sent RFQs and open quotations (D7)', () => {
      expect(isRfqDerivedExpired('sent', pastIso, fixedNow)).toBe(true);
      expect(isRfqDerivedExpired('sent', futureValidUntil, fixedNow)).toBe(false);
      expect(isRfqDerivedExpired('quoted', pastIso, fixedNow)).toBe(false);

      expect(isQuotationDerivedExpired('submitted', pastIso, fixedNow)).toBe(true);
      expect(isQuotationDerivedExpired('revised_by_vendor', pastIso, fixedNow)).toBe(true);
      expect(isQuotationDerivedExpired('accepted', pastIso, fixedNow)).toBe(false);

      expect(canVendorSubmitQuotation('sent', pastIso, fixedNow)).toBe(false);
      expect(canVendorSubmitQuotation('sent', futureValidUntil, fixedNow)).toBe(true);
      expect(canVendorDeclineRfq('sent')).toBe(true);
      expect(canVendorDeclineRfq('quoted')).toBe(false);
      expect(canCompanyAcceptQuotation('quoted', 'submitted', pastIso, fixedNow)).toBe(false);
      expect(canCompanyCounterQuotation('quoted', 'submitted', 1, pastIso, fixedNow)).toBe(false);
    });

    it('declares terminal RFQ and quotation states cleanly', () => {
      expect(RFQ_STATE_TRANSITIONS.accepted).toEqual([]);
      expect(RFQ_STATE_TRANSITIONS.declined).toEqual([]);
      expect(RFQ_STATE_TRANSITIONS.cancelled).toEqual([]);
      expect(QUOTATION_STATE_TRANSITIONS.accepted).toEqual([]);
      expect(QUOTATION_STATE_TRANSITIONS.withdrawn).toEqual([]);
      expect(QUOTATION_STATE_TRANSITIONS.rejected).toEqual([]);
    });
  });

  describe('Asia/Dhaka RFQ service date & deadline helpers (D7)', () => {
    // 2027-05-10T18:30:00Z is 2027-05-11 00:30 in Asia/Dhaka (UTC+6)
    const dhakaNow = new Date('2027-05-10T18:30:00Z');

    it('anchors today to Asia/Dhaka across midnight and allows 3-day pre-event setup window', () => {
      expect(getTodayInDhaka(dhakaNow)).toBe('2027-05-11');

      const win = getRfqServiceDateWindow('2027-05-20', '2027-05-22', dhakaNow);
      expect(win).toEqual({
        minDate: '2027-05-17',
        maxDate: '2027-05-22',
        hasValidWindow: true,
      });

      expect(isValidRfqServiceDate('2027-05-17', '2027-05-20', '2027-05-22', dhakaNow)).toBe(true);
      expect(isValidRfqServiceDate('2027-05-22', '2027-05-20', '2027-05-22', dhakaNow)).toBe(true);
      expect(isValidRfqServiceDate('2027-05-16', '2027-05-20', '2027-05-22', dhakaNow)).toBe(false);
      expect(isValidRfqServiceDate('2027-05-23', '2027-05-20', '2027-05-22', dhakaNow)).toBe(false);
    });

    it('clamps minDate to today Dhaka when event_date - 3 is in the past', () => {
      const win = getRfqServiceDateWindow('2027-05-12', null, dhakaNow);
      expect(win).toEqual({
        minDate: '2027-05-11',
        maxDate: '2027-05-12',
        hasValidWindow: true,
      });
    });

    it('enforces response_deadline in [now+24h, min(now+14d, 00:00 Dhaka of service_date))', () => {
      const serviceDate = '2027-05-15'; // 2027-05-15 00:00 +06:00 = 2027-05-14T18:00:00Z
      const bounds = getRfqResponseDeadlineBounds(serviceDate, dhakaNow);
      expect(bounds.hasValidWindow).toBe(true);
      expect(Date.parse(bounds.defaultIso)).toBeLessThan(
        Date.parse(`${serviceDate}T00:00:00+06:00`)
      );

      // 72h from 2027-05-10T18:30Z is 2027-05-13T18:30Z (< 2027-05-14T18:00Z)
      expect(isValidRfqResponseDeadline(bounds.defaultIso, serviceDate, dhakaNow)).toBe(true);

      // Too early (< 24h)
      const tooEarly = new Date(dhakaNow.getTime() + 23 * 60 * 60 * 1000).toISOString();
      expect(isValidRfqResponseDeadline(tooEarly, serviceDate, dhakaNow)).toBe(false);

      // Exactly at 00:00 Dhaka of service date -> rejected
      expect(
        isValidRfqResponseDeadline(`${serviceDate}T00:00:00+06:00`, serviceDate, dhakaNow)
      ).toBe(false);

      // Past 14 days for far-out event -> rejected
      const farService = '2027-07-01';
      const over14Days = new Date(dhakaNow.getTime() + 15 * 24 * 60 * 60 * 1000).toISOString();
      expect(isValidRfqResponseDeadline(over14Days, farService, dhakaNow)).toBe(false);
    });

    it('enforces quotation valid_until (> now and <= now + 30d)', () => {
      const qBounds = getQuotationValidUntilBounds(dhakaNow);
      expect(isValidQuotationValidUntil(qBounds.defaultIso, dhakaNow)).toBe(true);
      expect(isValidQuotationValidUntil(qBounds.maxIso, dhakaNow)).toBe(true);
      expect(
        isValidQuotationValidUntil(
          new Date(dhakaNow.getTime() + 31 * 24 * 60 * 60 * 1000).toISOString(),
          dhakaNow
        )
      ).toBe(false);
      expect(
        isValidQuotationValidUntil(
          new Date(dhakaNow.getTime() - 1000).toISOString(),
          dhakaNow
        )
      ).toBe(false);
    });
  });

  describe('Zod schemas for all 8 S7 actions', () => {
    const today = getTodayInDhaka();
    const futureServiceDate = addDaysToDhakaDate(today, 20);
    const futureDeadline = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
    const futureValidUntil = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    it('validates sendRfq payload and enforces optional fields cleanly', () => {
      const schema = createSendRfqSchema();
      const ok = schema.safeParse({
        eventId: SAMPLE_UUID_1,
        vendorId: SAMPLE_UUID_2,
        vendorServiceId: '',
        categoryId: SAMPLE_UUID_3,
        title: 'Stage Lighting & Sound Rig',
        requirementsDescription:
          'Need 24ft truss rig with line-array PA and 8 warm stage washes.',
        serviceDate: futureServiceDate,
        guestOrUnitCount: 250,
        targetBudget: '150000',
        deliveryLocation: 'Banani Convention Hall, Dhaka',
        responseDeadline: futureDeadline,
      });
      expect(ok.success).toBe(true);
      if (ok.success) {
        expect(ok.data.vendorServiceId).toBeNull();
        expect(ok.data.targetBudget).toBe(150000);
      }

      const tooSoonDeadline = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
      const bad = schema.safeParse({
        eventId: SAMPLE_UUID_1,
        vendorId: SAMPLE_UUID_2,
        categoryId: SAMPLE_UUID_3,
        title: 'Short',
        requirementsDescription: 'Need full decor setup for 300 guests at Dhanmondi hall.',
        serviceDate: futureServiceDate,
        guestOrUnitCount: 300,
        targetBudget: null,
        deliveryLocation: 'Dhanmondi, Dhaka',
        responseDeadline: tooSoonDeadline,
      });
      expect(bad.success).toBe(false);
    });

    it('rejects submitQuotation & reviseQuotation when quotedAmount mismatches line items sum', () => {
      const submitSchema = createSubmitQuotationSchema();
      const mismatch = submitSchema.safeParse({
        rfqId: SAMPLE_UUID_1,
        quotedAmount: 2000,
        lineItems: [
          { title: 'Item 1', description: '', quantity: 3, unit_price: 333.33 },
          { title: 'Item 2', description: '', quantity: 7, unit_price: 142.85 },
        ],
        validUntil: futureValidUntil,
      });
      expect(mismatch.success).toBe(false);

      const exact = submitSchema.safeParse({
        rfqId: SAMPLE_UUID_1,
        quotedAmount: 1999.94,
        lineItems: [
          { title: 'Item 1', description: '', quantity: 3, unit_price: 333.33 },
          { title: 'Item 2', description: '', quantity: 7, unit_price: 142.85 },
        ],
        validUntil: futureValidUntil,
      });
      expect(exact.success).toBe(true);

      const reviseSchema = createReviseQuotationSchema();
      const revMismatch = reviseSchema.safeParse({
        quotationId: SAMPLE_UUID_1,
        revisedAmount: 1000,
        lineItems: [{ title: 'Item 1', description: '', quantity: 2, unit_price: 400 }],
        note: 'Adjusted',
        validUntil: futureValidUntil,
      });
      expect(revMismatch.success).toBe(false);

      const revValid = reviseSchema.safeParse({
        quotationId: SAMPLE_UUID_1,
        revisedAmount: 800,
        lineItems: [{ title: 'Item 1', description: '', quantity: 2, unit_price: 400 }],
        note: 'Adjusted',
        validUntil: null,
      });
      expect(revValid.success).toBe(true);
    });

    it('validates counter, cancel, decline, withdraw, and accept schemas', () => {
      expect(
        createCounterQuotationSchema().safeParse({
          quotationId: SAMPLE_UUID_1,
          counterAmount: 175000.5,
          note: 'Please adjust plate pricing.',
        }).success
      ).toBe(true);

      expect(
        createCounterQuotationSchema().safeParse({
          quotationId: SAMPLE_UUID_1,
          counterAmount: 0,
        }).success
      ).toBe(false);

      expect(
        createCancelRfqSchema().safeParse({
          rfqId: SAMPLE_UUID_1,
          note: 'a'.repeat(301),
        }).success
      ).toBe(false);

      expect(
        createDeclineRfqSchema().safeParse({
          rfqId: SAMPLE_UUID_1,
          reason: null,
        }).success
      ).toBe(true);

      expect(
        createWithdrawQuotationSchema().safeParse({
          quotationId: SAMPLE_UUID_1,
          note: 'Unable to hold stock.',
        }).success
      ).toBe(true);

      expect(
        acceptQuotationSchema.safeParse({ quotationId: SAMPLE_UUID_1 }).success
      ).toBe(true);
    });
  });

  describe('S4 contact redaction vectors applied to RFQ & quotation strings', () => {
    it.each(redactionVectors)('$name redacts consistently in TS helper', (vec) => {
      const result = redactContactInfo(vec.input);
      expect(result.sanitized).toBe(vec.expected);
      expect(result.wasRedacted).toBe(vec.expectRedacted);
    });
  });
});
