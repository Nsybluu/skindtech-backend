import { createHash, timingSafeEqual } from 'node:crypto';

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

export function canViewHealthDetails(
  configuredToken: string | null,
  providedToken: string | undefined,
): boolean {
  if (!configuredToken || !providedToken) return false;
  return timingSafeEqual(digest(configuredToken), digest(providedToken));
}
