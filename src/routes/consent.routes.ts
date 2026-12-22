import { Router } from 'express';

import { getAuthContext, authenticate } from '../middleware/authenticate.js';
import {
  getAiTrainingConsent,
  recordAiTrainingConsent,
} from '../services/consent.service.js';
import { deleteWithdrawnTrainingImages } from '../services/privacy.service.js';
import { parseBody } from '../validation/auth.schemas.js';
import { aiTrainingConsentSchema } from '../validation/profile.schemas.js';

export const consentRouter = Router();

consentRouter.use(authenticate);

consentRouter.get('/ai-training', async (_request, response) => {
  const auth = getAuthContext(response);
  response.json({
    status: 'success',
    data: { granted: await getAiTrainingConsent(auth.userId) },
  });
});

consentRouter.put('/ai-training', async (request, response) => {
  const auth = getAuthContext(response);
  const input = parseBody(aiTrainingConsentSchema, request.body);
  // The decision is saved first and on its own: a storage outage must never keep a withdrawal
  // from counting. Photos that could not be deleted now are retried by the server periodically.
  const granted = await recordAiTrainingConsent(auth.userId, input.granted);
  let storedPhotosDeleted = false;
  if (!granted) {
    try {
      await deleteWithdrawnTrainingImages(auth.userId);
      storedPhotosDeleted = true;
    } catch (error) {
      console.error(
        'Withdrawn training image deletion failed; will retry:',
        error instanceof Error ? error.message : error,
      );
    }
  }
  response.json({
    status: 'success',
    data: { granted, ...(granted ? {} : { storedPhotosDeleted }) },
  });
});
