import { IMAGE_ALLOWED_MIME_TYPES } from '@/lib/utils/storage-safety';

export const MAX_IMAGE_WIDTH_PX = 1600;
export const DEFAULT_WEBP_QUALITY = 0.82;
export const FALLBACK_WEBP_QUALITY = 0.68;

export function computeScaledDimensions(
  sourceWidth: number,
  sourceHeight: number,
  maxWidth = MAX_IMAGE_WIDTH_PX
): { width: number; height: number } {
  if (
    !Number.isFinite(sourceWidth) ||
    !Number.isFinite(sourceHeight) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0
  ) {
    throw new Error('Invalid image dimensions');
  }

  if (sourceWidth <= maxWidth) {
    return {
      width: Math.round(sourceWidth),
      height: Math.round(sourceHeight),
    };
  }

  const ratio = maxWidth / sourceWidth;
  return {
    width: Math.round(maxWidth),
    height: Math.max(1, Math.round(sourceHeight * ratio)),
  };
}

export function validateCompressedImageSize(
  sizeBytes: number,
  maxBytes: number
): boolean {
  return (
    Number.isFinite(sizeBytes) &&
    Number.isFinite(maxBytes) &&
    sizeBytes > 0 &&
    sizeBytes <= maxBytes
  );
}

export function isSupportedSourceImageMime(mimeType: string): boolean {
  return (IMAGE_ALLOWED_MIME_TYPES as readonly string[]).includes(mimeType);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '0 KB';
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1_048_576) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / 1_048_576).toFixed(2)} MB`;
}

export interface WebPCompressionOptions {
  maxBytes: number;
  maxWidth?: number;
  quality?: number;
}

export interface WebPCompressionResult {
  blob: Blob;
  file: File;
  width: number;
  height: number;
  originalBytes: number;
  compressedBytes: number;
}

export type WebPCompressionErrorCode =
  | 'UNSUPPORTED_TYPE'
  | 'DECODE_FAILED'
  | 'ENCODE_FAILED'
  | 'EXCEEDS_MAX_BYTES';

export class WebPCompressionError extends Error {
  readonly code: WebPCompressionErrorCode;
  readonly resultingBytes?: number;

  constructor(
    code: WebPCompressionErrorCode,
    message: string,
    resultingBytes?: number
  ) {
    super(message);
    this.name = 'WebPCompressionError';
    this.code = code;
    this.resultingBytes = resultingBytes;
  }
}

function encodeCanvasToWebP(
  canvas: HTMLCanvasElement,
  quality: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob || blob.type !== 'image/webp') {
          reject(
            new WebPCompressionError(
              'ENCODE_FAILED',
              'Browser failed to encode WebP image'
            )
          );
          return;
        }
        resolve(blob);
      },
      'image/webp',
      quality
    );
  });
}

async function decodeImageElement(file: File): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fall through to HTMLImageElement loader
    }
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new window.Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth,
        height: img.naturalHeight,
        cleanup: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(
        new WebPCompressionError(
          'DECODE_FAILED',
          'Could not decode selected image file'
        )
      );
    };
    img.src = objectUrl;
  });
}

/**
 * Browser Canvas helper (Decision D8 — zero external dependencies):
 * Resizes image to max 1600px width preserving aspect ratio, encodes as WebP,
 * retries once at lower quality if needed, and rejects if still above bucket limit.
 */
export async function compressImageToWebP(
  inputFile: File,
  options: WebPCompressionOptions
): Promise<WebPCompressionResult> {
  if (!isSupportedSourceImageMime(inputFile.type)) {
    throw new WebPCompressionError(
      'UNSUPPORTED_TYPE',
      'Only JPEG, PNG, or WebP images are supported'
    );
  }

  const decoded = await decodeImageElement(inputFile);

  try {
    const { width, height } = computeScaledDimensions(
      decoded.width,
      decoded.height,
      options.maxWidth ?? MAX_IMAGE_WIDTH_PX
    );

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new WebPCompressionError(
        'ENCODE_FAILED',
        'Canvas 2D context is unavailable'
      );
    }

    ctx.drawImage(decoded.source, 0, 0, width, height);

    const primaryQuality = options.quality ?? DEFAULT_WEBP_QUALITY;
    let blob = await encodeCanvasToWebP(canvas, primaryQuality);

    if (
      !validateCompressedImageSize(blob.size, options.maxBytes) &&
      primaryQuality > FALLBACK_WEBP_QUALITY
    ) {
      blob = await encodeCanvasToWebP(canvas, FALLBACK_WEBP_QUALITY);
    }

    if (!validateCompressedImageSize(blob.size, options.maxBytes)) {
      throw new WebPCompressionError(
        'EXCEEDS_MAX_BYTES',
        'Compressed WebP image still exceeds bucket size limit',
        blob.size
      );
    }

    const baseName =
      inputFile.name
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-zA-Z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || 'image';

    const webpFile = new File([blob], `${baseName}.webp`, {
      type: 'image/webp',
      lastModified: Date.now(),
    });

    return {
      blob,
      file: webpFile,
      width,
      height,
      originalBytes: inputFile.size,
      compressedBytes: blob.size,
    };
  } finally {
    decoded.cleanup();
  }
}
