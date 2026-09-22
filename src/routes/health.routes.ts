import { Router } from 'express';

import { env } from '../config/env.js';
import { checkDatabase } from '../db/pool.js';
import { getAiHealth } from '../services/ai.service.js';
import { canViewHealthDetails } from '../services/health-details.service.js';

export const healthRouter = Router();

healthRouter.get('/', (_request, response) => {
  response.json({ status: 'ok' });
});

healthRouter.get('/db', async (request, response) => {
  try {
    const database = await checkDatabase();
    const detailsAllowed = canViewHealthDetails(
      env.healthDetailsToken,
      request.get('x-health-details-token'),
    );
    response.json({ status: 'ok', ...(detailsAllowed ? { details: database } : {}) });
  } catch (error) {
    console.error('PostgreSQL health check failed:', error instanceof Error ? error.message : error);
    response.status(503).json({ status: 'unavailable' });
  }
});

healthRouter.get('/ai', async (request, response) => {
  try {
    const result = await getAiHealth();
    const detailsAllowed = canViewHealthDetails(
      env.healthDetailsToken,
      request.get('x-health-details-token'),
    );
    response.status(result.ok ? 200 : 502).json({
      status: result.ok ? 'ok' : 'unavailable',
      ...(detailsAllowed ? { details: result.payload } : {}),
    });
  } catch {
    response.status(503).json({ status: 'unavailable' });
  }
});
