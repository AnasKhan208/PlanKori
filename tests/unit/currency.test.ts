import { describe, expect, it } from 'vitest';
import {
  calculateMilestoneSchedule,
  formatBdt,
  formatBdtRange,
  groupSouthAsianDigits,
} from '@/lib/utils/currency';
import milestoneVectors from '../fixtures/milestone-schedule-vectors.json';

describe('BDT currency formatting with South Asian grouping (en & bn)', () => {
  it('groups integer digits in South Asian lakh/crore style', () => {
    expect(groupSouthAsianDigits('0')).toBe('0');
    expect(groupSouthAsianDigits('500')).toBe('500');
    expect(groupSouthAsianDigits('1500')).toBe('1,500');
    expect(groupSouthAsianDigits('150000')).toBe('1,50,000');
    expect(groupSouthAsianDigits('1250000')).toBe('12,50,000');
    expect(groupSouthAsianDigits('12500000')).toBe('1,25,00,000');
  });

  it('formats BDT in English with ৳ symbol', () => {
    expect(formatBdt(0)).toBe('৳ 0');
    expect(formatBdt(150000)).toBe('৳ 1,50,000');
    expect(formatBdt(1250000, { locale: 'en' })).toBe('৳ 12,50,000');
    expect(formatBdt(1500.5, { locale: 'en', showDecimals: true })).toBe(
      '৳ 1,500.50'
    );
    expect(formatBdt('800000')).toBe('৳ 8,00,000');
  });

  it('formats BDT in Bengali numerals when locale is bn', () => {
    expect(formatBdt(0, { locale: 'bn' })).toBe('৳ ০');
    expect(formatBdt(150000, { locale: 'bn' })).toBe('৳ ১,৫০,০০০');
    expect(formatBdt(1250000, { locale: 'bn' })).toBe('৳ ১২,৫০,০০০');
    expect(formatBdt(1500.25, { locale: 'bn', showDecimals: true })).toBe(
      '৳ ১,৫০০.২৫'
    );
  });

  it('formats BDT ranges and collapses identical min/max', () => {
    expect(formatBdtRange(600000, 900000, { locale: 'en' })).toBe(
      '৳ 6,00,000 – ৳ 9,00,000'
    );
    expect(formatBdtRange(600000, 900000, { locale: 'bn' })).toBe(
      '৳ ৬,০০,০০০ – ৳ ৯,০০,০০০'
    );
    expect(formatBdtRange(500000, 500000, { locale: 'en' })).toBe('৳ 5,00,000');
  });
});

describe('calculateMilestoneSchedule against shared D3 JSON vectors', () => {
  it.each(milestoneVectors)(
    'matches SQL/TS shared vector: $name',
    (vector) => {
      const actual = calculateMilestoneSchedule({
        totalAmount: vector.totalAmount,
        commissionRatePct: vector.commissionRatePct,
        awardDate: vector.awardDate,
        eventDate: vector.eventDate,
        eventEndDate: vector.eventEndDate,
      });

      expect(actual).toEqual(vector.expected);

      const grossSumCents = actual.reduce(
        (sum, m) => sum + Math.round(m.grossAmount * 100),
        0
      );
      expect(grossSumCents).toBe(Math.round(vector.totalAmount * 100));

      for (const m of actual) {
        expect(Math.round((m.commissionAmount + m.netPayoutAmount) * 100)).toBe(
          Math.round(m.grossAmount * 100)
        );
      }
    }
  );

  it('rejects non-positive totals, invalid commission rates, and invalid ISO dates', () => {
    expect(() =>
      calculateMilestoneSchedule({
        totalAmount: 0,
        commissionRatePct: 5,
        eventDate: '2027-02-15',
        awardDate: '2027-01-01',
      })
    ).toThrow();
    expect(() =>
      calculateMilestoneSchedule({
        totalAmount: 100000,
        commissionRatePct: -0.1,
        eventDate: '2027-02-15',
        awardDate: '2027-01-01',
      })
    ).toThrow();
    expect(() =>
      calculateMilestoneSchedule({
        totalAmount: 100000,
        commissionRatePct: 3,
        eventDate: 'invalid-date',
        awardDate: '2027-01-01',
      })
    ).toThrow();
  });
});
