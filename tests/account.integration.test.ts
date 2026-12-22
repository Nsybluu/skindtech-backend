import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';

import { closeDatabase, pool } from '../src/db/pool.js';
import {
  EXPORT_MAX_SCANS,
  exportAccountData,
  updateDisplayName,
} from '../src/services/account.service.js';
import { createTestAccount } from './support/test-account.js';

const runIntegrationTests = process.env.RUN_AUTH_INTEGRATION_TESTS === '1';
const prefix = `probe-account-${process.pid}-${Date.now()}`;
const device = { platform: 'ios' as const, deviceName: 'test phone' };

describe('account management integration', { skip: !runIntegrationTests }, () => {
  after(async () => {
    await pool.query('DELETE FROM users WHERE email LIKE $1', [`${prefix}-%@example.test`]);
    await closeDatabase();
  });

  test('changes the display name', async () => {
    const email = `${prefix}-name@example.test`;
    const session = await createTestAccount(email, device);
    const user = await updateDisplayName(session.user.id, 'Mimi');
    assert.equal(user.displayName, 'Mimi');
    const row = await pool.query<{ display_name: string }>('SELECT display_name FROM users WHERE id = $1', [session.user.id]);
    assert.equal(row.rows[0]?.display_name, 'Mimi');
  });

  test('the export holds only this account\'s own data and none of its secrets', async () => {
    const mine = await createTestAccount(`${prefix}-export@example.test`, device);
    const other = await createTestAccount(`${prefix}-export-other@example.test`, device);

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
});
