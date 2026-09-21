import { Router } from 'express';

import { authenticate } from '../middleware/authenticate.js';
import { scanRateLimit } from '../middleware/scan-rate-limit.js';
import { detectImageMimeType, uploadImage } from '../middleware/upload.js';
import {
  AiImageRejectedError,
  AiInvalidRequestError,
  AiTimeoutError,
  AiUnavailableError,
  analyzeImage,
} from '../services/ai.service.js';
import { toScanResult } from '../services/scan-result.service.js';

export const scanRouter = Router();

scanRouter.use(authenticate);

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

  try {
    const analysis = await analyzeImage(request.file.buffer, detectedMimeType);
    response.status(201).json({ status: 'success', result: toScanResult(analysis) });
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
