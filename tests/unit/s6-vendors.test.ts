import { describe, expect, it } from 'vitest';
import {
  createSetVendorAvailabilitySchema,
  createUpsertVendorServiceSchema,
  getVendorActiveServiceLimitByPlanTier,
  getVendorImageLimitByPlanTier,
  isVendorOverActiveServiceCap,
  normalizeVendorDirectorySort,
  parseVendorDirectorySearchParams,
  type VendorValidationMessages,
} from '@/features/vendors/schemas';
import {
  AVAILABILITY_MAX_BULK_DATES,
  AVAILABILITY_MAX_WINDOW_DAYS,
  AVAILABILITY_PREVIEW_DAYS,
  addDaysToDhakaDate,
  addMonthsToYearMonth,
  expandDateRange,
  getDatesForWeekdayInMonth,
  getDhakaDateWindow,
  getMonthGridDays,
  getTodayInDhaka,
  isDateWithinAvailabilityWindow,
} from '@/lib/utils/date';

const TEST_MESSAGES: VendorValidationMessages = {
  categoryRequired: 'Category required',
  titleMin: 'Title too short',
  titleMax: 'Title too long',
  descriptionMin: 'Description too short',
  descriptionMax: 'Description too long',
  pricingUnitInvalid: 'Invalid pricing unit',
  basePriceInvalid: 'Invalid base price',
  basePriceDecimals: 'Too many decimals',
  minOrderQtyInvalid: 'Invalid min order qty',
  maxCapacityInvalid: 'Invalid max capacity',
  maxCapacityOrder: 'Max capacity below min order',
  inclusionsMax: 'Too many inclusions',
  inclusionItemLength: 'Inclusion length invalid',
  imageUrlInvalid: 'Invalid image URL',
  availabilityDatesMin: 'Select at least one date',
  availabilityDatesMax: 'Too many dates',
  availabilityDateWindow: 'Date out of 365-day Dhaka window',
  availabilityStatusInvalid: 'Invalid availability status',
  availabilityNoteMax: 'Note too long',
};

const VALID_CATEGORY_ID = '11111111-1111-4111-8111-111111111111';

describe('S6 Vendor Service Zod Schema', () => {
  const schema = createUpsertVendorServiceSchema(TEST_MESSAGES);

  const validBase = {
    categoryId: VALID_CATEGORY_ID,
    title: 'Royal Old Dhaka Kacchi & Borhani',
    description:
      'Authentic Old Dhaka mutton kacchi biryani cooked on woodfire with saffron and traditional borhani.',
    pricingUnit: 'per_plate' as const,
    basePrice: 750,
    minOrderQty: 150,
    maxCapacity: 2000,
    inclusions: ['Mutton Kacchi Biryani', 'Shahi Borhani'],
    portfolioImages: [
      'https://example.supabase.co/storage/v1/object/public/portfolio-media/00000000-0000-4000-8000-000000000001/photo.webp',
    ],
    isActive: true,
  };

  it('accepts a valid service payload', () => {
    const res = schema.safeParse(validBase);
    expect(res.success).toBe(true);
  });

  it('enforces title min (3) and max (120) chars', () => {
    expect(schema.safeParse({ ...validBase, title: 'ab' }).success).toBe(false);
    expect(
      schema.safeParse({ ...validBase, title: 'a'.repeat(121) }).success
    ).toBe(false);
    expect(
      schema.safeParse({ ...validBase, title: 'abc' }).success
    ).toBe(true);
    expect(
      schema.safeParse({ ...validBase, title: 'a'.repeat(120) }).success
    ).toBe(true);
  });

  it('enforces description min (20) and max (3000) chars', () => {
    expect(
      schema.safeParse({ ...validBase, description: 'Too short' }).success
    ).toBe(false);
    expect(
      schema.safeParse({ ...validBase, description: 'd'.repeat(3001) }).success
    ).toBe(false);
    expect(
      schema.safeParse({ ...validBase, description: 'd'.repeat(20) }).success
    ).toBe(true);
  });

  it('validates basePrice bounds (0..99999999.99) and max 2 decimal places', () => {
    expect(schema.safeParse({ ...validBase, basePrice: -1 }).success).toBe(
      false
    );
    expect(
      schema.safeParse({ ...validBase, basePrice: 100_000_000 }).success
    ).toBe(false);
    expect(
      schema.safeParse({ ...validBase, basePrice: 750.123 }).success
    ).toBe(false);
    expect(
      schema.safeParse({ ...validBase, basePrice: 99_999_999.99 }).success
    ).toBe(true);
  });

  it('validates pricing_unit enum values', () => {
    for (const unit of [
      'per_event',
      'per_day',
      'per_plate',
      'per_hour',
      'custom',
    ] as const) {
      expect(
        schema.safeParse({ ...validBase, pricingUnit: unit }).success
      ).toBe(true);
    }
    expect(
      schema.safeParse({ ...validBase, pricingUnit: 'per_month' }).success
    ).toBe(false);
  });

  it('validates minOrderQty >= 1 and maxCapacity >= minOrderQty', () => {
    expect(schema.safeParse({ ...validBase, minOrderQty: 0 }).success).toBe(
      false
    );
    expect(
      schema.safeParse({
        ...validBase,
        minOrderQty: 200,
        maxCapacity: 150,
      }).success
    ).toBe(false);
    expect(
      schema.safeParse({
        ...validBase,
        minOrderQty: 200,
        maxCapacity: null,
      }).success
    ).toBe(true);
  });

  it('enforces inclusions limit (max 20 items, each 1..200 chars)', () => {
    expect(
      schema.safeParse({
        ...validBase,
        inclusions: Array.from({ length: 21 }, (_, i) => `Item ${i + 1}`),
      }).success
    ).toBe(false);

    expect(
      schema.safeParse({
        ...validBase,
        inclusions: ['x'.repeat(201)],
      }).success
    ).toBe(false);

    expect(
      schema.safeParse({
        ...validBase,
        inclusions: ['   '],
      }).success
    ).toBe(false);

    expect(
      schema.safeParse({
        ...validBase,
        inclusions: Array.from({ length: 20 }, (_, i) => `Item ${i + 1}`),
      }).success
    ).toBe(true);
  });
});

