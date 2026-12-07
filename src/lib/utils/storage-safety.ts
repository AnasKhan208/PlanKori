export const AVATARS_MAX_BYTES = 1_048_576; // 1 MB
export const PORTFOLIO_MAX_BYTES = 2_097_152; // 2 MB
export const VERIFICATION_DOC_MAX_BYTES = 5_242_880; // 5 MB
export const EVENT_ATTACHMENT_MAX_BYTES = 5_242_880; // 5 MB
export const EVENT_ATTACHMENT_MAX_COUNT = 5;
export const CHAT_ATTACHMENT_MAX_BYTES = 3_145_728; // 3 MB

export const S2_PUBLIC_IMAGE_BUCKETS = ['avatars', 'portfolio-media'] as const;
export type S2PublicImageBucket = (typeof S2_PUBLIC_IMAGE_BUCKETS)[number];

export const S2_PRIVATE_DOC_BUCKETS = ['verification-docs'] as const;
export type S2PrivateDocBucket = (typeof S2_PRIVATE_DOC_BUCKETS)[number];

export const PRIVATE_DOC_BUCKETS = [
  'verification-docs',
  'event-attachments',
] as const;
export type PrivateDocBucket = (typeof PRIVATE_DOC_BUCKETS)[number];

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

export const EVENT_ATTACHMENT_ALLOWED_MIME_TYPES = [
  'image/webp',
  'image/jpeg',
  'image/png',
  'application/pdf',
] as const;
export type AllowedEventAttachmentMimeType =
  (typeof EVENT_ATTACHMENT_ALLOWED_MIME_TYPES)[number];

export const CHAT_ATTACHMENT_ALLOWED_MIME_TYPES = [
  'image/webp',
  'image/jpeg',
  'image/png',
  'application/pdf',
] as const;
export type AllowedChatAttachmentMimeType =
  (typeof CHAT_ATTACHMENT_ALLOWED_MIME_TYPES)[number];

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

/**
 * Validates that an event attachment object path is strictly
 * `{hostId}/{eventId}/{safeFileName}` with zero traversal or encoding tricks (D5/D7).
 */
export function parseEventAttachmentPath(
  filePath: string
): {
  hostId: string;
  eventId: string;
  fileName: string;
  normalizedPath: string;
} | null {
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
  if (segments.length !== 3) {
    return null;
  }

  const [hostId, eventId, fileName] = segments;
  if (!hostId || !eventId || !fileName) {
    return null;
  }

  if (
    !UUID_REGEX.test(hostId) ||
    !UUID_REGEX.test(eventId) ||
    !isSafeSingleFileName(fileName)
  ) {
    return null;
  }

  const lowerHost = hostId.toLowerCase();
  const lowerEvent = eventId.toLowerCase();
  return {
    hostId: lowerHost,
    eventId: lowerEvent,
    fileName,
    normalizedPath: `${lowerHost}/${lowerEvent}/${fileName}`,
  };
}

export function isOwnedEventAttachmentPath(
  filePath: string,
  hostId: string,
  eventId: string
): boolean {
  if (!UUID_REGEX.test(hostId) || !UUID_REGEX.test(eventId)) {
    return false;
  }
  const parsed = parseEventAttachmentPath(filePath);
  if (!parsed) {
    return false;
  }
  return (
    parsed.hostId === hostId.toLowerCase() &&
    parsed.eventId === eventId.toLowerCase()
  );
}

export function validateEventAttachmentMetadata(meta: {
  sizeBytes: unknown;
  mimeType: unknown;
}): {
  valid: boolean;
  reason?: 'INVALID_SIZE' | 'FILE_TOO_LARGE' | 'INVALID_MIME_TYPE';
  sizeBytes?: number;
  mimeType?: AllowedEventAttachmentMimeType;
} {
  return validateVerificationFileMetadata(meta);
}

export function validateEventAttachmentRules(params: {
  currentCount: number;
  filePath: string;
  hostId: string;
  eventId: string;
  sizeBytes: unknown;
  mimeType: unknown;
}): {
  valid: boolean;
  reason?:
    | 'MAX_COUNT_EXCEEDED'
    | 'INVALID_PATH'
    | 'INVALID_SIZE'
    | 'FILE_TOO_LARGE'
    | 'INVALID_MIME_TYPE';
  normalizedPath?: string;
  sizeBytes?: number;
  mimeType?: AllowedEventAttachmentMimeType;
} {
  if (!Number.isInteger(params.currentCount) || params.currentCount < 0) {
    return { valid: false, reason: 'MAX_COUNT_EXCEEDED' };
  }
  if (params.currentCount >= EVENT_ATTACHMENT_MAX_COUNT) {
    return { valid: false, reason: 'MAX_COUNT_EXCEEDED' };
  }
  const parsedPath = parseEventAttachmentPath(params.filePath);
  if (
    !parsedPath ||
    parsedPath.hostId !== params.hostId.toLowerCase() ||
    parsedPath.eventId !== params.eventId.toLowerCase()
  ) {
    return { valid: false, reason: 'INVALID_PATH' };
  }
  const metaCheck = validateEventAttachmentMetadata({
    sizeBytes: params.sizeBytes,
    mimeType: params.mimeType,
  });
  if (!metaCheck.valid || !metaCheck.sizeBytes || !metaCheck.mimeType) {
    return { valid: false, reason: metaCheck.reason ?? 'INVALID_MIME_TYPE' };
  }
  return {
    valid: true,
    normalizedPath: parsedPath.normalizedPath,
    sizeBytes: metaCheck.sizeBytes,
    mimeType: metaCheck.mimeType,
  };
}

