import { Router } from 'express';

import { authenticate } from '../middleware/authenticate.js';
import { uploadImage } from '../middleware/upload.js';
import { AiRejectedImageError, analyzeImage } from '../services/ai.service.js';
import { toScanResult } from '../services/scan-result.service.js';

export const scanRouter = Router();

scanRouter.use(authenticate);

scanRouter.post('/', uploadImage.single('image'), async (request, response) => {
  if (!request.file) {
    response.status(400).json({ status: 'failed', error: { code: 'IMAGE_REQUIRED' } });
    return;
  }

  try {
    const analysis = await analyzeImage(request.file.buffer, request.file.mimetype);
    response.status(201).json({ status: 'success', result: toScanResult(analysis) });
  } catch (error) {
    if (error instanceof AiRejectedImageError) {
      console.error('SKINDTECH AI rejected an image:', error.statusCode, error.detail);
      response.status(502).json({ status: 'failed', error: { code: 'AI_REJECTED_IMAGE' } });
      return;
    }

    console.error('SKINDTECH AI request failed:', error instanceof Error ? error.message : error);
    response.status(503).json({ status: 'failed', error: { code: 'AI_UNAVAILABLE' } });
  }
});
