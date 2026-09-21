import type { PoolClient } from 'pg';

import { withTransaction } from '../db/transaction.js';
import { AppError } from '../errors/app-error.js';
import { verifyPassword } from './password.service.js';
import {
  deleteTrainingImages,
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
