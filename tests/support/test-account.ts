import type { AuthResult, DeviceInfo } from '../../src/domain/auth.js';
import { pool } from '../../src/db/pool.js';
import { loginWithExternalIdentity } from '../../src/services/auth.service.js';

/** A signed-in user, made the way the app makes one but without asking Google for a token. */
export function createTestAccount(
  email: string,
  device: DeviceInfo = { platform: 'ios', deviceName: 'integration test' },
): Promise<AuthResult> {
  return loginWithExternalIdentity(
    { provider: 'google', subject: `test-${email}`, email, emailAuthoritative: false },
    device,
  );
}

/** An account from before Google-only sign-in: it has no Google identity yet. */
export async function createUserWithoutGoogle(email: string): Promise<string> {
  const result = await pool.query<{ id: string }>(
    'INSERT INTO users (email) VALUES ($1) RETURNING id',
    [email],
  );
  return result.rows[0]!.id;
}
