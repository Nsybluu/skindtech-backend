import { rateLimit } from 'express-rate-limit';

const responseBody = { status: 'failed', error: { code: 'TOO_MANY_REQUESTS' } };

export const credentialRateLimit = rateLimit({
  windowMs: 15 * 60 * 1_000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: responseBody,
});

export const refreshRateLimit = rateLimit({
  windowMs: 15 * 60 * 1_000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: responseBody,
});

/** "Forgot password" and "reset": few tries per address and window, since a code is 6 digits. */
export const passwordResetRateLimit = rateLimit({
  windowMs: 15 * 60 * 1_000,
  limit: 8,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: responseBody,
});
