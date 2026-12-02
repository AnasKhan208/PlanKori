import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import vectors from '../fixtures/contact-redaction-vectors.json';
import {
  CONTACT_REDACTION_PLACEHOLDER,
  normalizeBengaliDigits,
  redactContactInfo,
  redactJsonStrings,
} from '@/lib/utils/sanitize';

interface RedactionVector {
  name: string;
  input: string;
  expected: string;
  expectRedacted: boolean;
}

describe('pre-award contact redaction (sanitize.ts + shared SQL fixture)', () => {
  it('matches every vector in contact-redaction-vectors.json', () => {
    for (const vec of vectors as RedactionVector[]) {
      const result = redactContactInfo(vec.input);
      expect(result.sanitized, `Vector "${vec.name}" sanitized output`).toBe(
        vec.expected
      );
      expect(
        result.wasRedacted,
        `Vector "${vec.name}" wasRedacted flag`
      ).toBe(vec.expectRedacted);
    }
  });

  it('embeds the exact same JSON fixture inside docs/sql/tests/s4-verify.sql so SQL and TS cannot drift', () => {
    const sqlPath = path.resolve(
      __dirname,
      '../../docs/sql/tests/s4-verify.sql'
    );
    const sqlContent = fs.readFileSync(sqlPath, 'utf8');
    const match = sqlContent.match(
      /v_vectors_json := \$VECTORS\$([\s\S]*?)\$VECTORS\$::jsonb;/
    );
    expect(match, 's4-verify.sql must contain v_vectors_json block').not.toBeNull();
    const sqlVectors = JSON.parse(match![1]!) as RedactionVector[];
    expect(sqlVectors).toEqual(vectors);
  });

  it('recursively redacts strings inside JSON arrays and objects while leaving numbers/nulls untouched', () => {
    const payload = {
      packageDetails: [
        {
          title: 'Stage Decor 01711223344',
          description: 'Email us at ops@utsab.bd or call ০১৮১৯১২৩৪৫৬',
          quantity: 2,
          unit_price: 150000,
        },
      ],
      proposedTimeline: [
        {
          title: 'Kickoff on https://wa.me/8801711223344',
          due_date: '2027-01-15',
          notes: 'Budget stays ৳ 12,50,000 for 450 guests',
        },
      ],
    };

    const { sanitized, wasRedacted } = redactJsonStrings(payload);
    expect(wasRedacted).toBe(true);
    expect(sanitized.packageDetails[0]?.title).toBe(
      `Stage Decor ${CONTACT_REDACTION_PLACEHOLDER}`
    );
    expect(sanitized.packageDetails[0]?.description).toBe(
      `Email us at ${CONTACT_REDACTION_PLACEHOLDER} or call ${CONTACT_REDACTION_PLACEHOLDER}`
    );
    expect(sanitized.packageDetails[0]?.quantity).toBe(2);
    expect(sanitized.packageDetails[0]?.unit_price).toBe(150000);
    expect(sanitized.proposedTimeline[0]?.title).toBe(
      `Kickoff on ${CONTACT_REDACTION_PLACEHOLDER}`
    );
    expect(sanitized.proposedTimeline[0]?.due_date).toBe('2027-01-15');
    expect(sanitized.proposedTimeline[0]?.notes).toBe(
      'Budget stays ৳ 12,50,000 for 450 guests'
    );
  });

  it('converts Bengali digits ০-৯ to ASCII digits accurately', () => {
    expect(normalizeBengaliDigits('০১৭১১-২২৩৩৪৪ এবং ১২,৫০,০০০')).toBe(
      '01711-223344 এবং 12,50,000'
    );
  });
});