export function validatePortfolioImageMetadata(meta: {
  sizeBytes: unknown;
  mimeType: unknown;
}): {
  valid: boolean;
  reason?: 'INVALID_SIZE' | 'FILE_TOO_LARGE' | 'INVALID_MIME_TYPE';
  sizeBytes?: number;
  mimeType?: AllowedImageMimeType;
} {
  const numericSize =
    typeof meta.sizeBytes === 'number' ? meta.sizeBytes : Number.NaN;

  if (!Number.isInteger(numericSize) || numericSize <= 0) {
    return { valid: false, reason: 'INVALID_SIZE' };
  }

  if (numericSize > PORTFOLIO_MAX_BYTES) {
    return { valid: false, reason: 'FILE_TOO_LARGE' };
  }

  if (
    typeof meta.mimeType !== 'string' ||
    !(IMAGE_ALLOWED_MIME_TYPES as readonly string[]).includes(meta.mimeType)
  ) {
    return { valid: false, reason: 'INVALID_MIME_TYPE' };
  }

  return {
    valid: true,
    sizeBytes: numericSize,
    mimeType: meta.mimeType as AllowedImageMimeType,
  };
}

/**
 * Validates that a chat attachment object path is strictly
 * `{conversationId}/{senderId}/{safeFileName}` with zero traversal or encoding tricks (D5/D10).
 */
export function parseChatAttachmentPath(
  filePath: string
): {
  conversationId: string;
  senderId: string;
  fileName: string;
  normalizedPath: string;
} | null {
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
  if (segments.length !== 3) {
    return null;
  }

  const [conversationId, senderId, fileName] = segments;
  if (!conversationId || !senderId || !fileName) {
    return null;
  }

  if (
    !UUID_REGEX.test(conversationId) ||
    !UUID_REGEX.test(senderId) ||
    !isSafeSingleFileName(fileName)
  ) {
    return null;
  }

  const lowerConvo = conversationId.toLowerCase();
  const lowerSender = senderId.toLowerCase();
  return {
    conversationId: lowerConvo,
    senderId: lowerSender,
    fileName,
    normalizedPath: `${lowerConvo}/${lowerSender}/${fileName}`,
  };
}

export function isOwnedChatAttachmentPath(
  filePath: string,
  conversationId: string,
  userId: string
): boolean {
  if (!UUID_REGEX.test(conversationId) || !UUID_REGEX.test(userId)) {
    return false;
  }
  const parsed = parseChatAttachmentPath(filePath);
  if (!parsed) {
    return false;
  }
  return (
    parsed.conversationId === conversationId.toLowerCase() &&
    parsed.senderId === userId.toLowerCase()
  );
}

export function validateChatAttachmentMetadata(meta: {
  sizeBytes: unknown;
  mimeType: unknown;
}): {
  valid: boolean;
  reason?: 'INVALID_SIZE' | 'FILE_TOO_LARGE' | 'INVALID_MIME_TYPE';
  sizeBytes?: number;
  mimeType?: AllowedChatAttachmentMimeType;
} {
  const numericSize =
    typeof meta.sizeBytes === 'number' ? meta.sizeBytes : Number.NaN;

  if (!Number.isInteger(numericSize) || numericSize <= 0) {
    return { valid: false, reason: 'INVALID_SIZE' };
  }

  if (numericSize > CHAT_ATTACHMENT_MAX_BYTES) {
    return { valid: false, reason: 'FILE_TOO_LARGE' };
  }

  if (
    typeof meta.mimeType !== 'string' ||
    !(CHAT_ATTACHMENT_ALLOWED_MIME_TYPES as readonly string[]).includes(
      meta.mimeType
    )
  ) {
    return { valid: false, reason: 'INVALID_MIME_TYPE' };
  }

  return {
    valid: true,
    sizeBytes: numericSize,
    mimeType: meta.mimeType as AllowedChatAttachmentMimeType,
  };
}
