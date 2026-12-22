import { Router } from 'express';

import { getAuthContext, authenticate } from '../middleware/authenticate.js';
import { credentialRateLimit, refreshRateLimit } from '../middleware/auth-rate-limit.js';
import {
  getAuthUser,
  loginWithExternalIdentity,
  logoutAllSessions,
  logoutSession,
  rotateRefreshToken,
} from '../services/auth.service.js';
import { verifyGoogleIdToken } from '../services/google-identity.service.js';
import {
  googleLoginSchema,
  logoutSchema,
  parseBody,
  refreshSchema,
  toDeviceInfo,
} from '../validation/auth.schemas.js';

export const authRouter = Router();

authRouter.post('/google', credentialRateLimit, async (request, response) => {
  const input = parseBody(googleLoginSchema, request.body);
  const identity = await verifyGoogleIdToken(input.idToken);
  const auth = await loginWithExternalIdentity(identity, toDeviceInfo(input));
  response.json({ status: 'success', data: auth });
});

authRouter.post('/refresh', refreshRateLimit, async (request, response) => {
  const input = parseBody(refreshSchema, request.body);
  const auth = await rotateRefreshToken(input.refreshToken);
  response.json({ status: 'success', data: auth });
});

authRouter.post('/logout', refreshRateLimit, async (request, response) => {
  const input = parseBody(logoutSchema, request.body);
  await logoutSession(input.refreshToken);
  response.json({ status: 'success' });
});

authRouter.post('/logout-all', authenticate, async (_request, response) => {
  const auth = getAuthContext(response);
  await logoutAllSessions(auth.userId);
  response.json({ status: 'success' });
});

authRouter.get('/me', authenticate, async (_request, response) => {
  const auth = getAuthContext(response);
  response.json({ status: 'success', data: { user: await getAuthUser(auth.userId) } });
});
