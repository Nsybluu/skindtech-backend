import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';

import { closeDatabase, pool } from '../src/db/pool.js';
import type { VerifiedExternalIdentity } from '../src/domain/external-identity.js';
import { AppError } from '../src/errors/app-error.js';
import { loginWithExternalIdentity } from '../src/services/auth.service.js';
import { createLegacyPasswordUser } from './support/test-account.js';

const runIntegrationTests = process.env.RUN_AUTH_INTEGRATION_TESTS === '1';
const emailPrefix = `probe-google-${process.pid}-${Date.now()}`;
const device = { platform: 'ios' as const, deviceName: 'google auth integration test' };

function identity(overrides: Partial<VerifiedExternalIdentity> = {}): VerifiedExternalIdentity {
  return {
    provider: 'google',
    subject: `${emailPrefix}-subject`,
    email: `${emailPrefix}-new@example.test`,
    displayName: 'Google Test User',
    emailAuthoritative: false,
    ...overrides,
  };
}

describe('Google account persistence integration', { skip: !runIntegrationTests }, () => {
  after(async () => {
    await pool.query('DELETE FROM users WHERE email LIKE $1', [`${emailPrefix}-%`]);
    await closeDatabase();
  });

  test('creates a passwordless account and reuses it by Google subject', async () => {
    const googleIdentity = identity();
    const first = await loginWithExternalIdentity(googleIdentity, device);
    const returning = await loginWithExternalIdentity(
      { ...googleIdentity, email: `${emailPrefix}-changed@example.test` },
      device,
    );

    assert.equal(returning.user.id, first.user.id);
    const stored = await pool.query<{
      password_hash: string | null;
      account_count: string;
    }>(
      `
        SELECT u.password_hash, count(a.id)::text AS account_count
        FROM users u
        JOIN auth_accounts a ON a.user_id = u.id
        WHERE u.id = $1
        GROUP BY u.id
      `,
      [first.user.id],
    );
    assert.equal(stored.rows[0]?.password_hash, null);
    assert.equal(stored.rows[0]?.account_count, '1');
  });

  test('auto-links an authoritative Google email to the existing user', async () => {
    const email = `${emailPrefix}-link@gmail.com`;
    const existingId = await createLegacyPasswordUser(email);
    const google = await loginWithExternalIdentity(
      identity({
        subject: `${emailPrefix}-gmail-subject`,
        email,
        emailAuthoritative: true,
      }),
      device,
    );

    assert.equal(google.user.id, existingId);
  });

  test('requires explicit linking for a non-authoritative email collision', async () => {
    const email = `${emailPrefix}-collision@example.test`;
    await createLegacyPasswordUser(email);

    await assert.rejects(
      loginWithExternalIdentity(
        identity({
          subject: `${emailPrefix}-collision-subject`,
          email,
          emailAuthoritative: false,
        }),
        device,
      ),
      (error) => error instanceof AppError && error.code === 'ACCOUNT_LINK_REQUIRED',
    );
  });
});
