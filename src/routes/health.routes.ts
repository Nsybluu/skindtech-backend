import { Router } from 'express';

import { checkDatabase } from '../db/pool.js';
import { getAiHealth } from '../services/ai.service.js';

export const healthRouter = Router();

healthRouter.get('/', (_request, response) => {
  response.json({ status: 'ok', service: 'skindtech-backend' });
});

healthRouter.get('/db', async (_request, response) => {
  try {
    const database = await checkDatabase();
    response.json({ status: 'ok', service: 'skindtech-database', ...database });
  } catch (error) {
    console.error('PostgreSQL health check failed:', error instanceof Error ? error.message : error);
    response.status(503).json({ status: 'unavailable', service: 'skindtech-database' });
  }
});

healthRouter.get('/ai', async (_request, response) => {
  try {
    const result = await getAiHealth();
    response.status(result.ok ? 200 : 502).json(result.payload);
  } catch {
    response.status(503).json({ status: 'unavailable', service: 'skindtech-ai' });
  }
});
