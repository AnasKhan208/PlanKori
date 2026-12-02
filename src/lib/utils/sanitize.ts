export const CONTACT_REDACTION_PLACEHOLDER =
  '[Contact shared automatically after booking/award]';

const BENGALI_TO_ASCII_DIGIT_MAP: Readonly<Record<string, string>> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

const MESSENGER_LINK_PATTERN =
  /(^|[^a-zA-Z0-9])((?:https?:\/\/)?(?:www\.)?(?:wa\.me|t\.me)\/[^ \t\r\n<>()\[\]"',;]*[^ \t\r\n<>()\[\]"',;.!?])/gi;

const EMAIL_PATTERN =
  /(^|[^a-zA-Z0-9._%+-])([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})(?![a-zA-Z0-9])/gi;

const BD_MOBILE_PATTERN =
  /(^|[^0-9০-৯+])((?:\+?[8৮]{2}[ \t\r\n\-]?[0০][ \t\r\n\-]?|[0০])[1১][3-9৩-৯](?:[ \t\r\n\-]?[0-9০-৯]){8})(?![0-9০-৯])/g;

/**
 * Converts Bengali digits (`০-৯`) to ASCII digits (`0-9`).
 */
export function normalizeBengaliDigits(input: string): string {
  return input.replace(
    /[০-৯]/g,
    (digit) => BENGALI_TO_ASCII_DIGIT_MAP[digit] ?? digit
  );
}

function replaceRepeated(
  input: string,
  pattern: RegExp,
  replacement: string
): string {
  let current = input;
  for (let pass = 0; pass < 4; pass += 1) {
    const next = current.replace(pattern, replacement);
    if (next === current) {
      return next;
    }
    current = next;
  }
  return current;
}

/**
 * Mirrors PostgreSQL `public.redact_contact_info(text)` for client preview.
 * Database functions remain authoritative on write.
 */
export function redactContactInfo(input: string): {
  sanitized: string;
  wasRedacted: boolean;
} {
  if (!input) {
    return { sanitized: input, wasRedacted: false };
  }

  let result = input;
  result = replaceRepeated(
    result,
    MESSENGER_LINK_PATTERN,
    `$1${CONTACT_REDACTION_PLACEHOLDER}`
  );
  result = replaceRepeated(
    result,
    EMAIL_PATTERN,
    `$1${CONTACT_REDACTION_PLACEHOLDER}`
  );
  result = replaceRepeated(
    result,
    BD_MOBILE_PATTERN,
    `$1${CONTACT_REDACTION_PLACEHOLDER}`
  );

  return {
    sanitized: result,
    wasRedacted: result !== input,
  };
}

/**
 * Recursively applies `redactContactInfo` to all string values inside a JSON-safe
 * object or array, mirroring PostgreSQL `public.redact_jsonb_strings(jsonb)`.
 */
export function redactJsonStrings<T>(value: T): {
  sanitized: T;
  wasRedacted: boolean;
} {
  let anyRedacted = false;

  function visit(node: unknown): unknown {
    if (typeof node === 'string') {
      const { sanitized, wasRedacted } = redactContactInfo(node);
      if (wasRedacted) {
        anyRedacted = true;
      }
      return sanitized;
    }
    if (Array.isArray(node)) {
      return node.map((item) => visit(item));
    }
    if (node !== null && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node)) {
        out[k] = visit(v);
      }
      return out;
    }
    return node;
  }

  const sanitized = visit(value) as T;
  return { sanitized, wasRedacted: anyRedacted };
}
