import { describe, expect, it } from 'vitest';
import bnMessages from '../../messages/bn.json';
import enMessages from '../../messages/en.json';

function collectLeafKeys(
  obj: Record<string, unknown>,
  prefix = ''
): Map<string, unknown> {
  const entries = new Map<string, unknown>();

  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      const nested = collectLeafKeys(
        value as Record<string, unknown>,
        path
      );
      for (const [nestedKey, nestedVal] of nested.entries()) {
        entries.set(nestedKey, nestedVal);
      }
    } else {
      entries.set(path, value);
    }
  }

  return entries;
}

describe('next-intl en.json and bn.json key parity', () => {
  it('has identical key paths and non-empty string values in both locales', () => {
    const enMap = collectLeafKeys(enMessages as Record<string, unknown>);
    const bnMap = collectLeafKeys(bnMessages as Record<string, unknown>);

    const enKeys = Array.from(enMap.keys()).sort();
    const bnKeys = Array.from(bnMap.keys()).sort();

    expect(bnKeys).toEqual(enKeys);

    for (const key of enKeys) {
      const enVal = enMap.get(key);
      const bnVal = bnMap.get(key);
      expect(typeof enVal, `en.${key} must be string`).toBe('string');
      expect(typeof bnVal, `bn.${key} must be string`).toBe('string');
      expect((enVal as string).trim().length, `en.${key} non-empty`).toBeGreaterThan(0);
      expect((bnVal as string).trim().length, `bn.${key} non-empty`).toBeGreaterThan(0);
    }
  });
});
