import type { PoolClient } from 'pg';

import { withTransaction } from '../db/transaction.js';
import { AppError } from '../errors/app-error.js';
import { verifyPassword } from './password.service.js';
import {
  deleteTrainingImages,
  TrainingImageStorageUnavailableError,
  type TrainingImageStorage,
} from './training-image.service.js';

async function trainingStorageKeys(client: PoolClient, userId: string): Promise<string[]> {
  const result = await client.query<{ storage_key: string }>(
    `
      SELECT i.storage_key
      FROM scan_images i
      JOIN scans s ON s.id = i.scan_id
      WHERE s.user_id = $1 AND i.deleted_at IS NULL
      ORDER BY i.created_at, i.id
    `,
    [userId],
  );
  return result.rows.map((row) => row.storage_key);
}

export async function deleteScanHistory(
  userId: string,
  storage?: TrainingImageStorage | null,
): Promise<void> {
  await withTransaction(async (client) => {
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
    const keys = await trainingStorageKeys(client, userId);
    await deleteTrainingImages(keys, storage);
    await client.query('DELETE FROM scans WHERE user_id = $1', [userId]);
  });
}

/**
 * Deletes the chosen scans of one user, together with their detections, recommendations and any
 * consented training image in private storage.
 *
 * All or nothing: if any id is not a completed scan of this user (missing, or somebody else's,
 * which is deliberately indistinguishable) nothing is deleted and `SCAN_NOT_FOUND` is raised.
 * Storage objects are removed before the rows, so an unavailable storage leaves every row in
 * place and the request can simply be repeated.
 */
export async function deleteSelectedScans(
  userId: string,
  scanIds: string[],
  storage?: TrainingImageStorage | null,
): Promise<void> {
  const ids = [...new Set(scanIds.map((id) => id.toLowerCase()))];

  await withTransaction(async (client) => {
    const owned = await client.query<{ id: string }>(
      `
        SELECT id
        FROM scans
        WHERE user_id = $1 AND status = 'completed' AND id = ANY($2::uuid[])
        FOR UPDATE
      `,
      [userId, ids],
    );
    if (owned.rowCount !== ids.length) throw new AppError(404, 'SCAN_NOT_FOUND');

    const images = await client.query<{ storage_key: string }>(
      `
        SELECT i.storage_key
        FROM scan_images i
        JOIN scans s ON s.id = i.scan_id
        WHERE s.user_id = $1 AND s.id = ANY($2::uuid[]) AND i.deleted_at IS NULL
        ORDER BY i.created_at, i.id
      `,
      [userId, ids],
    );
    try {
      await deleteTrainingImages(
        images.rows.map((row) => row.storage_key),
        storage,
      );
    } catch (error) {
      if (error instanceof TrainingImageStorageUnavailableError) throw error;
      // Any storage failure (network, credentials) means the same to the caller: nothing was deleted.
      console.error('Training image deletion failed:', error instanceof Error ? error.message : error);
      throw new TrainingImageStorageUnavailableError();
    }

    await client.query('DELETE FROM scans WHERE user_id = $1 AND id = ANY($2::uuid[])', [userId, ids]);
  });
}

export async function deleteAccount(
  userId: string,
  password: string | undefined,
  storage?: TrainingImageStorage | null,
): Promise<void> {
  await withTransaction(async (client) => {
    const user = await client.query<{ password_hash: string | null }>(
      'SELECT password_hash FROM users WHERE id = $1 FOR UPDATE',
      [userId],
    );
    const passwordHash = user.rows[0]?.password_hash;
    if (passwordHash === undefined) throw new AppError(401, 'UNAUTHORIZED');
    if (passwordHash && (!password || !(await verifyPassword(passwordHash, password)))) {
      throw new AppError(401, 'INVALID_CREDENTIALS');
    }

    const keys = await trainingStorageKeys(client, userId);
    await deleteTrainingImages(keys, storage);
    await client.query('DELETE FROM users WHERE id = $1', [userId]);
  });
}
