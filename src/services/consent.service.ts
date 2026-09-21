import { pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';

const consentType = 'ai-training';
const policyVersion = 'v1';

type ConsentRow = {
  id: string;
  granted: boolean;
};

export type AiTrainingConsent = ConsentRow;

export async function getLatestAiTrainingConsent(
  userId: string,
): Promise<AiTrainingConsent | null> {
  const result = await pool.query<ConsentRow>(
    `
      SELECT id, granted
      FROM user_consents
      WHERE user_id = $1 AND consent_type = $2
      ORDER BY created_at DESC, id DESC
      LIMIT 1
    `,
    [userId, consentType],
  );
  return result.rows[0] ?? null;
}

export async function getAiTrainingConsent(userId: string): Promise<boolean> {
  return (await getLatestAiTrainingConsent(userId))?.granted ?? false;
}

export async function recordAiTrainingConsent(
  userId: string,
  granted: boolean,
): Promise<boolean> {
  return withTransaction(async (client) => {
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
    const result = await client.query<ConsentRow>(
      `
        INSERT INTO user_consents (
          user_id, consent_type, granted, policy_version, source, created_at
        )
        VALUES ($1, $2, $3, $4, 'app', clock_timestamp())
        RETURNING id, granted
      `,
      [userId, consentType, granted, policyVersion],
    );
    const row = result.rows[0];
    if (!row) throw new Error('Consent insert returned no row');
    return row.granted;
  });
}
