import cors from 'cors';
import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';

type AcneLesionType = 'comedone' | 'nodule' | 'papule' | 'pustule';
type AcneCategory = 'comedonal' | 'inflammatory';
type AcneAmount = 'none' | 'mild' | 'moderate' | 'high';
type Severity = 'none' | 'mild' | 'moderate' | 'severe';

type NormalizedBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type AiDetection = {
  id: string;
  className: AcneLesionType;
  category: AcneCategory;
  confidence: number;
  box: NormalizedBox;
};

type AiAnalyzeResponse = {
  modelVersion: string;
  image: { width: number; height: number };
  detections: AiDetection[];
  counts: Record<AcneLesionType, number>;
  total: number;
  inferenceMs: number;
};

const PORT = Number(process.env.PORT ?? 3000);
const AI_SERVICE_URL = process.env.AI_SERVICE_URL ?? 'http://localhost:8000';
const AI_TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS ?? 30_000);
const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_BYTES ?? 10 * 1024 * 1024);
const CLIENT_ORIGINS = (process.env.CLIENT_ORIGINS ?? 'http://localhost:8081,http://localhost:19006')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const app = express();
app.disable('x-powered-by');
app.use(cors({ origin: CLIENT_ORIGINS }));
app.use(express.json({ limit: '1mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  fileFilter: (_request, file, callback) => {
    if (file.mimetype === 'image/jpeg' || file.mimetype === 'image/png') {
      callback(null, true);
      return;
    }
    callback(new multer.MulterError('LIMIT_UNEXPECTED_FILE', 'image'));
  },
});

function amountFromTotal(total: number): AcneAmount {
  if (total === 0) return 'none';
  if (total <= 5) return 'mild';
  if (total <= 15) return 'moderate';
  return 'high';
}

function severityFromTotal(total: number): Severity {
  if (total === 0) return 'none';
  if (total <= 5) return 'mild';
  if (total <= 15) return 'moderate';
  return 'severe';
}

function toScanResult(analysis: AiAnalyzeResponse) {
  const detectedTypes = (Object.entries(analysis.counts) as [AcneLesionType, number][])
    .filter(([, count]) => count > 0)
    .map(([type, count]) => ({
      type,
      count,
      confidence: Math.max(
        ...analysis.detections
          .filter((detection) => detection.className === type)
          .map((detection) => detection.confidence),
      ),
    }));

  return {
    id: randomUUID(),
    scannedAt: new Date().toISOString(),
    modelVersion: analysis.modelVersion,
    image: analysis.image,
    amount: amountFromTotal(analysis.total),
    severity: severityFromTotal(analysis.total),
    detectedTypes,
    detectionAreas: analysis.detections.map((detection) => ({
      id: detection.id,
      category: detection.category,
      box: detection.box,
    })),
  };
}

app.get('/health', (_request, response) => {
  response.json({ status: 'ok', service: 'skindtech-backend' });
});

app.get('/health/ai', async (_request, response) => {
  try {
    const aiResponse = await fetch(`${AI_SERVICE_URL}/health`, {
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
    });
    const payload: unknown = await aiResponse.json();
    response.status(aiResponse.ok ? 200 : 502).json(payload);
  } catch {
    response.status(503).json({ status: 'unavailable', service: 'skindtech-ai' });
  }
});

app.post('/scans', upload.single('image'), async (request, response) => {
  if (!request.file) {
    response.status(400).json({ status: 'failed', error: { code: 'IMAGE_REQUIRED' } });
    return;
  }

  try {
    const form = new FormData();
    const imageBytes = new Uint8Array(request.file.buffer);
    form.append('image', new Blob([imageBytes], { type: request.file.mimetype }), 'scan.jpg');

    const aiResponse = await fetch(`${AI_SERVICE_URL}/v1/analyze`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
    });
    if (!aiResponse.ok) {
      const detail = await aiResponse.text();
      console.error('SKINDTECH AI rejected an image:', aiResponse.status, detail.slice(0, 300));
      response.status(502).json({ status: 'failed', error: { code: 'AI_REJECTED_IMAGE' } });
      return;
    }

    const analysis = (await aiResponse.json()) as AiAnalyzeResponse;
    response.status(201).json({ status: 'success', result: toScanResult(analysis) });
  } catch (error) {
    console.error('SKINDTECH AI request failed:', error instanceof Error ? error.message : error);
    response.status(503).json({ status: 'failed', error: { code: 'AI_UNAVAILABLE' } });
  }
});

app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
  if (error instanceof multer.MulterError) {
    const statusCode = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    response.status(statusCode).json({ status: 'failed', error: { code: error.code } });
    return;
  }
  console.error('Unhandled backend error:', error);
  response.status(500).json({ status: 'failed', error: { code: 'INTERNAL_ERROR' } });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`SKINDTECH backend listening on http://localhost:${PORT}`);
  console.log(`SKINDTECH AI service: ${AI_SERVICE_URL}`);
});
