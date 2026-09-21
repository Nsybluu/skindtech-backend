import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, describe, test } from 'node:test';

import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { closeDatabase, pool } from '../src/db/pool.js';
import { hashRefreshToken } from '../src/services/token.service.js';

type AuthData = {
  accessToken: string;
  refreshToken: string;
};

type ApiResponse<T> = {
  status: 'success' | 'failed';
  data?: T;
  error?: { code: string };
};

const runIntegrationTests = process.env.RUN_AUTH_INTEGRATION_TESTS === '1';
const emailPrefix = `probe-node-${process.pid}-${Date.now()}`;
const password = 'Probe-Pass-2026!x';

describe(
  'auth session rotation integration',
  { skip: !runIntegrationTests, concurrency: 1 },
  () => {
    let server: Server;
    let baseUrl: string;
    let emailCounter = 0;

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

    async function call<T>(
      method: string,
      path: string,
      body?: unknown,
      accessToken?: string,
    ): Promise<{ statusCode: number; body: ApiResponse<T> }> {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return {
        statusCode: response.status,
        body: (await response.json()) as ApiResponse<T>,
      };
    }

    async function register(): Promise<AuthData> {
      emailCounter += 1;
      const response = await call<AuthData>('POST', '/auth/register', {
        email: `${emailPrefix}-${emailCounter}@example.test`,
        password,
        device: { platform: 'ios', deviceName: 'node integration test' },
      });
      assert.equal(response.statusCode, 201);
      assert.ok(response.body.data);
      return response.body.data;
    }

    async function refresh(refreshToken: string) {
      return call<AuthData>('POST', '/auth/refresh', { refreshToken });
    }

    test('parallel refreshes survive and logout revokes every sibling', {
      skip: env.refreshReuseGraceSeconds === 0,
    }, async () => {
      const initial = await register();

      const parallel = await Promise.all([
        refresh(initial.refreshToken),
        refresh(initial.refreshToken),
      ]);
      assert.deepEqual(parallel.map((result) => result.statusCode).sort(), [200, 200]);
      const first = parallel[0]?.body.data;
      const second = parallel[1]?.body.data;
      assert.ok(first);
      assert.ok(second);

      const oldAccess = await call<unknown>('GET', '/auth/me', undefined, initial.accessToken);
      assert.equal(oldAccess.statusCode, 200);

      const descendants = await Promise.all([
        refresh(first.refreshToken),
        refresh(second.refreshToken),
      ]);
      assert.deepEqual(descendants.map((result) => result.statusCode).sort(), [200, 200]);
      const firstDescendant = descendants[0]?.body.data;
      const secondDescendant = descendants[1]?.body.data;
      assert.ok(firstDescendant);
      assert.ok(secondDescendant);

      const logout = await call<unknown>('POST', '/auth/logout', {
        refreshToken: firstDescendant.refreshToken,
      });
      assert.equal(logout.statusCode, 200);
      assert.equal(logout.body.status, 'success');

      const siblingAccess = await call<unknown>(
        'GET',
        '/auth/me',
        undefined,
        secondDescendant.accessToken,
      );
      assert.equal(siblingAccess.statusCode, 401);

      const siblingRefresh = await refresh(secondDescendant.refreshToken);
      assert.equal(siblingRefresh.statusCode, 401);
      assert.equal(siblingRefresh.body.error?.code, 'INVALID_REFRESH_TOKEN');

      const oldReplayAfterLogout = await refresh(initial.refreshToken);
      assert.equal(oldReplayAfterLogout.statusCode, 401);

      const stillRevoked = await call<unknown>(
        'GET',
        '/auth/me',
        undefined,
        secondDescendant.accessToken,
      );
      assert.equal(stillRevoked.statusCode, 401);
    });

    test('zero refresh grace preserves strict reuse detection', {
      skip: env.refreshReuseGraceSeconds !== 0,
    }, async () => {
      const initial = await register();
      const parallel = await Promise.all([
        refresh(initial.refreshToken),
        refresh(initial.refreshToken),
      ]);

      assert.deepEqual(parallel.map((result) => result.statusCode).sort(), [200, 401]);
      const success = parallel.find((result) => result.statusCode === 200)?.body.data;
      const failure = parallel.find((result) => result.statusCode === 401);
      assert.ok(success);
      assert.equal(failure?.body.error?.code, 'REFRESH_TOKEN_REUSED');

      const winnerAccess = await call<unknown>('GET', '/auth/me', undefined, success.accessToken);
      assert.equal(winnerAccess.statusCode, 401);
    });

    test('Google Sign-In fails closed when no client ID is configured', {
      skip: env.googleOauthClientIds.length !== 0,
    }, async () => {
      const response = await call<unknown>('POST', '/auth/google', {
        idToken: 'x'.repeat(100),
        device: { platform: 'ios' },
      });
      assert.equal(response.statusCode, 503);
      assert.equal(response.body.error?.code, 'GOOGLE_SIGN_IN_UNAVAILABLE');
    });

    test('replay after the refresh grace revokes the entire family', async () => {
      const initial = await register();
      const rotated = await refresh(initial.refreshToken);
      assert.equal(rotated.statusCode, 200);
      assert.ok(rotated.body.data);

      await pool.query(
        `
          UPDATE auth_sessions
          SET revoked_at = now() - make_interval(secs => $2::integer)
          WHERE token_hash = $1
        `,
        [hashRefreshToken(initial.refreshToken), env.refreshReuseGraceSeconds + 1],
      );

      const replay = await refresh(initial.refreshToken);
      assert.equal(replay.statusCode, 401);
      assert.equal(replay.body.error?.code, 'REFRESH_TOKEN_REUSED');

      const successorAccess = await call<unknown>(
        'GET',
        '/auth/me',
        undefined,
        rotated.body.data.accessToken,
      );
      assert.equal(successorAccess.statusCode, 401);
    });

    test('concurrent logout and rotated-token retry cannot resurrect a family', {
      skip: env.refreshReuseGraceSeconds === 0,
    }, async () => {
      const initial = await register();
      const rotated = await refresh(initial.refreshToken);
      assert.equal(rotated.statusCode, 200);
      assert.ok(rotated.body.data);

      const [logout, retry] = await Promise.all([
        call<unknown>('POST', '/auth/logout', { refreshToken: rotated.body.data.refreshToken }),
        refresh(initial.refreshToken),
      ]);
      assert.equal(logout.statusCode, 200);
      assert.ok(retry.statusCode === 200 || retry.statusCode === 401);

      const accessTokens = [
        initial.accessToken,
        rotated.body.data.accessToken,
        ...(retry.body.data ? [retry.body.data.accessToken] : []),
      ];
      const accessResults = await Promise.all(
        accessTokens.map((token) => call<unknown>('GET', '/auth/me', undefined, token)),
      );
      assert.ok(accessResults.every((result) => result.statusCode === 401));
    });

    test('a rotated access token expires independently of active descendants', {
      skip: env.accessRotationGraceSeconds === 0,
    }, async () => {
      const initial = await register();
      const rotated = await refresh(initial.refreshToken);
      assert.equal(rotated.statusCode, 200);
      assert.ok(rotated.body.data);

      const duringGrace = await call<unknown>('GET', '/auth/me', undefined, initial.accessToken);
      assert.equal(duringGrace.statusCode, 200);

      await pool.query(
        `
          UPDATE auth_sessions
          SET revoked_at = now() - make_interval(secs => $2::integer)
          WHERE token_hash = $1
        `,
        [hashRefreshToken(initial.refreshToken), env.accessRotationGraceSeconds + 1],
      );

      const afterGrace = await call<unknown>('GET', '/auth/me', undefined, initial.accessToken);
      assert.equal(afterGrace.statusCode, 401);

      const successorAccess = await call<unknown>(
        'GET',
        '/auth/me',
        undefined,
        rotated.body.data.accessToken,
      );
      assert.equal(successorAccess.statusCode, 200);
    });
  },
);
