import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

import {
  AiImageRejectedError,
  AiInvalidRequestError,
  AiUnavailableError,
  analyzeImage,
} from '../src/services/ai.service.js';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('AI error classification', () => {
  it('maps image errors to a rejected image with the structured reason', async () => {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({ error: { code: 'IMAGE_INVALID', reason: 'invalid_image' } }),
        { status: 400, headers: { 'content-type': 'application/json' } },
      );

    await assert.rejects(
      analyzeImage(Buffer.from([0xff, 0xd8, 0xff]), 'image/jpeg'),
      (error: unknown) => error instanceof AiImageRejectedError && error.reason === 'invalid_image',
    );
  });

  it('treats FastAPI request validation as a backend bug', async () => {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({ error: { code: 'VALIDATION_ERROR', reason: 'invalid_request' } }),
        { status: 422, headers: { 'content-type': 'application/json' } },
      );

    await assert.rejects(
      analyzeImage(Buffer.from([0xff, 0xd8, 0xff]), 'image/jpeg'),
      AiInvalidRequestError,
    );
  });

  it('maps AI 5xx responses to unavailable', async () => {
    globalThis.fetch = async () => new Response('{}', { status: 500 });

    await assert.rejects(
      analyzeImage(Buffer.from([0xff, 0xd8, 0xff]), 'image/jpeg'),
      AiUnavailableError,
    );
  });
});
