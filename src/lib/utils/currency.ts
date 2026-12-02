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
