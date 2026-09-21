import { Router } from 'express';

import { AppError } from '../errors/app-error.js';
import { getAuthContext, authenticate } from '../middleware/authenticate.js';
import { deleteAccount } from '../services/privacy.service.js';
import { TrainingImageStorageUnavailableError } from '../services/training-image.service.js';
import { parseBody } from '../validation/auth.schemas.js';
import { deleteAccountSchema } from '../validation/privacy.schemas.js';

export const accountRouter = Router();

accountRouter.use(authenticate);

accountRouter.delete('/', async (request, response) => {
  const auth = getAuthContext(response);
  const input = parseBody(deleteAccountSchema, request.body ?? {});
  try {
    await deleteAccount(auth.userId, input.password);
  } catch (error) {
    if (error instanceof TrainingImageStorageUnavailableError) {
      throw new AppError(503, 'STORAGE_UNAVAILABLE');
    }
    throw error;
  }
  response.status(204).end();
});