describe('S6 Plan Limits & Over-Cap Helpers', () => {
  it('returns correct portfolio image limits by vendor plan tier', () => {
    expect(getVendorImageLimitByPlanTier('free')).toBe(4);
    expect(getVendorImageLimitByPlanTier('basic')).toBe(10);
    expect(getVendorImageLimitByPlanTier('premium')).toBe(10);
    expect(getVendorImageLimitByPlanTier(null)).toBe(4);
  });

  it('returns correct active service limits by vendor plan tier', () => {
    expect(getVendorActiveServiceLimitByPlanTier('free')).toBe(3);
    expect(getVendorActiveServiceLimitByPlanTier('basic')).toBeNull();
    expect(getVendorActiveServiceLimitByPlanTier('premium')).toBeNull();
  });

  it('detects over-cap active services cleanly without blocking unlimited plans', () => {
    expect(isVendorOverActiveServiceCap(3, 3)).toBe(false);
    expect(isVendorOverActiveServiceCap(4, 3)).toBe(true);
    expect(isVendorOverActiveServiceCap(15, 10)).toBe(true);
    expect(isVendorOverActiveServiceCap(25, null)).toBe(false);
  });
});

describe('S6 Asia/Dhaka Availability Date Helpers & Schema', () => {
  // 2026-12-03T18:30:00Z == 2026-12-04 00:30:00 Asia/Dhaka (UTC+6)
  const dhakaMidnightPlus = new Date('2026-12-03T18:30:00Z');
  // 2026-12-03T17:30:00Z == 2026-12-03 23:30:00 Asia/Dhaka
  const dhakaBeforeMidnight = new Date('2026-12-03T17:30:00Z');

  it('computes Dhaka today accurately across UTC midnight boundary', () => {
    expect(getTodayInDhaka(dhakaBeforeMidnight)).toBe('2026-12-03');
    expect(getTodayInDhaka(dhakaMidnightPlus)).toBe('2026-12-04');
  });

  it('computes 90-day preview and 365-day editable windows in Dhaka time', () => {
    const preview90 = getDhakaDateWindow(
      AVAILABILITY_PREVIEW_DAYS - 1,
      dhakaMidnightPlus
    );
    expect(preview90.start).toBe('2026-12-04');
    expect(preview90.end).toBe(addDaysToDhakaDate('2026-12-04', 89));

    const max365 = getDhakaDateWindow(
      AVAILABILITY_MAX_WINDOW_DAYS,
      dhakaMidnightPlus
    );
    expect(max365.start).toBe('2026-12-04');
    expect(max365.end).toBe('2027-12-04');

    expect(
      isDateWithinAvailabilityWindow('2026-12-03', 365, dhakaMidnightPlus)
    ).toBe(false);
    expect(
      isDateWithinAvailabilityWindow('2026-12-04', 365, dhakaMidnightPlus)
    ).toBe(true);
    expect(
      isDateWithinAvailabilityWindow('2027-12-04', 365, dhakaMidnightPlus)
    ).toBe(true);
    expect(
      isDateWithinAvailabilityWindow('2027-12-05', 365, dhakaMidnightPlus)
    ).toBe(false);
  });

  it('expands forward and reversed date ranges and rejects oversized ranges', () => {
    expect(expandDateRange('2027-01-10', '2027-01-12')).toEqual([
      '2027-01-10',
      '2027-01-11',
      '2027-01-12',
    ]);
    expect(expandDateRange('2027-01-12', '2027-01-10')).toEqual([
      '2027-01-10',
      '2027-01-11',
      '2027-01-12',
    ]);

    expect(() =>
      expandDateRange(
        '2026-12-04',
        addDaysToDhakaDate('2026-12-04', AVAILABILITY_MAX_BULK_DATES)
      )
    ).toThrow();
  });

  it('builds month grids and selects weekdays constrained to window', () => {
    const grid = getMonthGridDays(2027, 0); // Jan 2027
    expect(grid.length % 7).toBe(0);
    const jan1 = grid.find((c) => c.date === '2027-01-01');
    expect(jan1?.inCurrentMonth).toBe(true);
    expect(jan1?.dayOfWeek).toBe(5); // 2027-01-01 is Friday

    const fridays = getDatesForWeekdayInMonth(
      2027,
      0,
      5,
      '2027-01-10',
      '2027-01-31'
    );
    expect(fridays).toEqual(['2027-01-15', '2027-01-22', '2027-01-29']);

    expect(addMonthsToYearMonth(2026, 11, 1)).toEqual({
      year: 2027,
      monthIndex0: 0,
    });
  });

  it('validates setVendorAvailability schema (rejects past dates, booked target, >366 dates)', () => {
    const availSchema = createSetVendorAvailabilitySchema(
      TEST_MESSAGES,
      dhakaMidnightPlus
    );

    expect(
      availSchema.safeParse({
        dates: ['2026-12-03'],
        status: 'blocked',
      }).success
    ).toBe(false);

    expect(
      availSchema.safeParse({
        dates: ['2026-12-10', '2026-12-10'],
        status: 'tentative',
        note: 'Pending corporate confirmation',
      })
    ).toMatchObject({
      success: true,
      data: {
        dates: ['2026-12-10'],
        status: 'tentative',
        note: 'Pending corporate confirmation',
      },
    });

    expect(
      availSchema.safeParse({
        dates: ['2026-12-10'],
        status: 'booked',
      }).success
    ).toBe(false);

    const tooManyDates = Array.from({ length: 367 }, (_, i) =>
      addDaysToDhakaDate('2026-12-04', i % 360)
    );
    expect(
      availSchema.safeParse({
        dates: tooManyDates,
        status: 'blocked',
      }).success
    ).toBe(false);
  });
});

