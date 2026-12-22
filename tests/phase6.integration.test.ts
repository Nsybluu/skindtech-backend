import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';

import sharp from 'sharp';

import { closeDatabase, pool } from '../src/db/pool.js';
import type { AiAnalyzeResponse } from '../src/domain/scan.js';
import { AppError } from '../src/errors/app-error.js';
import { recordAiTrainingConsent } from '../src/services/consent.service.js';
import { deleteAccount, deleteScanHistory } from '../src/services/privacy.service.js';
import { getCareRecommendation } from '../src/services/recommendation.service.js';
import { getScan, listScans } from '../src/services/scan-history.service.js';
import { persistCompletedScan } from '../src/services/scan-persistence.service.js';
import {
  storeConsentedTrainingImage,
  type TrainingImageStorage,
} from '../src/services/training-image.service.js';
import { createLegacyPasswordUser, createTestAccount } from './support/test-account.js';

const runIntegrationTests = process.env.RUN_AUTH_INTEGRATION_TESTS === '1';
const emailPrefix = `probe-phase6-${process.pid}-${Date.now()}`;

function analysis(index: number): AiAnalyzeResponse {
  return {
    modelVersion: 'history-model',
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

describe('Phase 6 history and privacy integration', { skip: !runIntegrationTests }, () => {
  after(async () => {
    await pool.query('DELETE FROM users WHERE email LIKE $1', [`${emailPrefix}-%`]);
    await closeDatabase();
  });

  test('history is paginated, reconstructed, and scoped to its owner', async () => {
    const owner = await createTestAccount(`${emailPrefix}-owner@example.test`, {
      platform: 'ios',
    });
    const other = await createTestAccount(`${emailPrefix}-other@example.test`, {
      platform: 'ios',
    });
    const profileSnapshot = {
      skinType: 'combination' as const,
      sensitivity: 'sensitive' as const,
      concerns: ['acne', 'redness'] as const,
      ingredientsToAvoid: 'fragrance',
    };
    const ids: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      ids.push(
        (
          await persistCompletedScan(owner.user.id, analysis(index), {
            ...profileSnapshot,
            concerns: [...profileSnapshot.concerns],
          })
        ).id,
      );
    }

    const firstPage = await listScans(owner.user.id, { limit: 2 });
    assert.equal(firstPage.scans.length, 2);
    assert.ok(firstPage.nextCursor);
    assert.equal(firstPage.scans[0]?.detectionAreas.length, 1);
    assert.deepEqual(firstPage.scans[0]?.skinProfileSnapshot, profileSnapshot);

    const secondPage = await listScans(owner.user.id, {
      limit: 2,
      cursor: firstPage.nextCursor ?? undefined,
    });
    assert.equal(secondPage.scans.length, 1);
    assert.equal(secondPage.nextCursor, null);
    assert.deepEqual(
      new Set([...firstPage.scans, ...secondPage.scans].map((scan) => scan.id)),
      new Set(ids),
    );
    assert.deepEqual(
      new Set(
        [...firstPage.scans, ...secondPage.scans].map(
          (item) => `${item.image?.width}x${item.image?.height}`,
        ),
      ),
      new Set(['640x480', '641x481', '642x482']),
    );

    const detail = await getScan(owner.user.id, ids[0]!);
    assert.equal(detail.id, ids[0]);
    assert.deepEqual(detail.skinProfileSnapshot, profileSnapshot);
    assert.equal((await getCareRecommendation(owner.user.id, ids[0]!)).scanId, ids[0]);
    await assert.rejects(
      getScan(other.user.id, ids[0]!),
      (error: unknown) => error instanceof AppError && error.code === 'SCAN_NOT_FOUND',
    );
    await assert.rejects(
      getCareRecommendation(other.user.id, ids[0]!),
      (error: unknown) => error instanceof AppError && error.code === 'RECOMMENDATION_NOT_FOUND',
    );
  });

  test('deleting history removes private objects and cascades scan rows', async () => {
    const owner = await createTestAccount(`${emailPrefix}-delete-history@example.test`, {
      platform: 'ios',
    });
    const scan = await persistCompletedScan(owner.user.id, analysis(10), null);
    await recordAiTrainingConsent(owner.user.id, true);

    const objects = new Map<string, Buffer>();
    const storage: TrainingImageStorage = {
      async put(key, body) {
        objects.set(key, body);
      },
      async delete(key) {
        objects.delete(key);
      },
    };
    const image = await sharp({
      create: { width: 32, height: 32, channels: 3, background: '#808080' },
    })
      .jpeg()
      .toBuffer();
    await storeConsentedTrainingImage(
      { userId: owner.user.id, scanId: scan.id, source: image, mimeType: 'image/jpeg' },
      storage,
    );
    assert.equal(objects.size, 1);

    await deleteScanHistory(owner.user.id, storage);
    assert.equal(objects.size, 0);
    assert.equal(
      (await pool.query('SELECT 1 FROM scans WHERE user_id = $1', [owner.user.id])).rowCount,
      0,
    );
  });

  test('account deletion needs no password, also for an account that still has an old one', async () => {
    const google = await createTestAccount(`${emailPrefix}-google@example.test`);
    const legacy = await createLegacyPasswordUser(`${emailPrefix}-legacy@example.test`);

    for (const userId of [google.user.id, legacy]) {
      await deleteAccount(userId);
      assert.equal((await pool.query('SELECT 1 FROM users WHERE id = $1', [userId])).rowCount, 0);
    }
    await assert.rejects(
      deleteAccount(legacy),
      (error: unknown) => error instanceof AppError && error.code === 'UNAUTHORIZED',
    );
  });
});
