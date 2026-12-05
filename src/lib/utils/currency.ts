import {
  addDaysToDhakaDate,
  getTodayInDhaka,
  isValidIsoDateString,
} from '@/lib/utils/date';

const BENGALI_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'] as const;

export function toBengaliDigits(value: string): string {
  return value.replace(/\d/g, (digit) => BENGALI_DIGITS[Number(digit)] ?? digit);
}

/**
 * Formats an integer digit string using South Asian (lakh/crore) grouping:
 * e.g., `150000` -> `1,50,000`, `12500000` -> `1,25,00,000`.
 */
export function groupSouthAsianDigits(integerDigits: string): string {
  if (integerDigits.length <= 3) {
    return integerDigits;
  }
  const lastThree = integerDigits.slice(-3);
  const leading = integerDigits.slice(0, -3);
  const groupedLeading = leading.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${groupedLeading},${lastThree}`;
}

export interface FormatBdtOptions {
  locale?: string;
  showDecimals?: boolean;
}

/**
 * Formats a BDT amount with South Asian digit grouping (`৳ 1,50,000`) and
 * Bengali numerals (`৳ ১,৫০,০০০`) when `locale === 'bn'`.
 */
export function formatBdt(
  amount: number | string | null | undefined,
  options: FormatBdtOptions = {}
): string {
  const { locale = 'en', showDecimals = false } = options;
  const numeric = typeof amount === 'string' ? Number(amount) : Number(amount ?? 0);
  const safeValue = Number.isFinite(numeric) ? numeric : 0;

  const isNegative = safeValue < 0;
  const absValue = Math.abs(safeValue);
  const rounded = Math.round(absValue * 100) / 100;

  const [intPartRaw, decPartRaw] = rounded.toFixed(2).split('.');
  const intGrouped = groupSouthAsianDigits(intPartRaw ?? '0');

  let formattedNumber = intGrouped;
  if (showDecimals || (decPartRaw && decPartRaw !== '00')) {
    formattedNumber = `${intGrouped}.${decPartRaw ?? '00'}`;
  }

  const localized = locale === 'bn' ? toBengaliDigits(formattedNumber) : formattedNumber;
  return `${isNegative ? '-' : ''}৳ ${localized}`;
}

export function formatBdtRange(
  minAmount: number | string,
  maxAmount: number | string,
  options: FormatBdtOptions = {}
): string {
  const minNum = Number(minAmount);
  const maxNum = Number(maxAmount);
  if (Number.isFinite(minNum) && Number.isFinite(maxNum) && minNum === maxNum) {
    return formatBdt(minNum, options);
  }
  return `${formatBdt(minAmount, options)} – ${formatBdt(maxAmount, options)}`;
}

export type CalculatedMilestoneType = 'advance' | 'milestone' | 'final';

export interface CalculatedMilestone {
  sequenceOrder: 1 | 2 | 3;
  milestoneType: CalculatedMilestoneType;
  title: string;
  percentage: 30 | 40;
  grossAmount: number;
  commissionRatePct: number;
  commissionAmount: number;
  netPayoutAmount: number;
  dueDate: string;
}

export interface CalculateMilestoneScheduleInput {
  totalAmount: number;
  commissionRatePct: number;
  eventDate: string;
  eventEndDate?: string | null;
  awardDate?: string;
  now?: Date;
}

function paisaToBdt(paisa: bigint): number {
  return Number(paisa) / 100;
}

function roundHalfUpPaisaPercent(amountPaisa: bigint, pct: 30n | 40n): bigint {
  return (amountPaisa * pct + 50n) / 100n;
}

function roundHalfUpCommissionPaisa(
  grossPaisa: bigint,
  rateBps: bigint
): bigint {
  return (grossPaisa * rateBps + 5000n) / 10000n;
}

/**
 * Computes the canonical 30% / 40% / 30% Track 1/2 milestone schedule matching
 * PostgreSQL `calculate_milestone_schedule()` (D3): integer-paisa half-up
 * rounding with milestone 3 absorbing any remainder so totals match exactly.
 */
export function calculateMilestoneSchedule(
  input: CalculateMilestoneScheduleInput
): CalculatedMilestone[] {
  const { totalAmount, commissionRatePct, eventDate, eventEndDate, awardDate, now } =
    input;

  if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
    throw new Error('totalAmount must be greater than 0');
  }
  if (
    !Number.isFinite(commissionRatePct) ||
    commissionRatePct < 0 ||
    commissionRatePct > 100
  ) {
    throw new Error('commissionRatePct must be between 0 and 100');
  }
  if (!isValidIsoDateString(eventDate)) {
    throw new Error(`Invalid eventDate: ${eventDate}`);
  }
  if (eventEndDate && !isValidIsoDateString(eventEndDate)) {
    throw new Error(`Invalid eventEndDate: ${eventEndDate}`);
  }

  const today = awardDate ?? getTodayInDhaka(now);
  if (!isValidIsoDateString(today)) {
    throw new Error(`Invalid awardDate: ${today}`);
  }

  const totalPaisa = BigInt(Math.round(totalAmount * 100));
  if (totalPaisa <= 0n) {
    throw new Error('totalAmount must round to at least 0.01 BDT');
  }

  const rateBps = BigInt(Math.round(commissionRatePct * 100));
  const normalizedRatePct = Number(rateBps) / 100;

  const gross1Paisa = roundHalfUpPaisaPercent(totalPaisa, 30n);
  const gross2Paisa = roundHalfUpPaisaPercent(totalPaisa, 40n);
  const gross3Paisa = totalPaisa - gross1Paisa - gross2Paisa;

  const comm1Paisa = roundHalfUpCommissionPaisa(gross1Paisa, rateBps);
  const comm2Paisa = roundHalfUpCommissionPaisa(gross2Paisa, rateBps);
  const comm3Paisa = roundHalfUpCommissionPaisa(gross3Paisa, rateBps);

  const minus7 = addDaysToDhakaDate(eventDate, -7);
  const minus1 = addDaysToDhakaDate(eventDate, -1);
  const due2 = minus7 > today ? minus7 : minus1 > today ? minus1 : today;
  const due3 =
    eventEndDate && eventEndDate >= eventDate ? eventEndDate : eventDate;

  return [
    {
      sequenceOrder: 1,
      milestoneType: 'advance',
      title: 'Advance (30%)',
      percentage: 30,
      grossAmount: paisaToBdt(gross1Paisa),
      commissionRatePct: normalizedRatePct,
      commissionAmount: paisaToBdt(comm1Paisa),
      netPayoutAmount: paisaToBdt(gross1Paisa - comm1Paisa),
      dueDate: today,
    },
    {
      sequenceOrder: 2,
      milestoneType: 'milestone',
      title: 'Pre-event milestone (40%)',
      percentage: 40,
      grossAmount: paisaToBdt(gross2Paisa),
      commissionRatePct: normalizedRatePct,
      commissionAmount: paisaToBdt(comm2Paisa),
      netPayoutAmount: paisaToBdt(gross2Paisa - comm2Paisa),
      dueDate: due2,
    },
    {
      sequenceOrder: 3,
      milestoneType: 'final',
      title: 'Final payment (30%)',
      percentage: 30,
      grossAmount: paisaToBdt(gross3Paisa),
      commissionRatePct: normalizedRatePct,
      commissionAmount: paisaToBdt(comm3Paisa),
      netPayoutAmount: paisaToBdt(gross3Paisa - comm3Paisa),
      dueDate: due3,
    },
  ];
}

export interface QuotationLineItemAmountInput {
  quantity: number;
  unit_price: number;
}

/**
 * Computes the exact BDT sum over itemized quotation lines using integer-paisa
 * arithmetic matching PostgreSQL `SUM(ROUND(quantity * unit_price, 2))` (D6).
 */
export function calculateLineItemsTotal(
  items: readonly QuotationLineItemAmountInput[]
): number {
  let totalPaisa = 0n;
  for (const item of items) {
    const qty = Number.isInteger(item.quantity) ? item.quantity : 0;
    const unitPricePaisa = Number.isFinite(item.unit_price)
      ? BigInt(Math.round(item.unit_price * 100))
      : 0n;
    if (qty > 0 && unitPricePaisa > 0n) {
      totalPaisa += BigInt(qty) * unitPricePaisa;
    }
  }
  return Number(totalPaisa) / 100;
}

export interface SourcingCostSummary {
  awardTotal: number;
  acceptedVendorTotal: number;
  remainingMargin: number;
  quotedPendingTotal: number;
}

/**
 * Computes company-only event sourcing cost vs Host award total (FR-RFQ-008).
 */
export function calculateSourcingCostSummary(
  awardTotal: number | null | undefined,
  acceptedAmounts: readonly number[],
  pendingQuotedAmounts: readonly number[] = []
): SourcingCostSummary {
  const safeAwardPaisa =
    awardTotal !== null && awardTotal !== undefined && Number.isFinite(awardTotal)
      ? BigInt(Math.round(awardTotal * 100))
      : 0n;

  let acceptedPaisa = 0n;
  for (const amt of acceptedAmounts) {
    if (Number.isFinite(amt) && amt > 0) {
      acceptedPaisa += BigInt(Math.round(amt * 100));
    }
  }

  let pendingPaisa = 0n;
  for (const amt of pendingQuotedAmounts) {
    if (Number.isFinite(amt) && amt > 0) {
      pendingPaisa += BigInt(Math.round(amt * 100));
    }
  }

  return {
    awardTotal: Number(safeAwardPaisa) / 100,
    acceptedVendorTotal: Number(acceptedPaisa) / 100,
    remainingMargin: Number(safeAwardPaisa - acceptedPaisa) / 100,
    quotedPendingTotal: Number(pendingPaisa) / 100,
  };
}
