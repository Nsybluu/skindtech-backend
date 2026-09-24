import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, describe, test } from 'node:test';

import sharp from 'sharp';

import { createApp } from '../src/app.js';
import { closeDatabase, pool } from '../src/db/pool.js';
import type { AiAnalyzeResponse } from '../src/domain/scan.js';
import { AppError } from '../src/errors/app-error.js';
import { registerWithEmail } from '../src/services/auth.service.js';
import { recordAiTrainingConsent } from '../src/services/consent.service.js';
import { deleteScanHistory, deleteSelectedScans } from '../src/services/privacy.service.js';
import { persistCompletedScan } from '../src/services/scan-persistence.service.js';
import {
  storeConsentedTrainingImage,
  TrainingImageStorageUnavailableError,
  type TrainingImageStorage,
} from '../src/services/training-image.service.js';

const runIntegrationTests = process.env.RUN_AUTH_INTEGRATION_TESTS === '1';
const emailPrefix = `probe-selection-${process.pid}-${Date.now()}`;
const password = 'Probe-Pass-2026!x';

function analysis(index: number): AiAnalyzeResponse {
  return {
    modelVersion: 'selection-model',
    image: { width: 640 + index, height: 480 + index },
    detections: [
      {
        id: `temporary-${index}`,
        className: 'comedone',
        category: 'comedonal',
        confidence: 0.8,
        box: { x: 0.1, y: 0.2, width: 0.03, height: 0.04 },
      },
    ],
    counts: { comedone: 1, nodule: 0, papule: 0, pustule: 0 },
    total: 1,
    inferenceMs: 4,
  };
}

/** In-memory stand-in for the private R2 bucket: the tests never touch real storage. */
function memoryStorage() {
  const objects = new Map<string, Buffer>();
  const control = { failDeletes: false };
  const storage: TrainingImageStorage = {
    async put(key, body) {
      objects.set(key, body);
    },
    async delete(key) {
      if (control.failDeletes) throw new Error('storage is down');
      objects.delete(key);
    },
  };
  return { storage, objects, control };
}

async function jpeg(): Promise<Buffer> {
  return sharp({ create: { width: 32, height: 32, channels: 3, background: '#808080' } })
    .jpeg()
    .toBuffer();
}

async function newScans(userId: string, count: number, offset = 0): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    ids.push((await persistCompletedScan(userId, analysis(offset + index), null)).id);
  }
  return ids;
}

const remainingScans = async (userId: string): Promise<Set<string>> =>
  new Set((await pool.query<{ id: string }>('SELECT id FROM scans WHERE user_id = $1', [userId])).rows.map((row) => row.id));

const detectionCount = async (scanId: string): Promise<number> =>
  Number((await pool.query('SELECT count(*) FROM scan_detections WHERE scan_id = $1', [scanId])).rows[0].count);

const isNotFound = (error: unknown) => error instanceof AppError && error.statusCode === 404 && error.code === 'SCAN_NOT_FOUND';

// Both suites below share the pool; it is closed once, after the last one.
after(async () => {
  if (!runIntegrationTests) return;
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`${emailPrefix}-%`]);
  await closeDatabase();
});

