import { toBengaliDigits } from '@/lib/utils/currency';

export const DHAKA_TIMEZONE = 'Asia/Dhaka';
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
const DATE_YYYY_MM_DD_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_HH_MM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function isValidIsoDateString(dateStr: string): boolean {
  if (!DATE_YYYY_MM_DD_REGEX.test(dateStr)) {
    return false;
  }
  const [yStr, mStr, dStr] = dateStr.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Returns `YYYY-MM-DD` for the given instant in `Asia/Dhaka` (UTC+6).
 */
export function getTodayInDhaka(now: Date = new Date()): string {
  const dhakaShifted = new Date(now.getTime() + DHAKA_OFFSET_MS);
  const y = dhakaShifted.getUTCFullYear();
  const m = pad2(dhakaShifted.getUTCMonth() + 1);
  const d = pad2(dhakaShifted.getUTCDate());
  return `${y}-${m}-${d}`;
}

/**
 * Returns `YYYY-MM-01` for the current calendar month in `Asia/Dhaka`.
 */
export function getCurrentMonthStartInDhaka(now: Date = new Date()): string {
  const today = getTodayInDhaka(now);
  return `${today.slice(0, 7)}-01`;
}

export function addDaysToDhakaDate(dateStr: string, days: number): string {
  if (!isValidIsoDateString(dateStr)) {
    throw new Error(`Invalid YYYY-MM-DD date string: ${dateStr}`);
  }
  const [yStr, mStr, dStr] = dateStr.split('-');
  const dt = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr) + days));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

/**
 * Converts `YYYY-MM-DD` (at 00:00:00 Asia/Dhaka) into a UTC ISO instant string.
 */
export function dhakaDateStartToIso(dateStr: string): string {
  if (!isValidIsoDateString(dateStr)) {
    throw new Error(`Invalid YYYY-MM-DD date string: ${dateStr}`);
  }
  return new Date(`${dateStr}T00:00:00+06:00`).toISOString();
}

/**
 * Converts a Dhaka local date (`YYYY-MM-DD`) and time (`HH:mm` or `HH:mm:ss`)
 * into a UTC ISO instant string.
 */
export function dhakaLocalDateTimeToIso(
  dateStr: string,
  timeStr: string
): string | null {
  if (!isValidIsoDateString(dateStr)) {
    return null;
  }
  const match = TIME_HH_MM_REGEX.exec(timeStr.trim());
  if (!match) {
    return null;
  }
  const hh = match[1];
  const mm = match[2];
  const ss = match[3] ?? '00';
  const parsed = new Date(`${dateStr}T${hh}:${mm}:${ss}+06:00`);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed.toISOString();
}

/**
 * Converts an ISO instant string into Dhaka local `{ date: 'YYYY-MM-DD', time: 'HH:mm' }`.
 */
export function isoToDhakaDateTimeParts(
  iso: string
): { date: string; time: string } | null {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  const dhakaShifted = new Date(parsed.getTime() + DHAKA_OFFSET_MS);
  const date = `${dhakaShifted.getUTCFullYear()}-${pad2(dhakaShifted.getUTCMonth() + 1)}-${pad2(dhakaShifted.getUTCDate())}`;
  const time = `${pad2(dhakaShifted.getUTCHours())}:${pad2(dhakaShifted.getUTCMinutes())}`;
  return { date, time };
}

export function isEventDateAfterTodayInDhaka(
  eventDate: string,
  now: Date = new Date()
): boolean {
  if (!isValidIsoDateString(eventDate)) {
    return false;
  }
  return eventDate > getTodayInDhaka(now);
}

/**
 * Returns true if `deadlineIso` is strictly before `00:00:00 Asia/Dhaka` of `eventDate`.
 */
export function isDeadlineBeforeEventDateInDhaka(
  deadlineIso: string,
  eventDate: string
): boolean {
  if (!isValidIsoDateString(eventDate)) {
    return false;
  }
  const deadlineMs = Date.parse(deadlineIso);
  if (Number.isNaN(deadlineMs)) {
    return false;
  }
  const eventMidnightMs = Date.parse(`${eventDate}T00:00:00+06:00`);
  return deadlineMs < eventMidnightMs;
}

