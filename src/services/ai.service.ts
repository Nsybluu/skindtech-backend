import { env } from '../config/env.js';
import { FACE_REGIONS, type AiAnalyzeResponse } from '../domain/scan.js';

type AiErrorPayload = {
  error?: {
    code?: unknown;
    reason?: unknown;
  };
};

function aiRequestHeaders(): Record<string, string> {
  return env.aiServiceToken ? { Authorization: `Bearer ${env.aiServiceToken}` } : {};
}

export class AiImageRejectedError extends Error {
  constructor(readonly reason?: string) {
    super('SKINDTECH AI rejected the image');
    this.name = 'AiImageRejectedError';
  }
}

export class AiInvalidRequestError extends Error {
  constructor(readonly statusCode: number) {
    super('Backend sent an invalid request to SKINDTECH AI');
    this.name = 'AiInvalidRequestError';
  }
}

export class AiUnavailableError extends Error {
  constructor(readonly statusCode?: number) {
    super('SKINDTECH AI is unavailable');
    this.name = 'AiUnavailableError';
  }
}

export class AiTimeoutError extends Error {
  constructor() {
    super('SKINDTECH AI request timed out');
    this.name = 'AiTimeoutError';
  }
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
}

async function readErrorPayload(response: Response): Promise<AiErrorPayload> {
  try {
    return (await response.json()) as AiErrorPayload;
  } catch {
    return {};
  }
}

export async function getAiHealth(): Promise<{ ok: boolean; payload: unknown }> {
  const response = await fetch(`${env.aiServiceUrl}/health`, {
    headers: aiRequestHeaders(),
    signal: AbortSignal.timeout(env.aiTimeoutMs),
  });

  return {
    ok: response.ok,
    payload: await response.json(),
  };
}

export async function analyzeImage(
  imageBuffer: Buffer,
  mimeType: string,
): Promise<AiAnalyzeResponse> {
  const form = new FormData();
  const imageBytes = new Uint8Array(imageBuffer);
  form.append('image', new Blob([imageBytes], { type: mimeType }), 'scan.jpg');

  let response: Response;
  try {
    response = await fetch(`${env.aiServiceUrl}/v1/analyze`, {
      method: 'POST',
      headers: aiRequestHeaders(),
      body: form,
      signal: AbortSignal.timeout(env.aiTimeoutMs),
    });
  } catch (error) {
    if (isTimeoutError(error)) throw new AiTimeoutError();
    throw new AiUnavailableError();
  }

  if (!response.ok) {
    const payload = await readErrorPayload(response);
    const code = typeof payload.error?.code === 'string' ? payload.error.code : undefined;
    const reason = typeof payload.error?.reason === 'string' ? payload.error.reason : undefined;

    if (response.status === 400 || response.status === 413 || response.status === 415) {
      throw new AiImageRejectedError(reason);
    }

    if (response.status === 422) {
      if (code === 'IMAGE_QUALITY') throw new AiImageRejectedError(reason);
      throw new AiInvalidRequestError(response.status);
    }

    throw new AiUnavailableError(response.status);
  }

  const analysis = (await response.json()) as AiAnalyzeResponse;
  return {
    ...analysis,
    // The region is an extra: a name this version does not know must not make the scan fail.
    detections: analysis.detections.map((detection) => ({
      ...detection,
      region: FACE_REGIONS.find((region) => region === detection.region) ?? null,
    })),
  };
}
