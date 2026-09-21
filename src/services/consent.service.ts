import { pool } from '../db/pool.js';

const consentType = 'ai-training';
const policyVersion = 'v1';

type ConsentRow = {
  granted: boolean;
};

export async function getAiTrainingConsent(userId: string): Promise<boolean> {
  const result = await pool.query<ConsentRow>(
    `
      SELECT granted
      FROM user_consents
      WHERE user_id = $1 AND consent_type = $2
      ORDER BY created_at DESC, id DESC
      LIMIT 1
    `,
    [userId, consentType],
  );
  return result.rows[0]?.granted ?? false;
}

export async function recordAiTrainingConsent(
  userId: string,
  granted: boolean,
): Promise<boolean> {
  const result = await pool.query<ConsentRow>(
    `
      INSERT INTO user_consents (user_id, consent_type, granted, policy_version, source)
      VALUES ($1, $2, $3, $4, 'app')
      RETURNING granted
    `,
    [userId, consentType, granted, policyVersion],
  );
  const row = result.rows[0];
  if (!row) throw new Error('Consent insert returned no row');
  return row.granted;
}