export function isDeadlineInFuture(
  deadlineIso: string,
  now: Date = new Date()
): boolean {
  const deadlineMs = Date.parse(deadlineIso);
  if (Number.isNaN(deadlineMs)) {
    return false;
  }
  return deadlineMs > now.getTime();
}

/**
 * Derived UI badge check (Decision D6): returns true when an event is still
 * `published` (cron hasn't closed it yet) and its bidding deadline has passed.
 */
export function isBiddingDeadlinePassed(
  status: string,
  deadlineIso: string,
  now: Date = new Date()
): boolean {
  if (status !== 'published') {
    return false;
  }
  const deadlineMs = Date.parse(deadlineIso);
  if (Number.isNaN(deadlineMs)) {
    return false;
  }
  return deadlineMs <= now.getTime();
}

export function getDaysUntilDateInDhaka(
  targetDate: string,
  now: Date = new Date()
): number | null {
  if (!isValidIsoDateString(targetDate)) {
    return null;
  }
  const todayStr = getTodayInDhaka(now);
  const targetMs = Date.parse(`${targetDate}T00:00:00Z`);
  const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
  return Math.round((targetMs - todayMs) / (24 * 60 * 60 * 1000));
}

export function formatDhakaDate(dateStr: string, locale = 'en'): string {
  if (!isValidIsoDateString(dateStr)) {
    return dateStr;
  }
  const dt = new Date(`${dateStr}T12:00:00+06:00`);
  const formatted = new Intl.DateTimeFormat(locale === 'bn' ? 'bn-BD' : 'en-GB', {
    timeZone: DHAKA_TIMEZONE,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(dt);
  return locale === 'bn' ? toBengaliDigits(formatted) : formatted;
}

export function formatDhakaDateTime(iso: string, locale = 'en'): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) {
    return iso;
  }
  const formatted = new Intl.DateTimeFormat(locale === 'bn' ? 'bn-BD' : 'en-GB', {
    timeZone: DHAKA_TIMEZONE,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(dt);
  return locale === 'bn' ? toBengaliDigits(formatted) : formatted;
}

export function normalizeTimeToHHMM(timeStr: string | null | undefined): string {
  if (!timeStr) {
    return '';
  }
  const match = TIME_HH_MM_REGEX.exec(timeStr.trim());
  if (!match) {
    return '';
  }
  return `${match[1]}:${match[2]}`;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Returns default bid valid_until per D5: `min(bidding_deadline + 7 days, 00:00 Asia/Dhaka of event_date)`.
 */
export function getSuggestedBidValidUntilIso(
  biddingDeadlineIso: string,
  eventDate: string
): string {
  const deadlineMs = Date.parse(biddingDeadlineIso);
  const eventMidnightMs = isValidIsoDateString(eventDate)
    ? Date.parse(`${eventDate}T00:00:00+06:00`)
    : Number.NaN;

  if (Number.isNaN(deadlineMs)) {
    return Number.isNaN(eventMidnightMs)
      ? new Date(Date.now() + SEVEN_DAYS_MS).toISOString()
      : new Date(eventMidnightMs).toISOString();
  }

  const plusSevenMs = deadlineMs + SEVEN_DAYS_MS;
  if (Number.isNaN(eventMidnightMs)) {
    return new Date(plusSevenMs).toISOString();
  }

  return new Date(Math.min(plusSevenMs, eventMidnightMs)).toISOString();
}

/**
 * Validates D5 bid valid_until rule: strictly later than `bidding_deadline`
 * and not later than `00:00:00 Asia/Dhaka` of `event_date`.
 */
export function isValidBidValidUntil(
  validUntilIso: string,
  biddingDeadlineIso: string,
  eventDate: string
): boolean {
  if (!isValidIsoDateString(eventDate)) {
    return false;
  }
  const validUntilMs = Date.parse(validUntilIso);
  const deadlineMs = Date.parse(biddingDeadlineIso);
  const eventMidnightMs = Date.parse(`${eventDate}T00:00:00+06:00`);

  if (
    Number.isNaN(validUntilMs) ||
    Number.isNaN(deadlineMs) ||
    Number.isNaN(eventMidnightMs)
  ) {
    return false;
  }

  return validUntilMs > deadlineMs && validUntilMs <= eventMidnightMs;
}

export function getDeadlineCountdown(
  deadlineIso: string,
  now: Date = new Date()
): { isExpired: boolean; days: number; hours: number; minutes: number } {
  const deadlineMs = Date.parse(deadlineIso);
  if (Number.isNaN(deadlineMs)) {
    return { isExpired: true, days: 0, hours: 0, minutes: 0 };
  }
  const diffMs = deadlineMs - now.getTime();
  if (diffMs <= 0) {
    return { isExpired: true, days: 0, hours: 0, minutes: 0 };
  }
  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  return { isExpired: false, days, hours, minutes };
}

/**
 * Returns the 7-day post-deadline award window cutoff ISO instant (`bidding_deadline + 7 days`).
 */
export function getAwardWindowDeadlineIso(biddingDeadlineIso: string): string {
  const deadlineMs = Date.parse(biddingDeadlineIso);
  if (Number.isNaN(deadlineMs)) {
    return biddingDeadlineIso;
  }
  return new Date(deadlineMs + SEVEN_DAYS_MS).toISOString();
}

/**
 * Returns true if `now <= bidding_deadline + 7 days` (docs/05 §2.5 & D8).
 */
export function isWithinAwardWindow(
  biddingDeadlineIso: string,
  now: Date = new Date()
): boolean {
  const deadlineMs = Date.parse(biddingDeadlineIso);
  if (Number.isNaN(deadlineMs)) {
    return false;
  }
  return now.getTime() <= deadlineMs + SEVEN_DAYS_MS;
}

export const AVAILABILITY_PREVIEW_DAYS = 90;
export const AVAILABILITY_MAX_WINDOW_DAYS = 365;
export const AVAILABILITY_MAX_BULK_DATES = 366;

/**
 * Returns `[start, end]` inclusive `YYYY-MM-DD` strings in `Asia/Dhaka`
 * spanning `daysAhead` days starting from Dhaka today (e.g. `daysAhead = 89` gives 90 days).
 */
export function getDhakaDateWindow(
  daysAhead: number = AVAILABILITY_MAX_WINDOW_DAYS,
  now: Date = new Date()
): { start: string; end: string } {
  const safeDays = Math.max(0, Math.floor(daysAhead));
  const start = getTodayInDhaka(now);
  const end = addDaysToDhakaDate(start, safeDays);
  return { start, end };
}

/**
 * Returns true if `dateStr` is a valid `YYYY-MM-DD` string between Dhaka today
 * and `maxDaysAhead` days ahead (inclusive).
 */
export function isDateWithinAvailabilityWindow(
  dateStr: string,
  maxDaysAhead: number = AVAILABILITY_MAX_WINDOW_DAYS,
  now: Date = new Date()
): boolean {
  if (!isValidIsoDateString(dateStr)) {
    return false;
  }
  const { start, end } = getDhakaDateWindow(maxDaysAhead, now);
  return dateStr >= start && dateStr <= end;
}

/**
 * Expands two `YYYY-MM-DD` dates (in either order) into a sorted, deduplicated
 * array of `YYYY-MM-DD` strings without timezone shifting.
 */
export function expandDateRange(
  startDate: string,
  endDate: string,
  maxDates: number = AVAILABILITY_MAX_BULK_DATES
): string[] {
  if (!isValidIsoDateString(startDate) || !isValidIsoDateString(endDate)) {
    throw new Error('Invalid YYYY-MM-DD date range');
  }
  const [from, to] = startDate <= endDate ? [startDate, endDate] : [endDate, startDate];
  const dates: string[] = [];
  let cursor = from;
  while (cursor <= to) {
    dates.push(cursor);
    if (dates.length > maxDates) {
      throw new Error(`Date range exceeds maximum of ${maxDates} dates`);
    }
    cursor = addDaysToDhakaDate(cursor, 1);
  }
  return dates;
}

export interface MonthCalendarCell {
  date: string;
  dayOfMonth: number;
  inCurrentMonth: boolean;
  dayOfWeek: number; // 0 = Sunday .. 6 = Saturday
}

/**
 * Builds a 5- or 6-row Sunday-first calendar grid for `(year, monthIndex0)`
 * using pure UTC calendar arithmetic so dates never shift across timezones.
 */
export function getMonthGridDays(
  year: number,
  monthIndex0: number
): MonthCalendarCell[] {
  const firstOfMonth = new Date(Date.UTC(year, monthIndex0, 1));
  const firstWeekday = firstOfMonth.getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
  const totalCells = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;

  const cells: MonthCalendarCell[] = [];
  for (let i = 0; i < totalCells; i += 1) {
    const dayOffset = i - firstWeekday;
    const cellDt = new Date(Date.UTC(year, monthIndex0, 1 + dayOffset));
    const cellYear = cellDt.getUTCFullYear();
    const cellMonth0 = cellDt.getUTCMonth();
    const cellDay = cellDt.getUTCDate();
    cells.push({
      date: `${cellYear}-${pad2(cellMonth0 + 1)}-${pad2(cellDay)}`,
      dayOfMonth: cellDay,
      inCurrentMonth: cellYear === year && cellMonth0 === monthIndex0,
      dayOfWeek: cellDt.getUTCDay(),
    });
  }
  return cells;
}

/**
 * Returns all `YYYY-MM-DD` strings in `(year, monthIndex0)` matching `weekday`
 * (0 = Sun .. 6 = Sat) constrained to `[minDate, maxDate]`.
 */
export function getDatesForWeekdayInMonth(
  year: number,
  monthIndex0: number,
  weekday: number,
  minDate: string,
  maxDate: string
): string[] {
  if (weekday < 0 || weekday > 6) {
    return [];
  }
  const daysInMonth = new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
  const matched: string[] = [];
  for (let d = 1; d <= daysInMonth; d += 1) {
    const dt = new Date(Date.UTC(year, monthIndex0, d));
    if (dt.getUTCDay() !== weekday) {
      continue;
    }
    const iso = `${year}-${pad2(monthIndex0 + 1)}-${pad2(d)}`;
    if (iso >= minDate && iso <= maxDate) {
      matched.push(iso);
    }
  }
  return matched;
}

export function getDhakaYearMonth(now: Date = new Date()): {
  year: number;
  monthIndex0: number;
} {
  const today = getTodayInDhaka(now);
  return {
    year: Number(today.slice(0, 4)),
    monthIndex0: Number(today.slice(5, 7)) - 1,
  };
}

export function getDhakaMonthRange(now: Date = new Date()): {
  start: string;
  end: string;
  year: number;
  monthIndex0: number;
} {
  const { year, monthIndex0 } = getDhakaYearMonth(now);
  const lastDay = new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
  return {
    start: `${year}-${pad2(monthIndex0 + 1)}-01`,
    end: `${year}-${pad2(monthIndex0 + 1)}-${pad2(lastDay)}`,
    year,
    monthIndex0,
  };
}

export function addMonthsToYearMonth(
  year: number,
  monthIndex0: number,
  deltaMonths: number
): { year: number; monthIndex0: number } {
  const total = year * 12 + monthIndex0 + deltaMonths;
  const nextYear = Math.floor(total / 12);
  const nextMonth0 = ((total % 12) + 12) % 12;
  return { year: nextYear, monthIndex0: nextMonth0 };
}

export function formatDhakaMonthYear(
  year: number,
  monthIndex0: number,
  locale = 'en'
): string {
  const dt = new Date(Date.UTC(year, monthIndex0, 15, 6, 0, 0));
  const formatted = new Intl.DateTimeFormat(locale === 'bn' ? 'bn-BD' : 'en-GB', {
    timeZone: DHAKA_TIMEZONE,
    month: 'long',
    year: 'numeric',
  }).format(dt);
  return locale === 'bn' ? toBengaliDigits(formatted) : formatted;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
export const RFQ_SETUP_ALLOWANCE_DAYS = 3;
export const RFQ_MIN_DEADLINE_HOURS = 24;
export const RFQ_MAX_DEADLINE_DAYS = 14;
export const RFQ_DEFAULT_DEADLINE_HOURS = 72;
export const QUOTATION_DEFAULT_VALIDITY_DAYS = 7;
export const QUOTATION_MAX_VALIDITY_DAYS = 30;

/**
 * Returns `[minDate, maxDate]` (`YYYY-MM-DD` in `Asia/Dhaka`) for RFQ service dates:
 * `[max(today_dhaka, event_date - 3 days), COALESCE(event_end_date, event_date)]` (D7).
 */
export function getRfqServiceDateWindow(
  eventDate: string,
  eventEndDate?: string | null,
  now: Date = new Date()
): { minDate: string; maxDate: string; hasValidWindow: boolean } {
  const today = getTodayInDhaka(now);
  if (!isValidIsoDateString(eventDate)) {
    return { minDate: today, maxDate: today, hasValidWindow: false };
  }
  const setupMin = addDaysToDhakaDate(eventDate, -RFQ_SETUP_ALLOWANCE_DAYS);
  const minDate = setupMin > today ? setupMin : today;
  const maxDate =
    eventEndDate && isValidIsoDateString(eventEndDate) && eventEndDate >= eventDate
      ? eventEndDate
      : eventDate;

  return {
    minDate,
    maxDate,
    hasValidWindow: minDate <= maxDate,
  };
}

export function isValidRfqServiceDate(
  serviceDate: string,
  eventDate: string,
  eventEndDate?: string | null,
  now: Date = new Date()
): boolean {
  if (!isValidIsoDateString(serviceDate)) {
    return false;
  }
  const win = getRfqServiceDateWindow(eventDate, eventEndDate, now);
  return win.hasValidWindow && serviceDate >= win.minDate && serviceDate <= win.maxDate;
}

/**
 * Computes bounds for RFQ `response_deadline`:
 * `[now + 24h, min(now + 14d, 00:00 Asia/Dhaka of serviceDate - 1ms)]`,
 * with UI default `72 hours` clamped into the valid window (D7).
 */
export function getRfqResponseDeadlineBounds(
  serviceDate: string,
  now: Date = new Date()
): {
  minIso: string;
  maxIso: string;
  defaultIso: string;
  hasValidWindow: boolean;
} {
  const nowMs = now.getTime();
  const minMs = nowMs + RFQ_MIN_DEADLINE_HOURS * HOUR_MS;
  const maxFourteenMs = nowMs + RFQ_MAX_DEADLINE_DAYS * DAY_MS;

  const serviceMidnightMs = isValidIsoDateString(serviceDate)
    ? Date.parse(`${serviceDate}T00:00:00+06:00`)
    : Number.NaN;

  const capMs = Number.isNaN(serviceMidnightMs)
    ? maxFourteenMs
    : Math.min(maxFourteenMs, serviceMidnightMs - 60_000);

  if (capMs < minMs) {
    return {
      minIso: new Date(minMs).toISOString(),
      maxIso: new Date(minMs).toISOString(),
      defaultIso: new Date(minMs).toISOString(),
      hasValidWindow: false,
    };
  }

  const defaultTargetMs = nowMs + RFQ_DEFAULT_DEADLINE_HOURS * HOUR_MS;
  const clampedDefaultMs = Math.min(capMs, Math.max(minMs, defaultTargetMs));

  return {
    minIso: new Date(minMs).toISOString(),
    maxIso: new Date(capMs).toISOString(),
    defaultIso: new Date(clampedDefaultMs).toISOString(),
    hasValidWindow: true,
  };
}

export function isValidRfqResponseDeadline(
  deadlineIso: string,
  serviceDate: string,
  now: Date = new Date()
): boolean {
  if (!isValidIsoDateString(serviceDate)) {
    return false;
  }
  const deadlineMs = Date.parse(deadlineIso);
  if (Number.isNaN(deadlineMs)) {
    return false;
  }
  const nowMs = now.getTime();
  const minMs = nowMs + RFQ_MIN_DEADLINE_HOURS * HOUR_MS;
  const maxMs = nowMs + RFQ_MAX_DEADLINE_DAYS * DAY_MS;
  const serviceMidnightMs = Date.parse(`${serviceDate}T00:00:00+06:00`);

  return (
    deadlineMs >= minMs &&
    deadlineMs <= maxMs &&
    deadlineMs < serviceMidnightMs
  );
}

/**
 * Returns default (`+7 days`) and maximum (`+30 days`) bounds for quotation `valid_until` (D6).
 */
export function getQuotationValidUntilBounds(now: Date = new Date()): {
  minIso: string;
  maxIso: string;
  defaultIso: string;
} {
  const nowMs = now.getTime();
  return {
    minIso: new Date(nowMs + 60 * 60 * 1000).toISOString(),
    maxIso: new Date(nowMs + QUOTATION_MAX_VALIDITY_DAYS * DAY_MS).toISOString(),
    defaultIso: new Date(nowMs + QUOTATION_DEFAULT_VALIDITY_DAYS * DAY_MS).toISOString(),
  };
}

export function isValidQuotationValidUntil(
  validUntilIso: string,
  now: Date = new Date()
): boolean {
  const ms = Date.parse(validUntilIso);
  if (Number.isNaN(ms)) {
    return false;
  }
  const nowMs = now.getTime();
  return ms > nowMs && ms <= nowMs + QUOTATION_MAX_VALIDITY_DAYS * DAY_MS;
}

/**
 * Returns true when `today_dhaka >= service_date - 1 day` (D3 delivery start window).
 */
export function canVendorStartDeliveryInDhaka(
  serviceDate: string,
  now: Date = new Date()
): boolean {
  if (!isValidIsoDateString(serviceDate)) {
    return false;
  }
  const today = getTodayInDhaka(now);
  const windowStart = addDaysToDhakaDate(serviceDate, -1);
  return today >= windowStart;
}

/**
 * Returns true when `COALESCE(event_end_date, event_date) <= today_dhaka` (D6).
 */
export function hasEventDatePassedInDhaka(
  eventDate: string,
  eventEndDate?: string | null,
  now: Date = new Date()
): boolean {
  if (!isValidIsoDateString(eventDate)) {
    return false;
  }
  const effectiveEnd =
    eventEndDate && isValidIsoDateString(eventEndDate) && eventEndDate >= eventDate
      ? eventEndDate
      : eventDate;
  return effectiveEnd <= getTodayInDhaka(now);
}

/**
 * Expands `service_date .. COALESCE(service_end_date, service_date)` into sorted
 * `YYYY-MM-DD` strings for multi-day booking availability locking (D4).
 */
export function expandBookingServiceDates(
  serviceDate: string,
  serviceEndDate?: string | null
): string[] {
  if (!isValidIsoDateString(serviceDate)) {
    throw new Error(`Invalid booking service_date: ${serviceDate}`);
  }
  const end =
    serviceEndDate && isValidIsoDateString(serviceEndDate)
      ? serviceEndDate
      : serviceDate;
  if (end < serviceDate) {
    throw new Error('service_end_date cannot be earlier than service_date');
  }
  return expandDateRange(serviceDate, end, AVAILABILITY_MAX_BULK_DATES);
}
