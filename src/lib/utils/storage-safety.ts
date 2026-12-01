export const AVATARS_MAX_BYTES = 1_048_576; // 1 MB
export const PORTFOLIO_MAX_BYTES = 2_097_152; // 2 MB
export const VERIFICATION_DOC_MAX_BYTES = 5_242_880; // 5 MB

export const S2_PUBLIC_IMAGE_BUCKETS = ['avatars', 'portfolio-media'] as const;
export type S2PublicImageBucket = (typeof S2_PUBLIC_IMAGE_BUCKETS)[number];

export const S2_PRIVATE_DOC_BUCKETS = ['verification-docs'] as const;
export type S2PrivateDocBucket = (typeof S2_PRIVATE_DOC_BUCKETS)[number];

export const IMAGE_ALLOWED_MIME_TYPES = [
  'image/webp',
  'image/jpeg',
  'image/png',
] as const;
export type AllowedImageMimeType = (typeof IMAGE_ALLOWED_MIME_TYPES)[number];

export const VERIFICATION_DOC_ALLOWED_MIME_TYPES = [
  'image/webp',
  'image/jpeg',
  'image/png',
  'application/pdf',
] as const;
export type AllowedVerificationDocMimeType =
  (typeof VERIFICATION_DOC_ALLOWED_MIME_TYPES)[number];

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_FILENAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,140}$/;

function isSafeSingleFileName(fileName: string): boolean {
  if (!SAFE_FILENAME_REGEX.test(fileName)) {
    return false;
  }
  if (fileName.includes('..') || fileName.endsWith('.')) {
    return false;
  }
  return true;
}

/**
 * Validates that a storage object path is strictly `{ownerUserId}/{safeFileName}`
 * with zero traversal, backslashes, or percent-encoding tricks (Decision D7).
 */
export function parseSafeStorageObjectPath(
  filePath: string
): { ownerId: string; fileName: string; normalizedPath: string } | null {
  if (!filePath || typeof filePath !== 'string') {
    return null;
  }

  const trimmed = filePath.trim();
  if (
    !trimmed ||
    trimmed !== filePath ||
    trimmed.startsWith('/') ||
    trimmed.endsWith('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('%') ||
    /[\x00-\x1f\x7f]/.test(trimmed)
  ) {
    return null;
  }

  const segments = trimmed.split('/');
  if (segments.length !== 2) {
    return null;
  }

  const [ownerId, fileName] = segments;
  if (!ownerId || !fileName) {
    return null;
  }

  if (!UUID_REGEX.test(ownerId) || !isSafeSingleFileName(fileName)) {
    return null;
  }

  return {
    ownerId: ownerId.toLowerCase(),
    fileName,
    normalizedPath: `${ownerId.toLowerCase()}/${fileName}`,
  };
}

export function isOwnedStorageObjectPath(
  filePath: string,
  userId: string
): boolean {
  if (!UUID_REGEX.test(userId)) {
    return false;
  }
  const parsed = parseSafeStorageObjectPath(filePath);
  if (!parsed) {
    return false;
  }
  return parsed.ownerId === userId.toLowerCase();
}

export interface OwnedPublicStorageValidationOptions {
  supabaseUrl: string;
  allowedBuckets: readonly S2PublicImageBucket[];
  userId: string;
}

export interface ParsedOwnedPublicStorageObject {
  bucket: S2PublicImageBucket;
  objectPath: string;
  canonicalUrl: string;
}

/**
 * Validates that a public media URL (`avatar_url`, `logo_url`, `cover_url`,
 * `portfolio_images[]`) points strictly into OUR Supabase project's public bucket
 * (`avatars` or `portfolio-media`) and inside `{userId}/` (Decision D7).
 */
export function extractOwnedPublicStorageObject(
  candidateUrl: string,
  options: OwnedPublicStorageValidationOptions
): ParsedOwnedPublicStorageObject | null {
  if (!candidateUrl || typeof candidateUrl !== 'string') {
    return null;
  }

  const trimmed = candidateUrl.trim();
  if (
    !trimmed ||
    trimmed.includes('\\') ||
    trimmed.includes('%') ||
    /[\x00-\x1f\x7f]/.test(trimmed)
  ) {
    return null;
  }

  if (!UUID_REGEX.test(options.userId)) {
    return null;
  }

  let baseOrigin: string;
  let parsedUrl: URL;
  try {
    const base = new URL(options.supabaseUrl);
    baseOrigin = base.origin;
    parsedUrl = new URL(trimmed);
  } catch {
    return null;
  }

  if (
    parsedUrl.origin !== baseOrigin ||
    parsedUrl.search !== '' ||
    parsedUrl.hash !== '' ||
    parsedUrl.username !== '' ||
    parsedUrl.password !== ''
  ) {
    return null;
  }

  // Expected exact pathname: /storage/v1/object/public/<bucket>/<userId>/<fileName>
  const prefix = '/storage/v1/object/public/';
  if (!parsedUrl.pathname.startsWith(prefix)) {
    return null;
  }

  const remainder = parsedUrl.pathname.slice(prefix.length);
  const parts = remainder.split('/');
  if (parts.length !== 3) {
    return null;
  }

  const [bucketRaw, folderUserId, fileName] = parts;
  if (!bucketRaw || !folderUserId || !fileName) {
    return null;
  }

  const matchedBucket = options.allowedBuckets.find((b) => b === bucketRaw);
  if (!matchedBucket) {
    return null;
  }

  if (folderUserId.toLowerCase() !== options.userId.toLowerCase()) {
    return null;
  }

  if (!isSafeSingleFileName(fileName)) {
    return null;
  }

  const objectPath = `${options.userId.toLowerCase()}/${fileName}`;
  const canonicalUrl = `${baseOrigin}${prefix}${matchedBucket}/${objectPath}`;

  return {
    bucket: matchedBucket,
    objectPath,
    canonicalUrl,
  };
}

export function isOwnedPublicStorageUrl(
  candidateUrl: string,
  options: OwnedPublicStorageValidationOptions
): boolean {
  return extractOwnedPublicStorageObject(candidateUrl, options) !== null;
}

export function validateVerificationFileMetadata(meta: {
  sizeBytes: unknown;
  mimeType: unknown;
}): {
  valid: boolean;
  reason?: 'INVALID_SIZE' | 'FILE_TOO_LARGE' | 'INVALID_MIME_TYPE';
  sizeBytes?: number;
  mimeType?: AllowedVerificationDocMimeType;
} {
  const numericSize =
    typeof meta.sizeBytes === 'number' ? meta.sizeBytes : Number.NaN;

  if (!Number.isInteger(numericSize) || numericSize <= 0) {
    return { valid: false, reason: 'INVALID_SIZE' };
  }

  if (numericSize > VERIFICATION_DOC_MAX_BYTES) {
    return { valid: false, reason: 'FILE_TOO_LARGE' };
  }

  if (
    typeof meta.mimeType !== 'string' ||
    !(VERIFICATION_DOC_ALLOWED_MIME_TYPES as readonly string[]).includes(
      meta.mimeType
    )
  ) {
    return { valid: false, reason: 'INVALID_MIME_TYPE' };
  }

  return {
    valid: true,
    sizeBytes: numericSize,
    mimeType: meta.mimeType as AllowedVerificationDocMimeType,
  };
}
