import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import sharp from 'sharp';

import { closeDatabase, pool } from '../src/db/pool.js';
import type { AiAnalyzeResponse } from '../src/domain/scan.js';
import { recordAiTrainingConsent } from '../src/services/consent.service.js';
import {
  deleteWithdrawnTrainingImages,
  usersWithWithdrawnTrainingImages,
} from '../src/services/privacy.service.js';
import { getScan } from '../src/services/scan-history.service.js';
import { persistCompletedScan } from '../src/services/scan-persistence.service.js';
import {
  storeConsentedTrainingImage,
  type TrainingImageStorage,
} from '../src/services/training-image.service.js';
import { createTestAccount } from './support/test-account.js';

const runIntegrationTests = process.env.RUN_AUTH_INTEGRATION_TESTS === '1';
const email = `probe-phase5-${process.pid}-${Date.now()}@example.test`;

describe('Phase 5 scan persistence integration', { skip: !runIntegrationTests }, () => {
  let userId: string;

  before(async () => {
    const auth = await createTestAccount(email, {
      platform: 'ios',
      deviceName: 'phase5 integration test',
    });
    userId = auth.user.id;
  });

  after(async () => {
    await pool.query('DELETE FROM users WHERE email = $1', [email]);
    await closeDatabase();
  });

  test('persists a scan and stores only a consented sanitized image', async () => {
    const analysis: AiAnalyzeResponse = {
      modelVersion: 'integration-model',
      image: { width: 640, height: 480 },
      detections: [
        {
          id: 'temporary-ai-id',
          className: 'papule',
          category: 'inflammatory',
          confidence: 0.9,
          box: { x: 0.1, y: 0.2, width: 0.05, height: 0.06 },
          region: 'left_cheek',
        },
        {
          id: 'temporary-ai-id-2',
          className: 'papule',
          category: 'inflammatory',
          confidence: 0.8,
          box: { x: 0.9, y: 0.9, width: 0.05, height: 0.06 },
          region: null,
        },
      ],
      counts: { comedone: 0, nodule: 0, papule: 2, pustule: 0 },
      total: 2,
      inferenceMs: 5,
    };
    const profile = {
      skinType: 'oily' as const,
      sensitivity: 'notSure' as const,
      concerns: ['acne'] as const,
      ingredientsToAvoid: 'fragrance',
    };
    const result = await persistCompletedScan(userId, analysis, {
      ...profile,
      concerns: [...profile.concerns],
    });
    assert.deepEqual(result.skinProfileSnapshot, profile);

    // The same answer now and from history; an unknown region is left out, not sent as null.
    for (const scan of [result, await getScan(userId, result.id)]) {
      const regions = new Map(scan.detectionAreas.map((area) => [area.box.x, area]));
      assert.equal(regions.get(0.1)?.region, 'left_cheek');
      assert.ok(!('region' in regions.get(0.9)!));
    }

    const persisted = await pool.query<{
      status: string;
      model_version: string;
      detection_count: string;
      skin_profile_snapshot: unknown;
    }>(
      `
        SELECT s.status, s.model_version, s.skin_profile_snapshot,
               count(d.id)::text AS detection_count
        FROM scans s
        LEFT JOIN scan_detections d ON d.scan_id = s.id
        WHERE s.id = $1 AND s.user_id = $2
        GROUP BY s.id
      `,
      [result.id, userId],
    );
    assert.equal(persisted.rows[0]?.status, 'completed');
    assert.equal(persisted.rows[0]?.model_version, 'integration-model');
    assert.equal(persisted.rows[0]?.detection_count, '2');
    assert.deepEqual(persisted.rows[0]?.skin_profile_snapshot, profile);
    assert.equal(
      (await pool.query('SELECT 1 FROM recommendations WHERE scan_id = $1', [result.id])).rowCount,
      1,
    );

    const uploaded: Array<{ key: string; body: Buffer; contentType: string }> = [];
    const storage: TrainingImageStorage = {
      async put(key, body, contentType) {
        uploaded.push({ key, body, contentType });
      },
      async delete() {},
    };
    const source = await sharp({
      create: { width: 40, height: 20, channels: 3, background: '#808080' },
    })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();

    assert.equal(
      await storeConsentedTrainingImage(
        { userId, scanId: result.id, source, mimeType: 'image/jpeg' },
        storage,
      ),
      false,
    );
    assert.equal(uploaded.length, 0);

    await recordAiTrainingConsent(userId, true);
    assert.equal(
      await storeConsentedTrainingImage(
        { userId, scanId: result.id, source, mimeType: 'image/jpeg' },
        storage,
      ),
      true,
    );
    assert.equal(uploaded.length, 1);
    assert.match(uploaded[0]?.key ?? '', new RegExp(`^training/${userId}/${result.id}\\.jpg$`));
    assert.equal((await sharp(uploaded[0]?.body).metadata()).exif, undefined);

    const image = await pool.query<{
      consent_id: string | null;
      retention_purpose: string;
      file_hash: string;
      exif_removed_at: Date | null;
      training_status: string;
    }>('SELECT * FROM scan_images WHERE scan_id = $1', [result.id]);
    assert.ok(image.rows[0]?.consent_id);
    assert.equal(image.rows[0]?.retention_purpose, 'ai_training');
    assert.match(image.rows[0]?.file_hash ?? '', /^[0-9a-f]{64}$/);
    assert.ok(image.rows[0]?.exif_removed_at);
    assert.equal(image.rows[0]?.training_status, 'pending_review');

    const imageCount = async () =>
      (await pool.query('SELECT 1 FROM scan_images WHERE scan_id = $1', [result.id])).rowCount;
    const deleted: string[] = [];
    const working: TrainingImageStorage = {
      async put() {},
      async delete(key) {
        deleted.push(key);
      },
    };
    const broken: TrainingImageStorage = {
      async put() {},
      async delete() {
        throw new Error('storage is down');
      },
    };

    // Consent still granted: nothing may be deleted.
    assert.equal(await deleteWithdrawnTrainingImages(userId, working), 0);
    assert.equal(await imageCount(), 1);
    assert.ok(!(await usersWithWithdrawnTrainingImages()).includes(userId));

    // Withdrawn while storage is down: the row stays, so the deletion can be retried.
    await recordAiTrainingConsent(userId, false);
    await assert.rejects(deleteWithdrawnTrainingImages(userId, broken));
    assert.equal(await imageCount(), 1);
    assert.ok((await usersWithWithdrawnTrainingImages()).includes(userId));

    assert.equal(await deleteWithdrawnTrainingImages(userId, working), 1);
    assert.deepEqual(deleted, [`training/${userId}/${result.id}.jpg`]);
    assert.equal(await imageCount(), 0);
    assert.ok(!(await usersWithWithdrawnTrainingImages()).includes(userId));
    assert.equal((await pool.query('SELECT 1 FROM scans WHERE id = $1', [result.id])).rowCount, 1);
  });
});
