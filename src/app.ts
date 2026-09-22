import cors from 'cors';
import express from 'express';

import { env } from './config/env.js';
import { errorHandler } from './middleware/error-handler.js';
import { accountRouter } from './routes/account.routes.js';
import { authRouter } from './routes/auth.routes.js';
import { chatRouter } from './routes/chat.routes.js';
import { consentRouter } from './routes/consent.routes.js';
import { healthRouter } from './routes/health.routes.js';
import { profileRouter } from './routes/profile.routes.js';
import { scanRouter } from './routes/scan.routes.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', env.trustProxyHops === 0 ? false : env.trustProxyHops);
  app.use(cors({ origin: env.clientOrigins }));
  app.use(express.json({ limit: '1mb' }));

  app.use('/health', healthRouter);
  app.use('/auth', authRouter);
  app.use('/chat', chatRouter);
  app.use('/account', accountRouter);
  app.use('/profile', profileRouter);
  app.use('/consents', consentRouter);
  app.use('/scans', scanRouter);

  app.use((_request, response) => {
    response.status(404).json({ status: 'failed', error: { code: 'NOT_FOUND' } });
  });

  app.use(errorHandler);
  return app;
}

export const app = createApp();
