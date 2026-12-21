import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

import { pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { AppError } from '../errors/app-error.js';
import { RESET_CODE_MINUTES, sendPasswordResetEmail, type MailLanguage } from './mail.service.js';
import { hashPassword } from './password.service.js';

/** Wrong guesses allowed per code; the 6-digit code is worthless to a guesser after this. */
export const MAX_RESET_ATTEMPTS = 5;
/** Codes one account can be sent per hour, whoever asks: stops mail bombing a real person. */
export const MAX_CODES_PER_HOUR = 3;

export function generateResetCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

/** Only this is stored. Binding it to the user means a code is useless for any other account. */
export function hashResetCode(userId: string, code: string): string {
  return createHash('sha256').update(`${userId}:${code}`).digest('hex');
}

function sameHash(expectedHex: string, actualHex: string): boolean {
  const expected = Buffer.from(expectedHex.trim(), 'hex');
  const actual = Buffer.from(actualHex, 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

type SendMail = typeof sendPasswordResetEmail;

/**
 * "Forgot password": creates a one-time code and e-mails it. It NEVER tells the caller whether the
 * e-mail belongs to an account: an unknown address, a Google-only account (no password to reset)
 * and a rate-limited one all end the same way, with nothing sent.
 *
 * The caller should not wait for this (the route answers at once), so a known and an unknown
 * address cannot be told apart by how long the answer takes.
 */
export async function requestPasswordReset(
  email: string,
  language: MailLanguage,
  send: SendMail = sendPasswordResetEmail,
): Promise<void> {
  const found = await pool.query<{ id: string; password_hash: string | null }>(
    'SELECT id, password_hash FROM users WHERE email = $1 LIMIT 1',
    [email],
  );
  const user = found.rows[0];
  if (!user?.password_hash) return;

  const code = generateResetCode();
  const stored = await withTransaction(async (client) => {
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    const recent = await client.query<{ count: string }>(
      `
        SELECT count(*)::text AS count
        FROM password_reset_codes
        WHERE user_id = $1 AND created_at > now() - interval '1 hour'
      `,
      [user.id],
    );
    if (Number(recent.rows[0]?.count ?? '0') >= MAX_CODES_PER_HOUR) return false;

    // A new code replaces any earlier one that is still open.
    await client.query('UPDATE password_reset_codes SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [user.id]);
    await client.query(
      `
        INSERT INTO password_reset_codes (user_id, code_hash, expires_at)
        VALUES ($1, $2, now() + make_interval(mins => $3::integer))
      `,
      [user.id, hashResetCode(user.id, code), RESET_CODE_MINUTES],
    );
    return true;
  });
  if (!stored) return;

  try {
    await send(email, code, language);
  } catch (error) {
    // The code exists but nobody got it; the person can ask again. Never log the code itself.
    console.error('Password reset e-mail was not sent:', error instanceof Error ? error.message : error);
  }
}

/**
 * Sets a new password with a valid code, and signs the account out everywhere. Any problem with
 * the e-mail or the code is the same `INVALID_RESET_CODE`, so nothing is revealed about accounts.
 * A wrong guess is counted and stays counted even though the request fails.
 */
export async function resetPassword(email: string, code: string, newPassword: string): Promise<void> {
  // Hashed first, valid code or not, so every outcome takes about the same time.
  const newHash = await hashPassword(newPassword);

  const accepted = await withTransaction(async (client) => {
    const user = await client.query<{ id: string }>('SELECT id FROM users WHERE email = $1 FOR UPDATE', [email]);
    const userId = user.rows[0]?.id;
    if (!userId) return false;

    const open = await client.query<{ id: string; code_hash: string; attempts: number }>(
      `
        SELECT id, code_hash, attempts
        FROM password_reset_codes
        WHERE user_id = $1 AND used_at IS NULL AND expires_at > now()
        ORDER BY created_at DESC, id DESC
        LIMIT 1
        FOR UPDATE
      `,
      [userId],
    );
    const row = open.rows[0];
    if (!row) return false;

    if (!sameHash(row.code_hash, hashResetCode(userId, code))) {
      await client.query(
        `
          UPDATE password_reset_codes
          SET attempts = attempts + 1,
              used_at = CASE WHEN attempts + 1 >= $2::integer THEN now() ELSE used_at END
          WHERE id = $1
        `,
        [row.id, MAX_RESET_ATTEMPTS],
      );
      return false;
    }

    await client.query('UPDATE password_reset_codes SET used_at = now() WHERE id = $1', [row.id]);
    await client.query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [userId, newHash]);
    await client.query(
      `
        UPDATE auth_sessions
        SET revoked_at = now(), revoked_reason = 'password_reset'
        WHERE user_id = $1 AND revoked_at IS NULL
      `,
      [userId],
    );
    return true;
  });

  if (!accepted) throw new AppError(400, 'INVALID_RESET_CODE');
}
