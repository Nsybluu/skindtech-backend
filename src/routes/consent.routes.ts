import { Router } from 'express';

import { getAuthContext, authenticate } from '../middleware/authenticate.js';
import {
  getAiTrainingConsent,
  recordAiTrainingConsent,
} from '../services/consent.service.js';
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
  response.json({
    status: 'success',
    data: { granted: await recordAiTrainingConsent(auth.userId, input.granted) },
  });
});
