import type { PoolClient } from 'pg';

import { pool } from './pool.js';

export async function runTransaction<T>(
  client: Pick<PoolClient, 'query'>,
  operation: (client: PoolClient) => Promise<T>,
): Promise<T> {
  await client.query('BEGIN');
  try {
    const result = await operation(client as PoolClient);
    await client.query('COMMIT');
    return result;
  } catch (originalError) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error(
        'Database rollback failed:',
        rollbackError instanceof Error ? rollbackError.message : rollbackError,
      );
    }
    throw originalError;
  }
}

export async function withTransaction<T>(
  operation: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();

  try {
    return await runTransaction(client, operation);
  } finally {
    client.release();
  }
}
