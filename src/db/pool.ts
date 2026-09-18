import { Pool } from 'pg';

import { env } from '../config/env.js';

export const pool = new Pool({
  connectionString: env.databaseUrl,
  max: env.databasePoolMax,
  idleTimeoutMillis: env.databaseIdleTimeoutMs,
  connectionTimeoutMillis: env.databaseConnectionTimeoutMs,
  application_name: 'skindtech-backend',
});

pool.on('error', (error) => {
  console.error('Unexpected PostgreSQL pool error:', error.message);
});

export async function checkDatabase() {
  const startedAt = performance.now();
  const result = await pool.query<{ database: string; version: string }>(
    "SELECT current_database() AS database, current_setting('server_version') AS version",
  );
  const row = result.rows[0];

  if (!row) {
    throw new Error('PostgreSQL health query returned no rows');
  }

  return {
    database: row.database,
    version: row.version,
    latencyMs: Math.round(performance.now() - startedAt),
  };
}

export async function closeDatabase(): Promise<void> {
  await pool.end();
}
