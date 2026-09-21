import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, describe, test } from 'node:test';

import { createApp } from '../src/app.js';
import { closeDatabase, pool } from '../src/db/pool.js';

type ApiResponse<T> = {
  status: 'success' | 'failed';
  data?: T;
  error?: { code: string };
};

type AuthData = { accessToken: string };

const runIntegrationTests = process.env.RUN_AUTH_INTEGRATION_TESTS === '1';
const emailPrefix = `probe-phase4-${process.pid}-${Date.now()}`;
const password = 'Probe-Pass-2026!x';

describe('Phase 4 profile and consent integration', { skip: !runIntegrationTests }, () => {
  let server: Server;
  let baseUrl: string;

  before(async () => {
    server = createApp().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Test server has no TCP address');
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    await pool.query('DELETE FROM users WHERE email LIKE $1', [`${emailPrefix}-%@example.test`]);
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    await closeDatabase();
  });

  async function call<T>(method: string, path: string, body?: unknown, token?: string) {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return {
      statusCode: response.status,
      body: (await response.json()) as ApiResponse<T>,
    };
  }

  async function register(suffix: string): Promise<string> {
    const response = await call<AuthData>('POST', '/auth/register', {
      email: `${emailPrefix}-${suffix}@example.test`,
      password,
      device: { platform: 'ios', deviceName: 'phase4 integration test' },
    });
    assert.equal(response.statusCode, 201);
    assert.ok(response.body.data);
    return response.body.data.accessToken;
  }

  test('profile is upserted and scoped to the authenticated user', async () => {
    const firstToken = await register('first');
    const secondToken = await register('second');

    const empty = await call<{ profile: unknown }>('GET', '/profile/skin', undefined, firstToken);
    assert.equal(empty.statusCode, 200);
    assert.equal(empty.body.data?.profile, null);

    const profile = {
      skinType: 'combination',
      sensitivity: 'sensitive',
      concerns: ['acne', 'redness'],
      ingredientsToAvoid: 'fragrance, alcohol',
    };
    const saved = await call<{ profile: typeof profile }>('PUT', '/profile/skin', profile, firstToken);
    assert.equal(saved.statusCode, 200);
    assert.deepEqual(saved.body.data?.profile, profile);

    const isolated = await call<{ profile: unknown }>('GET', '/profile/skin', undefined, secondToken);
    assert.equal(isolated.body.data?.profile, null);
  });

  test('consent is append-only and the latest decision wins', async () => {
    const token = await register('consent');
    const initial = await call<{ granted: boolean }>(
      'GET',
      '/consents/ai-training',
      undefined,
      token,
    );
    assert.equal(initial.body.data?.granted, false);

    assert.equal(
      (await call<{ granted: boolean }>('PUT', '/consents/ai-training', { granted: true }, token))
        .body.data?.granted,
      true,
    );
    assert.equal(
      (await call<{ granted: boolean }>('PUT', '/consents/ai-training', { granted: false }, token))
        .body.data?.granted,
      false,
    );

    const latest = await call<{ granted: boolean }>(
      'GET',
      '/consents/ai-training',
      undefined,
      token,
    );
    assert.equal(latest.body.data?.granted, false);

    const rows = await pool.query<{ count: string }>(
      `
        SELECT count(*)::text AS count
        FROM user_consents c
        JOIN users u ON u.id = c.user_id
        WHERE u.email = $1 AND c.consent_type = 'ai-training'
      `,
      [`${emailPrefix}-consent@example.test`],
    );
    assert.equal(rows.rows[0]?.count, '2');
  });

  test('all Phase 4 routes require authentication and validate bodies', async () => {
    assert.equal((await call('GET', '/profile/skin')).statusCode, 401);
    assert.equal((await call('GET', '/consents/ai-training')).statusCode, 401);

    const token = await register('validation');
    const invalid = await call(
      'PUT',
      '/profile/skin',
      {
        skinType: 'invalid',
        sensitivity: 'sensitive',
        concerns: [],
        ingredientsToAvoid: '',
      },
      token,
    );
    assert.equal(invalid.statusCode, 400);
    assert.equal(invalid.body.error?.code, 'VALIDATION_ERROR');
  });
});
