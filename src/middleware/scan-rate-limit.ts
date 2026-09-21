import { rateLimit } from 'express-rate-limit';

import { getAuthContext } from './authenticate.js';

const responseBody = { status: 'failed', error: { code: 'TOO_MANY_REQUESTS' } };

export const scanRateLimit = rateLimit({
  windowMs: 10 * 60 * 1_000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (_request, response) => getAuthContext(response).userId,
  message: responseBody,
});
