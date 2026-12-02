import { describe, expect, it } from 'vitest';
import {
  addDaysToDhakaDate,
  dhakaDateStartToIso,
  dhakaLocalDateTimeToIso,
  getCurrentMonthStartInDhaka,
  getDaysUntilDateInDhaka,
  getTodayInDhaka,
  isBiddingDeadlinePassed,
  isDeadlineBeforeEventDateInDhaka,
  isDeadlineInFuture,
  isEventDateAfterTodayInDhaka,
  isoToDhakaDateTimeParts,
} from '@/lib/utils/date';

describe('Asia/Dhaka date & midnight boundary helpers (Decision D6)', () => {
  it('computes today and month start in Asia/Dhaka across UTC midnight boundaries', () => {
    // 2027-01-31 18:30:00Z is already 2027-02-01 00:30:00 in Asia/Dhaka (+06:00)
    const justAfterDhakaMidnight = new Date('2027-01-31T18:30:00.000Z');
    expect(getTodayInDhaka(justAfterDhakaMidnight)).toBe('2027-02-01');
    expect(getCurrentMonthStartInDhaka(justAfterDhakaMidnight)).toBe(
      '2027-02-01'
    );

    // 2027-01-31 17:59:59Z is still 2027-01-31 23:59:59 in Asia/Dhaka
    const justBeforeDhakaMidnight = new Date('2027-01-31T17:59:59.000Z');
    expect(getTodayInDhaka(justBeforeDhakaMidnight)).toBe('2027-01-31');
    expect(getCurrentMonthStartInDhaka(justBeforeDhakaMidnight)).toBe(
      '2027-01-01'
    );
  });

  it('converts Dhaka local date+time to UTC ISO and back cleanly around 23:59 and 00:00', () => {
    const iso2359 = dhakaLocalDateTimeToIso('2027-03-14', '23:59');
    expect(iso2359).toBe('2027-03-14T17:59:00.000Z');
    expect(isoToDhakaDateTimeParts(iso2359!)).toEqual({
      date: '2027-03-14',
      time: '23:59',
    });

    const iso0000 = dhakaLocalDateTimeToIso('2027-03-15', '00:00');
    expect(iso0000).toBe('2027-03-14T18:00:00.000Z');
    expect(dhakaDateStartToIso('2027-03-15')).toBe('2027-03-14T18:00:00.000Z');
    expect(isoToDhakaDateTimeParts(iso0000!)).toEqual({
      date: '2027-03-15',
      time: '00:00',
    });
  });

  it('enforces bidding_deadline < 00:00 Asia/Dhaka of event_date at 23:59 vs 00:00 boundary', () => {
    const eventDate = '2027-03-15';
    const dayBefore2359 = dhakaLocalDateTimeToIso('2027-03-14', '23:59')!;
    const sameDay0000 = dhakaLocalDateTimeToIso('2027-03-15', '00:00')!;

    expect(isDeadlineBeforeEventDateInDhaka(dayBefore2359, eventDate)).toBe(
      true
    );
    expect(isDeadlineBeforeEventDateInDhaka(sameDay0000, eventDate)).toBe(
      false
    );
  });

  it('checks event_date > today in Asia/Dhaka around midnight', () => {
    // 2027-03-14T18:00:00Z = 2027-03-15 00:00:00 Asia/Dhaka
    const dhakaMidnightMarch15 = new Date('2027-03-14T18:00:00.000Z');
    expect(
      isEventDateAfterTodayInDhaka('2027-03-15', dhakaMidnightMarch15)
    ).toBe(false);
    expect(
      isEventDateAfterTodayInDhaka('2027-03-16', dhakaMidnightMarch15)
    ).toBe(true);
    expect(addDaysToDhakaDate('2027-03-15', 60)).toBe('2027-05-14');
    expect(getDaysUntilDateInDhaka('2027-03-20', dhakaMidnightMarch15)).toBe(5);
  });

  it('detects derived "Bidding deadline passed" label only for published events past deadline', () => {
    const now = new Date('2027-03-10T12:00:00.000Z');
    const pastIso = '2027-03-10T11:59:59.000Z';
    const futureIso = '2027-03-10T12:00:01.000Z';

    expect(isDeadlineInFuture(futureIso, now)).toBe(true);
    expect(isDeadlineInFuture(pastIso, now)).toBe(false);

    expect(isBiddingDeadlinePassed('published', pastIso, now)).toBe(true);
    expect(isBiddingDeadlinePassed('published', futureIso, now)).toBe(false);
    expect(isBiddingDeadlinePassed('bidding_closed', pastIso, now)).toBe(false);
    expect(isBiddingDeadlinePassed('draft', pastIso, now)).toBe(false);
  });
});
