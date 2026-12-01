import { describe, expect, it } from 'vitest';
import {
  BD_DISTRICTS,
  BD_DIVISION_NAMES,
  BD_DIVISIONS,
  getDistrictLabel,
  getDistrictsByDivision,
  getDivisionLabel,
  isValidDistrictForDivision,
  isValidDivision,
} from '@/lib/constants/bd-locations';

describe('Bangladesh divisions and districts integrity', () => {
  it('contains all 8 canonical Bangladesh divisions with English and Bangla names', () => {
    expect(BD_DIVISIONS).toHaveLength(8);
    expect(BD_DIVISIONS.map((d) => d.name_en)).toEqual([
      'Barishal',
      'Chattogram',
      'Dhaka',
      'Khulna',
      'Mymensingh',
      'Rajshahi',
      'Rangpur',
      'Sylhet',
    ]);

    for (const div of BD_DIVISIONS) {
      expect(div.name_en.trim().length).toBeGreaterThan(0);
      expect(div.name_bn.trim().length).toBeGreaterThan(0);
      expect(isValidDivision(div.name_en)).toBe(true);
    }
    expect(isValidDivision('UnknownDivision')).toBe(false);
  });

  it('contains exactly 64 unique districts, each mapped to a single division', () => {
    expect(BD_DISTRICTS).toHaveLength(64);

    const englishNames = new Set<string>();
    const banglaNames = new Set<string>();
    const divisionByDistrict = new Map<string, string>();

    for (const div of BD_DIVISIONS) {
      for (const dist of div.districts) {
        expect(englishNames.has(dist.name_en)).toBe(false);
        englishNames.add(dist.name_en);
        banglaNames.add(dist.name_bn);
        divisionByDistrict.set(dist.name_en, div.name_en);
        expect(dist.name_bn.trim().length).toBeGreaterThan(0);
      }
    }

    expect(englishNames.size).toBe(64);
    expect(banglaNames.size).toBe(64);
    expect(divisionByDistrict.size).toBe(64);

    for (const divName of BD_DIVISION_NAMES) {
      const list = getDistrictsByDivision(divName);
      expect(list.length).toBeGreaterThan(0);
      for (const dist of list) {
        expect(isValidDistrictForDivision(divName, dist.name_en)).toBe(true);
      }
    }
  });

  it('enforces cascading division -> district match and localizes labels', () => {
    expect(isValidDistrictForDivision('Dhaka', 'Gazipur')).toBe(true);
    expect(isValidDistrictForDivision('Dhaka', 'Sylhet')).toBe(false);
    expect(isValidDistrictForDivision('Sylhet', 'Moulvibazar')).toBe(true);
    expect(isValidDistrictForDivision('Chattogram', "Cox's Bazar")).toBe(true);

    expect(getDivisionLabel('Dhaka', 'en')).toBe('Dhaka');
    expect(getDivisionLabel('Dhaka', 'bn')).toBe('ঢাকা');
    expect(getDistrictLabel('Chattogram', 'bn')).toBe('চট্টগ্রাম');
  });
});
