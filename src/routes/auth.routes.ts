import { Router } from 'express';

import { getAuthContext, authenticate } from '../middleware/authenticate.js';
import { credentialRateLimit, refreshRateLimit } from '../middleware/auth-rate-limit.js';
import {
  getAuthUser,
  loginWithEmail,
  logoutAllSessions,
  logoutSession,
  registerWithEmail,
  rotateRefreshToken,
} from '../services/auth.service.js';
import {
  loginSchema,
  logoutSchema,
  parseBody,
  refreshSchema,
  registerSchema,
  toDeviceInfo,
} from '../validation/auth.schemas.js';

export const authRouter = Router();

authRouter.post('/register', credentialRateLimit, async (request, response) => {
  const input = parseBody(registerSchema, request.body);
  const auth = await registerWithEmail(input.email, input.password, toDeviceInfo(input));
  response.status(201).json({ status: 'success', data: auth });
});

authRouter.post('/login', credentialRateLimit, async (request, response) => {
  const input = parseBody(loginSchema, request.body);
  const auth = await loginWithEmail(input.email, input.password, toDeviceInfo(input));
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
