import { Router } from 'express';

import { AppError } from '../errors/app-error.js';
import { getAuthContext, authenticate } from '../middleware/authenticate.js';
import { rateLimit } from 'express-rate-limit';

import { exportAccountData, updateDisplayName } from '../services/account.service.js';
import { deleteAccount } from '../services/privacy.service.js';
import { TrainingImageStorageUnavailableError } from '../services/training-image.service.js';
import { parseBody } from '../validation/auth.schemas.js';
import { updateAccountProfileSchema } from '../validation/account.schemas.js';
import { deleteAccountSchema } from '../validation/privacy.schemas.js';

export const accountRouter = Router();

accountRouter.use(authenticate);

accountRouter.delete('/', async (request, response) => {
  const auth = getAuthContext(response);
  parseBody(deleteAccountSchema, request.body ?? {});
  try {
    await deleteAccount(auth.userId);
  } catch (error) {
    if (error instanceof TrainingImageStorageUnavailableError) {
      throw new AppError(503, 'STORAGE_UNAVAILABLE');
    }
    throw error;
  }
  response.status(204).end();
});

const exportRateLimit = rateLimit({
  windowMs: 10 * 60 * 1_000,
  limit: 3,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (_request, response) => getAuthContext(response).userId,
  message: { status: 'failed', error: { code: 'TOO_MANY_REQUESTS' } },
});

accountRouter.patch('/profile', async (request, response) => {
  const auth = getAuthContext(response);
  const input = parseBody(updateAccountProfileSchema, request.body);
  response.json({ status: 'success', data: { user: await updateDisplayName(auth.userId, input.displayName) } });
});

accountRouter.get('/export', exportRateLimit, async (_request, response) => {
  const auth = getAuthContext(response);
  response.setHeader('cache-control', 'no-store');
  response.json({ status: 'success', data: await exportAccountData(auth.userId) });
});
