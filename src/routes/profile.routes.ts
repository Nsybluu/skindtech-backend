import { Router } from 'express';

import { getAuthContext, authenticate } from '../middleware/authenticate.js';
import { getSkinProfile, upsertSkinProfile } from '../services/profile.service.js';
import { parseBody } from '../validation/auth.schemas.js';
import { skinProfileSchema } from '../validation/profile.schemas.js';

export const profileRouter = Router();

profileRouter.use(authenticate);

profileRouter.get('/skin', async (_request, response) => {
  const auth = getAuthContext(response);
  response.json({
    status: 'success',
    data: { profile: await getSkinProfile(auth.userId) },
  });
});

profileRouter.put('/skin', async (request, response) => {
  const auth = getAuthContext(response);
  const profile = parseBody(skinProfileSchema, request.body);
  response.json({
    status: 'success',
    data: { profile: await upsertSkinProfile(auth.userId, profile) },
  });
});
