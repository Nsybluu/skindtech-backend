import { Router } from 'express';

import type { SkinProfile } from '../domain/skin-profile.js';
import { AppError } from '../errors/app-error.js';
import { getAuthContext, authenticate } from '../middleware/authenticate.js';
import { scanRateLimit } from '../middleware/scan-rate-limit.js';
import { detectImageMimeType, uploadImage } from '../middleware/upload.js';
import {
  AiImageRejectedError,
  AiInvalidRequestError,
  AiTimeoutError,
  AiUnavailableError,
  analyzeImage,
} from '../services/ai.service.js';
import { getSkinProfile } from '../services/profile.service.js';
import { deleteScanHistory, deleteSelectedScans } from '../services/privacy.service.js';
import { getCareRecommendation } from '../services/recommendation.service.js';
import { getScan, listScans } from '../services/scan-history.service.js';
import { persistCompletedScan } from '../services/scan-persistence.service.js';
import {
  storeConsentedTrainingImage,
  TrainingImageStorageUnavailableError,
} from '../services/training-image.service.js';
import { parseBody } from '../validation/auth.schemas.js';
import {
  scanIdSchema,
  scanListQuerySchema,
  scanSelectionSchema,
} from '../validation/privacy.schemas.js';
import { skinProfileSchema } from '../validation/profile.schemas.js';

export const scanRouter = Router();

scanRouter.use(authenticate);

function allowTrainingStorage(value: unknown): boolean {
  if (value === undefined || value === 'false') return false;
  if (value === 'true') return true;
  throw new AppError(400, 'VALIDATION_ERROR', {
    fields: { allowTrainingStorage: 'invalid_value' },
  });
}

async function skinProfileSnapshot(userId: string, value: unknown): Promise<SkinProfile | null> {
  if (value === undefined) return getSkinProfile(userId);
  if (typeof value !== 'string') {
    throw new AppError(400, 'VALIDATION_ERROR', { fields: { skinProfile: 'invalid_type' } });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new AppError(400, 'VALIDATION_ERROR', { fields: { skinProfile: 'invalid_json' } });
  }
  return parseBody(skinProfileSchema, parsed);
}

scanRouter.get('/', async (request, response) => {
  const auth = getAuthContext(response);
  const query = parseBody(scanListQuerySchema, request.query);
  response.json({ status: 'success', data: await listScans(auth.userId, query) });
});

// Declared before every `/:id` route so that "selection" is never read as a scan id.
scanRouter.delete('/selection', async (request, response) => {
  const auth = getAuthContext(response);
  const { ids } = parseBody(scanSelectionSchema, request.body);
  try {
    await deleteSelectedScans(auth.userId, ids);
  } catch (error) {
    if (error instanceof TrainingImageStorageUnavailableError) {
      throw new AppError(503, 'STORAGE_UNAVAILABLE');
    }
    throw error;
  }
  response.status(204).end();
});

scanRouter.get('/:id', async (request, response) => {
  const auth = getAuthContext(response);
  const scanId = parseBody(scanIdSchema, request.params.id);
  response.json({
    status: 'success',
    data: { scan: await getScan(auth.userId, scanId) },
  });
});

scanRouter.get('/:id/recommendation', async (request, response) => {
  const auth = getAuthContext(response);
  const scanId = parseBody(scanIdSchema, request.params.id);
  response.json({
    status: 'success',
    data: { recommendation: await getCareRecommendation(auth.userId, scanId) },
  });
});

scanRouter.delete('/', async (_request, response) => {
  const auth = getAuthContext(response);
  try {
    await deleteScanHistory(auth.userId);
  } catch (error) {
    if (error instanceof TrainingImageStorageUnavailableError) {
      throw new AppError(503, 'STORAGE_UNAVAILABLE');
    }
    throw error;
  }
  response.status(204).end();
});

scanRouter.post('/', scanRateLimit, uploadImage.single('image'), async (request, response) => {
  if (!request.file) {
    response.status(400).json({ status: 'failed', error: { code: 'IMAGE_REQUIRED' } });
    return;
  }

  const detectedMimeType = detectImageMimeType(request.file.buffer);
  if (!detectedMimeType) {
    response.status(422).json({
      status: 'failed',
      error: { code: 'AI_REJECTED_IMAGE', details: { reason: 'invalid_image' } },
    });
    return;
  }

  const auth = getAuthContext(response);
  const shouldStoreTrainingImage = allowTrainingStorage(request.body.allowTrainingStorage);
  const profileSnapshot = await skinProfileSnapshot(auth.userId, request.body.skinProfile);

  try {
    const analysis = await analyzeImage(request.file.buffer, detectedMimeType);
    const result = await persistCompletedScan(auth.userId, analysis, profileSnapshot);

    if (shouldStoreTrainingImage) {
      try {
        await storeConsentedTrainingImage({
          userId: auth.userId,
          scanId: result.id,
          source: request.file.buffer,
          mimeType: detectedMimeType,
        });
      } catch (storageError) {
        // A storage outage must not discard a completed analysis. No metadata
        // row is written unless the private R2 upload succeeds.
        console.error('Training image storage failed:', storageError);
      }
    }

    response.status(201).json({ status: 'success', result });
  } catch (error) {
    if (error instanceof AiImageRejectedError) {
      response.status(422).json({
        status: 'failed',
        error: {
          code: 'AI_REJECTED_IMAGE',
          ...(error.reason ? { details: { reason: error.reason } } : {}),
        },
      });
      return;
    }

    if (error instanceof AiTimeoutError) {
      console.error('SKINDTECH AI request timed out');
      response.status(504).json({ status: 'failed', error: { code: 'AI_TIMEOUT' } });
      return;
    }

    if (error instanceof AiUnavailableError) {
      console.error('SKINDTECH AI is unavailable:', error.statusCode ?? 'network error');
      response.status(503).json({ status: 'failed', error: { code: 'AI_UNAVAILABLE' } });
      return;
    }

    if (error instanceof AiInvalidRequestError) {
      console.error('Backend sent an invalid request to SKINDTECH AI:', error.statusCode);
    } else {
      console.error('Unexpected scan error:', error instanceof Error ? error.message : error);
    }
    response.status(500).json({ status: 'failed', error: { code: 'INTERNAL_ERROR' } });
  }
});
