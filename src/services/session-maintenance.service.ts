import { pool } from '../db/pool.js';

export async function purgeExpiredSessions(): Promise<number> {
  const result = await pool.query(
    `DELETE FROM auth_sessions WHERE expires_at < now() - interval '30 days'`,
  );
  return result.rowCount ?? 0;
}
