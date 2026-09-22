import { rateLimit } from 'express-rate-limit';

import { getAuthContext } from './authenticate.js';

export const chatRateLimit = rateLimit({
  windowMs: 10 * 60 * 1_000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (_request, response) => getAuthContext(response).userId,
  message: { status: 'failed', error: { code: 'TOO_MANY_REQUESTS' } },
});