describe('Delete selected scans (service, real PostgreSQL)', { skip: !runIntegrationTests }, () => {
  test('one scan is deleted with its detections; the others stay', async () => {
    const owner = await registerWithEmail(`${emailPrefix}-one@example.test`, password, { platform: 'ios' });
    const [a, b, c] = (await newScans(owner.user.id, 3)) as [string, string, string];

    await deleteSelectedScans(owner.user.id, [b]);

    assert.deepEqual(await remainingScans(owner.user.id), new Set([a, c]));
    assert.equal(await detectionCount(b), 0, 'detections cascade with the scan');
    assert.equal(await detectionCount(a), 1);
    assert.equal(await detectionCount(c), 1);
  });

  test('several scans are deleted at once; unselected scans stay; repeated ids are harmless', async () => {
    const owner = await registerWithEmail(`${emailPrefix}-many@example.test`, password, { platform: 'ios' });
    const ids = await newScans(owner.user.id, 5, 10);

    await deleteSelectedScans(owner.user.id, [ids[0]!, ids[2]!, ids[4]!, ids[0]!.toUpperCase()]);

    assert.deepEqual(await remainingScans(owner.user.id), new Set([ids[1]!, ids[3]!]));
  });

  test('a scan of another user (or a missing one) is a 404 and nothing at all is deleted', async () => {
    const owner = await registerWithEmail(`${emailPrefix}-owner@example.test`, password, { platform: 'ios' });
    const other = await registerWithEmail(`${emailPrefix}-other@example.test`, password, { platform: 'ios' });
    const mine = await newScans(owner.user.id, 2, 20);
    const theirs = await newScans(other.user.id, 1, 30);

    for (const selection of [[theirs[0]!], [mine[0]!, theirs[0]!], [mine[0]!, randomUUID()]]) {
      await assert.rejects(deleteSelectedScans(owner.user.id, selection), isNotFound);
    }

    assert.deepEqual(await remainingScans(owner.user.id), new Set(mine), 'my scans are untouched');
    assert.deepEqual(await remainingScans(other.user.id), new Set(theirs), 'their scan is untouched');
  });

  test('the training images of the selected scans are removed from storage, the others are kept', async () => {
    const owner = await registerWithEmail(`${emailPrefix}-images@example.test`, password, { platform: 'ios' });
    await recordAiTrainingConsent(owner.user.id, true);
    const { storage, objects } = memoryStorage();
    const ids = await newScans(owner.user.id, 3, 40);
    const image = await jpeg();
    const keys = new Map<string, string>();
    for (const scanId of ids) {
      await storeConsentedTrainingImage({ userId: owner.user.id, scanId, source: image, mimeType: 'image/jpeg' }, storage);
      const row = await pool.query<{ storage_key: string }>('SELECT storage_key FROM scan_images WHERE scan_id = $1', [scanId]);
      assert.equal(row.rowCount, 1);
      keys.set(scanId, row.rows[0]!.storage_key);
    }
    assert.equal(objects.size, 3);

    await deleteSelectedScans(owner.user.id, [ids[0]!, ids[2]!], storage);

    assert.deepEqual([...objects.keys()], [keys.get(ids[1]!)!], 'only the unselected scan keeps its object');
    assert.equal((await pool.query('SELECT 1 FROM scan_images WHERE scan_id = ANY($1::uuid[])', [[ids[0], ids[2]]])).rowCount, 0);
    assert.equal((await pool.query('SELECT 1 FROM scan_images WHERE scan_id = $1', [ids[1]])).rowCount, 1);
    assert.deepEqual(await remainingScans(owner.user.id), new Set([ids[1]!]));
  });

  test('a storage failure deletes no row; retrying once storage is back succeeds', async () => {
    const owner = await registerWithEmail(`${emailPrefix}-storage@example.test`, password, { platform: 'ios' });
    await recordAiTrainingConsent(owner.user.id, true);
    const { storage, objects, control } = memoryStorage();
    const ids = await newScans(owner.user.id, 2, 50);
    const image = await jpeg();
    for (const scanId of ids) {
      await storeConsentedTrainingImage({ userId: owner.user.id, scanId, source: image, mimeType: 'image/jpeg' }, storage);
    }

    control.failDeletes = true;
    await assert.rejects(
      deleteSelectedScans(owner.user.id, ids, storage),
      (error: unknown) => error instanceof TrainingImageStorageUnavailableError,
    );
    // storage explicitly unavailable (not configured)
    await assert.rejects(
      deleteSelectedScans(owner.user.id, ids, null),
      (error: unknown) => error instanceof TrainingImageStorageUnavailableError,
    );
    assert.deepEqual(await remainingScans(owner.user.id), new Set(ids), 'every scan row is still there');
    assert.equal((await pool.query('SELECT 1 FROM scan_images WHERE scan_id = ANY($1::uuid[])', [ids])).rowCount, 2);
    assert.equal(objects.size, 2);

    control.failDeletes = false;
    await deleteSelectedScans(owner.user.id, ids, storage);
    assert.equal((await remainingScans(owner.user.id)).size, 0);
    assert.equal(objects.size, 0);
  });

  test('scans without images need no storage at all', async () => {
    const owner = await registerWithEmail(`${emailPrefix}-noimage@example.test`, password, { platform: 'ios' });
    const [id] = await newScans(owner.user.id, 1, 60);
    await deleteSelectedScans(owner.user.id, [id!], null);
    assert.equal((await remainingScans(owner.user.id)).size, 0);
  });

  test('delete-all keeps deleting everything, also after a partial deletion', async () => {
    const owner = await registerWithEmail(`${emailPrefix}-all@example.test`, password, { platform: 'ios' });
    const ids = await newScans(owner.user.id, 4, 70);
    await deleteSelectedScans(owner.user.id, [ids[0]!]);
    await deleteScanHistory(owner.user.id, null);
    assert.equal((await remainingScans(owner.user.id)).size, 0);
  });
});

type ApiBody = { status: string; data?: unknown; error?: { code: string; details?: unknown } };

