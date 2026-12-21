import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { closeDatabase, pool } from '../src/db/pool.js';
import { AppError } from '../src/errors/app-error.js';
import {
  changePassword,
  EXPORT_MAX_SCANS,
  exportAccountData,
  updateDisplayName,
} from '../src/services/account.service.js';
import { loginWithEmail, registerWithEmail } from '../src/services/auth.service.js';
import {
  MAX_CODES_PER_HOUR,
  MAX_RESET_ATTEMPTS,
  requestPasswordReset,
  resetPassword,
} from '../src/services/password-reset.service.js';
import { verifyAccessToken } from '../src/services/token.service.js';

const runIntegrationTests = process.env.RUN_AUTH_INTEGRATION_TESTS === '1';
const prefix = `probe-account-${process.pid}-${Date.now()}`;
const device = { platform: 'ios' as const, deviceName: 'test phone' };

async function expectError(promise: Promise<unknown>, status: number, code: string) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof AppError, `expected AppError, got ${String(error)}`);
    assert.equal(error.statusCode, status);
    assert.equal(error.code, code);
    return true;
  });
}

describe('account management integration', { skip: !runIntegrationTests }, () => {
  before(async () => {
    // Nothing to prepare: every test registers its own user.
  });

  after(async () => {
    await pool.query('DELETE FROM users WHERE email LIKE $1', [`${prefix}-%@example.test`]);
    await closeDatabase();
  });

  test('changes the display name', async () => {
    const email = `${prefix}-name@example.test`;
    const session = await registerWithEmail(email, 'first-password-1', device);
    const user = await updateDisplayName(session.user.id, 'Mimi');
    assert.equal(user.displayName, 'Mimi');
    const row = await pool.query<{ display_name: string }>('SELECT display_name FROM users WHERE id = $1', [session.user.id]);
    assert.equal(row.rows[0]?.display_name, 'Mimi');
  });

  test('changes the password, keeps this device signed in and signs the others out', async () => {
    const email = `${prefix}-pw@example.test`;
    const first = await registerWithEmail(email, 'first-password-1', device);
    const second = await loginWithEmail(email, 'first-password-1', { platform: 'android' });
    const firstSession = (await verifyAccessToken(first.accessToken)).sessionId;
    const secondSession = (await verifyAccessToken(second.accessToken)).sessionId;

    await expectError(changePassword(first.user.id, firstSession, 'wrong-password', 'second-password-2'), 401, 'INVALID_CREDENTIALS');

    await changePassword(first.user.id, firstSession, 'first-password-1', 'second-password-2');
    const sessions = await pool.query<{ id: string; revoked_at: Date | null; revoked_reason: string | null }>(
      'SELECT id, revoked_at, revoked_reason FROM auth_sessions WHERE user_id = $1',
      [first.user.id],
    );
    const byId = new Map(sessions.rows.map((row) => [row.id, row]));
    assert.equal(byId.get(firstSession)?.revoked_at, null, 'the device that changed it stays signed in');
    assert.equal(byId.get(secondSession)?.revoked_reason, 'password_changed');

    await expectError(loginWithEmail(email, 'first-password-1', device), 401, 'INVALID_CREDENTIALS');
    assert.ok((await loginWithEmail(email, 'second-password-2', device)).accessToken);
  });

  test('a Google-only account has no password to change', async () => {
    const created = await pool.query<{ id: string }>(
      `INSERT INTO users (email) VALUES ($1) RETURNING id`,
      [`${prefix}-google@example.test`],
    );
    await expectError(changePassword(created.rows[0]!.id, randomSession, 'x', 'long-enough-1'), 409, 'PASSWORD_NOT_SET');
  });

  describe('forgot password', () => {
    test('a valid code sets a new password, signs every device out and works only once', async () => {
      const email = `${prefix}-reset@example.test`;
      const registered = await registerWithEmail(email, 'old-password-1', device);
      const sent: Array<{ to: string; code: string; language: string }> = [];
      await requestPasswordReset(email, 'en', async (to, code, language) => void sent.push({ to, code, language }));
      assert.equal(sent.length, 1);
      assert.equal(sent[0]?.to, email);
      assert.match(sent[0]!.code, /^\d{6}$/);

      const stored = await pool.query<{ code_hash: string }>('SELECT code_hash FROM password_reset_codes WHERE user_id = $1', [registered.user.id]);
      assert.ok(!JSON.stringify(stored.rows).includes(sent[0]!.code), 'the code itself is never stored');

      await resetPassword(email, sent[0]!.code, 'brand-new-pass-3');
      assert.ok((await loginWithEmail(email, 'brand-new-pass-3', device)).accessToken);
      await expectError(loginWithEmail(email, 'old-password-1', device), 401, 'INVALID_CREDENTIALS');

      const active = await pool.query('SELECT 1 FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL AND revoked_reason IS NULL AND created_at < now() - interval \'0 seconds\' AND id = $2', [
        registered.user.id,
        (await verifyAccessToken(registered.accessToken)).sessionId,
      ]);
      assert.equal(active.rowCount, 0, 'the session from before the reset is revoked');

      await expectError(resetPassword(email, sent[0]!.code, 'another-pass-4'), 400, 'INVALID_RESET_CODE');
    });

    test('a wrong code is counted and the code dies after too many guesses', async () => {
      const email = `${prefix}-guess@example.test`;
      await registerWithEmail(email, 'old-password-1', device);
      let code = '';
      await requestPasswordReset(email, 'th', async (_to, value) => void (code = value));
      const wrong = code === '000000' ? '111111' : '000000';

      for (let attempt = 0; attempt < MAX_RESET_ATTEMPTS; attempt += 1) {
        await expectError(resetPassword(email, wrong, 'brand-new-pass-3'), 400, 'INVALID_RESET_CODE');
      }
      // Even the RIGHT code is useless now.
      await expectError(resetPassword(email, code, 'brand-new-pass-3'), 400, 'INVALID_RESET_CODE');
      assert.ok((await loginWithEmail(email, 'old-password-1', device)).accessToken, 'the password did not change');
    });

    test('a newer code replaces the older one', async () => {
      const email = `${prefix}-newer@example.test`;
      await registerWithEmail(email, 'old-password-1', device);
      const codes: string[] = [];
      await requestPasswordReset(email, 'en', async (_to, code) => void codes.push(code));
      await requestPasswordReset(email, 'en', async (_to, code) => void codes.push(code));
      if (codes[0] !== codes[1]) await expectError(resetPassword(email, codes[0]!, 'brand-new-pass-3'), 400, 'INVALID_RESET_CODE');
      await resetPassword(email, codes[1]!, 'brand-new-pass-3');
    });

    test('an unknown address, a Google-only account and a rate-limited one all send nothing and reveal nothing', async () => {
      const sent: string[] = [];
      const send = async (to: string) => void sent.push(to);

      await requestPasswordReset(`${prefix}-nobody@example.test`, 'en', send);
      await pool.query('INSERT INTO users (email) VALUES ($1)', [`${prefix}-gonly@example.test`]);
      await requestPasswordReset(`${prefix}-gonly@example.test`, 'en', send);
      assert.deepEqual(sent, []);

      const email = `${prefix}-limit@example.test`;
      await registerWithEmail(email, 'old-password-1', device);
      for (let index = 0; index < MAX_CODES_PER_HOUR + 2; index += 1) await requestPasswordReset(email, 'en', send);
      assert.equal(sent.length, MAX_CODES_PER_HOUR);

      await expectError(resetPassword(`${prefix}-nobody@example.test`, '123456', 'brand-new-pass-3'), 400, 'INVALID_RESET_CODE');
    });

    test('an expired code is refused', async () => {
      const email = `${prefix}-expired@example.test`;
      const registered = await registerWithEmail(email, 'old-password-1', device);
      let code = '';
      await requestPasswordReset(email, 'en', async (_to, value) => void (code = value));
      await pool.query(
        `UPDATE password_reset_codes SET created_at = now() - interval '30 minutes', expires_at = now() - interval '15 minutes' WHERE user_id = $1`,
        [registered.user.id],
      );
      await expectError(resetPassword(email, code, 'brand-new-pass-3'), 400, 'INVALID_RESET_CODE');
    });

    test('a failed e-mail does not break the request', async () => {
      const email = `${prefix}-nomail@example.test`;
      await registerWithEmail(email, 'old-password-1', device);
      await requestPasswordReset(email, 'en', async () => {
        throw new Error('mail down');
      });
    });
  });

  test('the export holds only this account\'s own data and none of its secrets', async () => {
    const mine = await registerWithEmail(`${prefix}-export@example.test`, 'old-password-1', device);
    const other = await registerWithEmail(`${prefix}-export-other@example.test`, 'old-password-1', device);

    await pool.query(
      `INSERT INTO skin_profiles (user_id, skin_type, sensitivity, main_concerns, ingredients_to_avoid)
       VALUES ($1, 'oily', 'sensitive', ARRAY['acne']::text[], ARRAY['fragrance']::text[])`,
      [mine.user.id],
    );
    const scan = await pool.query<{ id: string }>(
      `INSERT INTO scans (user_id, status, acne_count, amount_level, severity, model_name, model_version, completed_at)
       VALUES ($1, 'completed', 3, 'mild', 'mild', 'yolo', 'test', now()) RETURNING id`,
      [mine.user.id],
    );
    await pool.query(
      `INSERT INTO scan_detections (scan_id, acne_type, confidence, x, y, width, height) VALUES ($1, 'papule', 0.9, 0.1, 0.1, 0.02, 0.02)`,
      [scan.rows[0]!.id],
    );
    await pool.query(
      `INSERT INTO scans (user_id, status, acne_count, amount_level, severity, completed_at) VALUES ($1, 'completed', 9, 'high', 'severe', now())`,
      [other.user.id],
    );
    const chat = await pool.query<{ id: string }>(`INSERT INTO chat_conversations (user_id, title) VALUES ($1, 'Hi') RETURNING id`, [mine.user.id]);
    await pool.query(`INSERT INTO chat_messages (conversation_id, role, content) VALUES ($1, 'user', 'my question')`, [chat.rows[0]!.id]);

    const data = await exportAccountData(mine.user.id);
    assert.equal(data.format, 'skindtech-export-v1');
    assert.equal(data.account.email, `${prefix}-export@example.test`);
    assert.equal(data.skinProfile?.skinType, 'oily');
    assert.deepEqual(data.skinProfile?.ingredientsToAvoid, ['fragrance']);
    assert.equal(data.scans.length, 1);
    assert.equal(data.scans[0]?.detections.length, 1);
    assert.equal(data.scans[0]?.detections[0]?.type, 'papule');
    assert.equal(data.chat[0]?.messages[0]?.content, 'my question');
    assert.deepEqual(data.truncated, { scans: false, messages: false });
    assert.ok(EXPORT_MAX_SCANS > 0);

    const text = JSON.stringify(data);
    assert.doesNotMatch(text, /password_hash|argon2|refresh|token_hash|storage_key/i);
    assert.ok(!text.includes(`${prefix}-export-other`), 'nothing of the other account');
  });

  test('deleting the account removes its reset codes too', async () => {
    const email = `${prefix}-cascade@example.test`;
    const registered = await registerWithEmail(email, 'old-password-1', device);
    await requestPasswordReset(email, 'en', async () => undefined);
    const before = await pool.query('SELECT 1 FROM password_reset_codes WHERE user_id = $1', [registered.user.id]);
    assert.equal(before.rowCount, 1);
    await pool.query('DELETE FROM users WHERE id = $1', [registered.user.id]);
    const after = await pool.query('SELECT 1 FROM password_reset_codes WHERE user_id = $1', [registered.user.id]);
    assert.equal(after.rowCount, 0);
  });
});

const randomSession = '11111111-1111-4111-8111-111111111111';
