import { describe, expect, it } from 'vitest';
import { computeQuotaMeterState } from '@/components/shared/QuotaUsageMeter';
import {
  EVENT_ATTACHMENT_MAX_BYTES,
  EVENT_ATTACHMENT_MAX_COUNT,
  isOwnedEventAttachmentPath,
  parseEventAttachmentPath,
  validateEventAttachmentRules,
} from '@/lib/utils/storage-safety';

const HOST_A = '00000000-0000-4000-8000-0000000000aa';
const HOST_B = '00000000-0000-4000-8000-0000000000bb';
const EVENT_1 = '11111111-1111-4111-8111-111111111111';
const EVENT_2 = '22222222-2222-4222-8222-222222222222';

describe('Event attachment rules helper (count, path prefix, MIME, size)', () => {
  it('accepts strict {hostId}/{eventId}/{fileName} paths and rejects traversal/mismatch', () => {
    const validPath = `${HOST_A}/${EVENT_1}/moodboard-1.webp`;
    expect(parseEventAttachmentPath(validPath)).toEqual({
      hostId: HOST_A,
      eventId: EVENT_1,
      fileName: 'moodboard-1.webp',
      normalizedPath: validPath,
    });
    expect(isOwnedEventAttachmentPath(validPath, HOST_A, EVENT_1)).toBe(true);
    expect(isOwnedEventAttachmentPath(validPath, HOST_B, EVENT_1)).toBe(false);
    expect(isOwnedEventAttachmentPath(validPath, HOST_A, EVENT_2)).toBe(false);

    expect(parseEventAttachmentPath(`${HOST_A}/file.webp`)).toBeNull();
    expect(
      parseEventAttachmentPath(`${HOST_A}/${EVENT_1}/../${EVENT_2}/file.webp`)
    ).toBeNull();
    expect(
      parseEventAttachmentPath(`${HOST_A}/${EVENT_1}/nested/file.webp`)
    ).toBeNull();
  });

  it('enforces max 5 count, 5 MB limit, and allowed MIME types', () => {
    const validPath = `${HOST_A}/${EVENT_1}/floorplan.pdf`;

    expect(
      validateEventAttachmentRules({
        currentCount: 4,
        filePath: validPath,
        hostId: HOST_A,
        eventId: EVENT_1,
        sizeBytes: EVENT_ATTACHMENT_MAX_BYTES,
        mimeType: 'application/pdf',
      }).valid
    ).toBe(true);

    // 6th attachment (currentCount = 5) rejected
    expect(
      validateEventAttachmentRules({
        currentCount: EVENT_ATTACHMENT_MAX_COUNT,
        filePath: validPath,
        hostId: HOST_A,
        eventId: EVENT_1,
        sizeBytes: 100_000,
        mimeType: 'image/webp',
      })
    ).toEqual({ valid: false, reason: 'MAX_COUNT_EXCEEDED' });

    // Oversize rejected
    expect(
      validateEventAttachmentRules({
        currentCount: 0,
        filePath: validPath,
        hostId: HOST_A,
        eventId: EVENT_1,
        sizeBytes: EVENT_ATTACHMENT_MAX_BYTES + 1,
        mimeType: 'application/pdf',
      })
    ).toEqual({ valid: false, reason: 'FILE_TOO_LARGE' });

    // Unsafe MIME rejected
    expect(
      validateEventAttachmentRules({
        currentCount: 0,
        filePath: validPath,
        hostId: HOST_A,
        eventId: EVENT_1,
        sizeBytes: 100_000,
        mimeType: 'text/html',
      })
    ).toEqual({ valid: false, reason: 'INVALID_MIME_TYPE' });

    // Wrong event path prefix rejected
    expect(
      validateEventAttachmentRules({
        currentCount: 0,
        filePath: `${HOST_A}/${EVENT_2}/floorplan.pdf`,
        hostId: HOST_A,
        eventId: EVENT_1,
        sizeBytes: 100_000,
        mimeType: 'application/pdf',
      })
    ).toEqual({ valid: false, reason: 'INVALID_PATH' });
  });
});

describe('QuotaUsageMeter state calculation', () => {
  it('computes remaining slots, percentages, and warning/exceeded levels', () => {
    expect(computeQuotaMeterState(0, 2)).toEqual({
      used: 0,
      limit: 2,
      isUnlimited: false,
      isExhausted: false,
      remaining: 2,
      percent: 0,
      statusLevel: 'ok',
    });

    expect(computeQuotaMeterState(1, 2)).toEqual({
      used: 1,
      limit: 2,
      isUnlimited: false,
      isExhausted: false,
      remaining: 1,
      percent: 50,
      statusLevel: 'warning',
    });

    expect(computeQuotaMeterState(2, 2)).toEqual({
      used: 2,
      limit: 2,
      isUnlimited: false,
      isExhausted: true,
      remaining: 0,
      percent: 100,
      statusLevel: 'exceeded',
    });

    expect(computeQuotaMeterState(5, null)).toEqual({
      used: 5,
      limit: null,
      isUnlimited: true,
      isExhausted: false,
      remaining: null,
      percent: 0,
      statusLevel: 'ok',
    });
  });
});