describe('DELETE /scans/selection (HTTP, real PostgreSQL)', { skip: !runIntegrationTests }, () => {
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
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  async function call(method: string, path: string, options: { body?: unknown; token?: string } = {}) {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const text = await response.text();
    return { statusCode: response.status, body: (text ? JSON.parse(text) : null) as ApiBody | null };
  }

  async function account(suffix: string) {
    const email = `${emailPrefix}-http-${suffix}@example.test`;
    const response = await call('POST', '/auth/register', {
      body: { email, password, device: { platform: 'ios', deviceName: 'selection test' } },
    });
    assert.equal(response.statusCode, 201);
    const token = (response.body?.data as { accessToken: string }).accessToken;
    const userId = (await pool.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email])).rows[0]!.id;
    return { token, userId };
  }

  test('requires authentication', async () => {
    const response = await call('DELETE', '/scans/selection', { body: { ids: [randomUUID()] } });
    assert.equal(response.statusCode, 401);
  });

  test('rejects malformed bodies before touching any data', async () => {
    const user = await account('validation');
    const ids = await newScans(user.userId, 2, 100);
    const bad: unknown[] = [
      undefined,
      {},
      { ids: [] },
      { ids: 'x' },
      { ids: ['not-a-uuid'] },
      { ids: [ids[0], ids[0]] },
      { ids: [ids[0], ids[0]!.toUpperCase()] },
      { ids: Array.from({ length: 51 }, () => randomUUID()) },
      { ids: [ids[0]], userId: randomUUID() },
    ];
    for (const body of bad) {
      const response = await call('DELETE', '/scans/selection', { token: user.token, ...(body === undefined ? {} : { body }) });
      assert.equal(response.statusCode, 400, JSON.stringify(body));
      assert.equal(response.body?.error?.code, 'VALIDATION_ERROR');
    }
    assert.deepEqual(await remainingScans(user.userId), new Set(ids));
  });

  test('deletes exactly the selected scans and answers 204', async () => {
    const user = await account('delete');
    const ids = await newScans(user.userId, 4, 110);

    const response = await call('DELETE', '/scans/selection', { token: user.token, body: { ids: [ids[1], ids[3]] } });
    assert.equal(response.statusCode, 204);
    assert.equal(response.body, null);

    assert.equal((await call('GET', `/scans/${ids[1]}`, { token: user.token })).statusCode, 404);
    assert.equal((await call('GET', `/scans/${ids[3]}`, { token: user.token })).statusCode, 404);
    assert.equal((await call('GET', `/scans/${ids[0]}`, { token: user.token })).statusCode, 200);
    const list = await call('GET', '/scans', { token: user.token });
    const listed = (list.body?.data as { scans: { id: string }[] }).scans.map((scan) => scan.id);
    assert.deepEqual(new Set(listed), new Set([ids[0], ids[2]]));
  });

  test("another user's id is SCAN_NOT_FOUND, indistinguishable from a missing one, and deletes nothing", async () => {
    const owner = await account('owner');
    const other = await account('other');
    const mine = await newScans(owner.userId, 2, 120);
    const theirs = await newScans(other.userId, 1, 130);

    const foreign = await call('DELETE', '/scans/selection', { token: owner.token, body: { ids: [mine[0], theirs[0]] } });
    const missing = await call('DELETE', '/scans/selection', { token: owner.token, body: { ids: [mine[0], randomUUID()] } });
    assert.equal(foreign.statusCode, 404);
    assert.deepEqual(foreign.body, { status: 'failed', error: { code: 'SCAN_NOT_FOUND' } });
    assert.deepEqual(missing.body, foreign.body);

    assert.deepEqual(await remainingScans(owner.userId), new Set(mine));
    assert.deepEqual(await remainingScans(other.userId), new Set(theirs));
  });

  test('"selection" is never read as a scan id, and DELETE /scans still removes everything', async () => {
    const user = await account('all');
    const ids = await newScans(user.userId, 3, 140);

    const asId = await call('GET', '/scans/selection', { token: user.token });
    assert.equal(asId.statusCode, 400);
    assert.equal(asId.body?.error?.code, 'VALIDATION_ERROR');

    await call('DELETE', '/scans/selection', { token: user.token, body: { ids: [ids[0]] } });
    const all = await call('DELETE', '/scans', { token: user.token });
    assert.equal(all.statusCode, 204);
    assert.equal((await remainingScans(user.userId)).size, 0);
    const list = await call('GET', '/scans', { token: user.token });
    assert.deepEqual(list.body?.data, { scans: [], nextCursor: null });
  });
});
