import { Router } from 'express';

import { getAuthContext, authenticate } from '../middleware/authenticate.js';
import { credentialRateLimit, passwordResetRateLimit, refreshRateLimit } from '../middleware/auth-rate-limit.js';
import {
  getAuthUser,
  loginWithExternalIdentity,
  loginWithEmail,
  logoutAllSessions,
  logoutSession,
  registerWithEmail,
  rotateRefreshToken,
} from '../services/auth.service.js';
import { verifyGoogleIdToken } from '../services/google-identity.service.js';
import { requestPasswordReset, resetPassword } from '../services/password-reset.service.js';
import { forgotPasswordSchema, resetPasswordSchema } from '../validation/account.schemas.js';
import {
  googleLoginSchema,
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

// Always the same answer, whether or not the address has an account, and it does not wait for the
// e-mail to be made and sent, so the answer's timing tells nothing either.
authRouter.post('/password/forgot', passwordResetRateLimit, (request, response) => {
  const input = parseBody(forgotPasswordSchema, request.body);
  void requestPasswordReset(input.email, input.language).catch((error: unknown) => {
    console.error('Password reset request failed:', error instanceof Error ? error.message : error);
  });
  response.status(202).json({ status: 'success' });
});

authRouter.post('/password/reset', passwordResetRateLimit, async (request, response) => {
  const input = parseBody(resetPasswordSchema, request.body);
  await resetPassword(input.email, input.code, input.newPassword);
  response.json({ status: 'success' });
});
