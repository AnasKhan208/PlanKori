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
