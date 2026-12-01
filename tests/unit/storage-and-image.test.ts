import { describe, expect, it } from 'vitest';
import {
  computeScaledDimensions,
  formatBytes,
  isSupportedSourceImageMime,
  validateCompressedImageSize,
} from '@/lib/utils/image-webp';
import {
  AVATARS_MAX_BYTES,
  extractOwnedPublicStorageObject,
  isOwnedPublicStorageUrl,
  isOwnedStorageObjectPath,
  parseSafeStorageObjectPath,
  PORTFOLIO_MAX_BYTES,
  validateVerificationFileMetadata,
  VERIFICATION_DOC_MAX_BYTES,
} from '@/lib/utils/storage-safety';

const SUPABASE_URL = 'https://exampleproj.supabase.co';
const USER_A = '00000000-0000-4000-8000-0000000000aa';
const USER_B = '00000000-0000-4000-8000-0000000000bb';

describe('Storage URL and object path ownership safety (Decision D7)', () => {
  it('accepts valid public storage URLs inside caller folder and allowed bucket', () => {
    const validAvatar = `${SUPABASE_URL}/storage/v1/object/public/avatars/${USER_A}/avatar-123.webp`;
    const parsed = extractOwnedPublicStorageObject(validAvatar, {
      supabaseUrl: SUPABASE_URL,
      allowedBuckets: ['avatars'],
      userId: USER_A,
    });

    expect(parsed).toEqual({
      bucket: 'avatars',
      objectPath: `${USER_A}/avatar-123.webp`,
      canonicalUrl: validAvatar,
    });
  });

  it('rejects external URLs, other user folders, disallowed buckets, query params, and traversal', () => {
    // External attacker origin
    expect(
      isOwnedPublicStorageUrl(
        `https://evil.example.com/storage/v1/object/public/avatars/${USER_A}/avatar.webp`,
        {
          supabaseUrl: SUPABASE_URL,
          allowedBuckets: ['avatars'],
          userId: USER_A,
        }
      )
    ).toBe(false);

    // Other user's folder (USER_B when saving as USER_A)
    expect(
      isOwnedPublicStorageUrl(
        `${SUPABASE_URL}/storage/v1/object/public/avatars/${USER_B}/avatar.webp`,
        {
          supabaseUrl: SUPABASE_URL,
          allowedBuckets: ['avatars'],
          userId: USER_A,
        }
      )
    ).toBe(false);

    // Wrong bucket (verification-docs is private, never public URL)
    expect(
      isOwnedPublicStorageUrl(
        `${SUPABASE_URL}/storage/v1/object/public/verification-docs/${USER_A}/nid.webp`,
        {
          supabaseUrl: SUPABASE_URL,
          allowedBuckets: ['avatars', 'portfolio-media'],
          userId: USER_A,
        }
      )
    ).toBe(false);

    // Query parameter or encoded traversal attempt
    expect(
      isOwnedPublicStorageUrl(
        `${SUPABASE_URL}/storage/v1/object/public/avatars/${USER_A}/avatar.webp?track=1`,
        {
          supabaseUrl: SUPABASE_URL,
          allowedBuckets: ['avatars'],
          userId: USER_A,
        }
      )
    ).toBe(false);

    expect(
      isOwnedPublicStorageUrl(
        `${SUPABASE_URL}/storage/v1/object/public/avatars/${USER_A}/..%2f${USER_B}/avatar.webp`,
        {
          supabaseUrl: SUPABASE_URL,
          allowedBuckets: ['avatars'],
          userId: USER_A,
        }
      )
    ).toBe(false);
  });

  it('validates private verification-docs object paths strictly per user folder', () => {
    expect(isOwnedStorageObjectPath(`${USER_A}/nid_front-abc.pdf`, USER_A)).toBe(
      true
    );
    expect(isOwnedStorageObjectPath(`${USER_B}/nid_front-abc.pdf`, USER_A)).toBe(
      false
    );
    expect(parseSafeStorageObjectPath(`${USER_A}/../${USER_B}/nid.pdf`)).toBeNull();
    expect(parseSafeStorageObjectPath(`/${USER_A}/nid.pdf`)).toBeNull();
    expect(parseSafeStorageObjectPath(`${USER_A}\\nid.pdf`)).toBeNull();
    expect(parseSafeStorageObjectPath(`${USER_A}/nested/nid.pdf`)).toBeNull();
  });
});

describe('KYC verification file metadata validator (5 MB & MIME)', () => {
  it('accepts PDF, WebP, JPEG, PNG up to 5 MB', () => {
    expect(
      validateVerificationFileMetadata({
        sizeBytes: VERIFICATION_DOC_MAX_BYTES,
        mimeType: 'application/pdf',
      })
    ).toEqual({
      valid: true,
      sizeBytes: VERIFICATION_DOC_MAX_BYTES,
      mimeType: 'application/pdf',
    });

    expect(
      validateVerificationFileMetadata({
        sizeBytes: 250_000,
        mimeType: 'image/webp',
      }).valid
    ).toBe(true);
  });

  it('rejects files exceeding 5 MB, zero-byte files, and unsafe MIME types', () => {
    expect(
      validateVerificationFileMetadata({
        sizeBytes: VERIFICATION_DOC_MAX_BYTES + 1,
        mimeType: 'application/pdf',
      })
    ).toEqual({
      valid: false,
      reason: 'FILE_TOO_LARGE',
    });

    expect(
      validateVerificationFileMetadata({
        sizeBytes: 0,
        mimeType: 'image/jpeg',
      })
    ).toEqual({
      valid: false,
      reason: 'INVALID_SIZE',
    });

    expect(
      validateVerificationFileMetadata({
        sizeBytes: 100_000,
        mimeType: 'image/svg+xml',
      })
    ).toEqual({
      valid: false,
      reason: 'INVALID_MIME_TYPE',
    });
  });
});

describe('WebP image sizing & bucket cap helpers (Decision D8)', () => {
  it('scales widths > 1600px proportionally without upscaling smaller images', () => {
    expect(computeScaledDimensions(3200, 2400, 1600)).toEqual({
      width: 1600,
      height: 1200,
    });
    expect(computeScaledDimensions(1200, 900, 1600)).toEqual({
      width: 1200,
      height: 900,
    });
  });

  it('enforces avatars (1 MB) and portfolio-media (2 MB) byte caps', () => {
    expect(validateCompressedImageSize(AVATARS_MAX_BYTES, AVATARS_MAX_BYTES)).toBe(
      true
    );
    expect(
      validateCompressedImageSize(AVATARS_MAX_BYTES + 1, AVATARS_MAX_BYTES)
    ).toBe(false);
    expect(
      validateCompressedImageSize(PORTFOLIO_MAX_BYTES, PORTFOLIO_MAX_BYTES)
    ).toBe(true);
    expect(
      validateCompressedImageSize(PORTFOLIO_MAX_BYTES + 1, PORTFOLIO_MAX_BYTES)
    ).toBe(false);

    expect(isSupportedSourceImageMime('image/jpeg')).toBe(true);
    expect(isSupportedSourceImageMime('image/png')).toBe(true);
    expect(isSupportedSourceImageMime('image/webp')).toBe(true);
    expect(isSupportedSourceImageMime('application/pdf')).toBe(false);
    expect(formatBytes(204_800)).toBe('200.0 KB');
  });
});
