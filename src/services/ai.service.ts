import { env } from '../config/env.js';
import type { AiAnalyzeResponse } from '../domain/scan.js';

function aiRequestHeaders(): Record<string, string> {
  return env.aiServiceToken ? { Authorization: `Bearer ${env.aiServiceToken}` } : {};
}

export class AiRejectedImageError extends Error {
  constructor(
    readonly statusCode: number,
    readonly detail: string,
  ) {
    super('SKINDTECH AI rejected the image');
    this.name = 'AiRejectedImageError';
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

  const response = await fetch(`${env.aiServiceUrl}/v1/analyze`, {
    method: 'POST',
    headers: aiRequestHeaders(),
    body: form,
    signal: AbortSignal.timeout(env.aiTimeoutMs),
  });

  if (!response.ok) {
    throw new AiRejectedImageError(response.status, (await response.text()).slice(0, 300));
  }

  return (await response.json()) as AiAnalyzeResponse;
}
