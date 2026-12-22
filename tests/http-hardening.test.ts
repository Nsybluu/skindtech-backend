import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import express from 'express';

import { createApp } from '../src/app.js';
import { scanRateLimit } from '../src/middleware/scan-rate-limit.js';
import { detectImageMimeType } from '../src/middleware/upload.js';

describe('HTTP hardening', () => {
  it('detects image types from magic bytes instead of the declared MIME type', () => {
    assert.equal(detectImageMimeType(Buffer.from([0xff, 0xd8, 0xff, 0x00])), 'image/jpeg');
    assert.equal(
      detectImageMimeType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
      'image/png',
    );
    assert.equal(detectImageMimeType(Buffer.from('plain text')), null);
  });

  it('returns JSON for unknown routes', async () => {
    const server = createApp().listen(0);
    try {
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      const response = await fetch(`http://127.0.0.1:${address.port}/nope`);

      assert.equal(response.status, 404);
      assert.deepEqual(await response.json(), {
        status: 'failed',
        error: { code: 'NOT_FOUND' },
      });
    } finally {
      server.close();
    }
  });

  it('has no password routes: Google is the only way to sign in', async () => {
    const server = createApp().listen(0);
    try {
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      for (const path of ['register', 'login', 'password/forgot', 'password/reset']) {
        const response = await fetch(`http://127.0.0.1:${address.port}/auth/${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'a@example.test', password: 'long-enough-1' }),
        });
        assert.equal(response.status, 404, path);
      }
    } finally {
      server.close();
    }
  });

  it('limits scans by authenticated user and returns Retry-After', async () => {
    const app = express();
    app.post(
      '/scan',
      (_request, response, next) => {
        response.locals.auth = { userId: 'rate-limit-user', sessionId: 'test-session' };
        next();
      },
      scanRateLimit,
      (_request, response) => response.status(204).end(),
    );

    const server = app.listen(0);
    try {
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      const url = `http://127.0.0.1:${address.port}/scan`;

      for (let index = 0; index < 20; index += 1) {
        assert.equal((await fetch(url, { method: 'POST' })).status, 204);
      }

      const limited = await fetch(url, { method: 'POST' });
      assert.equal(limited.status, 429);
      assert.ok(limited.headers.get('retry-after'));
      assert.deepEqual(await limited.json(), {
        status: 'failed',
        error: { code: 'TOO_MANY_REQUESTS' },
      });
    } finally {
      server.close();
    }
  });
});
