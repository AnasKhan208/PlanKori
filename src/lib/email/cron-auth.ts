import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Constant-time Bearer token comparison for internal/cron endpoints.
 * Hashes both values with SHA-256 so comparison never leaks secret length.
 */
export function verifyBearerSecret(
  authorizationHeader: string | null | undefined,
  expectedSecret: string | undefined
): boolean {
  if (!authorizationHeader || !expectedSecret || !expectedSecret.trim()) {
    return false;
  }

  const trimmedExpected = expectedSecret.trim();
  const prefix = 'Bearer ';
  if (!authorizationHeader.startsWith(prefix)) {
    return false;
  }

  const token = authorizationHeader.slice(prefix.length).trim();
  if (!token) {
    return false;
  }

  const tokenDigest = createHash('sha256').update(token).digest();
  const expectedDigest = createHash('sha256').update(trimmedExpected).digest();

  return timingSafeEqual(tokenDigest, expectedDigest);
}