describe('S6 Directory Search Params Parsing & Sort Helper', () => {
  const fixedNow = new Date('2026-12-03T12:00:00Z'); // 2026-12-03 in Dhaka

  it('parses valid query params accurately', () => {
    const parsed = parseVendorDirectorySearchParams(
      {
        q: '  kacchi ',
        category: 'catering',
        division: 'Dhaka',
        district: 'Gazipur',
        priceMin: '500',
        priceMax: '2000',
        pricingUnit: 'per_plate',
        minRating: '4.5',
        date: '2027-01-20',
        sort: 'price_asc',
        page: '2',
      },
      fixedNow
    );

    expect(parsed).toEqual({
      q: 'kacchi',
      category: 'catering',
      division: 'Dhaka',
      district: 'Gazipur',
      priceMin: 500,
      priceMax: 2000,
      pricingUnit: 'per_plate',
      minRating: 4.5,
      date: '2027-01-20',
      sort: 'price_asc',
      page: 2,
    });
  });

  it('falls back safely on invalid, past, or mismatched params without throwing', () => {
    const parsed = parseVendorDirectorySearchParams(
      {
        q: 'x'.repeat(200),
        category: 'INVALID SLUG!!',
        division: 'Narnia',
        district: 'Sylhet',
        priceMin: '5000',
        priceMax: '1000',
        pricingUnit: 'per_century',
        minRating: '99',
        date: '2026-12-02', // past in Dhaka
        sort: 'hacked',
        page: '-3',
      },
      fixedNow
    );

    expect(parsed.q.length).toBe(100);
    expect(parsed.category).toBe('');
    expect(parsed.division).toBe('');
    expect(parsed.district).toBe('');
    expect(parsed.priceMin).toBe(5000);
    expect(parsed.priceMax).toBeNull();
    expect(parsed.pricingUnit).toBeNull();
    expect(parsed.minRating).toBeNull();
    expect(parsed.date).toBe('');
    expect(parsed.sort).toBe('relevance');
    expect(parsed.page).toBe(1);
  });

  it('normalizes sort helper safely', () => {
    expect(normalizeVendorDirectorySort('rating')).toBe('rating');
    expect(normalizeVendorDirectorySort('price_asc')).toBe('price_asc');
    expect(normalizeVendorDirectorySort('relevance')).toBe('relevance');
    expect(normalizeVendorDirectorySort('unknown')).toBe('relevance');
    expect(normalizeVendorDirectorySort(undefined)).toBe('relevance');
  });
});
