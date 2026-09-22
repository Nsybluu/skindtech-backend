import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { closeDatabase, pool } from '../src/db/pool.js';
import type { CareRecommendationContent } from '../src/domain/recommendation.js';
import { AppError } from '../src/errors/app-error.js';
import {
  createChatConversation,
  deleteChatConversation,
  listChatConversations,
  listChatMessages,
  sendChatMessage,
} from '../src/services/chat.service.js';
import { ChatLlmUnavailableError, type ChatLlmInput } from '../src/services/llm-chat.service.js';

const runIntegrationTests = process.env.RUN_AUTH_INTEGRATION_TESTS === '1';
const emailPrefix = `probe-phase10-${process.pid}-${Date.now()}`;

const recommendation: CareRecommendationContent = {
  version: 'rules-v1',
  basedOn: { amount: 'moderate', severity: 'moderate' },
  morningSteps: ['gentle_cleanser', 'lightweight_moisturizer', 'broad_spectrum_sunscreen'],
  eveningSteps: ['gentle_cleanser', 'optional_acne_care_product', 'lightweight_moisturizer'],
  basics: ['gentle_cleanser', 'lightweight_moisturizer', 'non_comedogenic_spf'],
  habits: ['avoid_picking', 'avoid_harsh_scrubs', 'clean_pillowcases_and_phone'],
  professionalHelp: { recommended: false, reasons: ['painful_worsening_or_persistent'] },
  disclaimer: 'general_care_not_diagnosis',
};

describe('Phase 10 AI Chat integration', { skip: !runIntegrationTests }, () => {
  let firstUserId: string;
  let secondUserId: string;
  let firstScanId: string;

  before(async () => {
    const users = await pool.query<{ id: string; email: string }>(
      `
        INSERT INTO users (email, preferred_language)
        VALUES ($1, 'th'), ($2, 'en')
        RETURNING id, email
      `,
      [`${emailPrefix}-first@example.test`, `${emailPrefix}-second@example.test`],
    );
    firstUserId = users.rows.find((row) => row.email.includes('-first@'))!.id;
    secondUserId = users.rows.find((row) => row.email.includes('-second@'))!.id;

    await pool.query(
      `
        INSERT INTO skin_profiles (user_id, skin_type, sensitivity, main_concerns)
        VALUES ($1, 'oily', 'sensitive', ARRAY['acne']::text[])
      `,
      [firstUserId],
    );
    const scan = await pool.query<{ id: string }>(
      `
        INSERT INTO scans (
          user_id, status, acne_count, amount_level, severity, model_name, model_version, completed_at
        ) VALUES ($1, 'completed', 4, 'moderate', 'moderate', 'yolo', 'test-model', now())
        RETURNING id
      `,
      [firstUserId],
    );
    firstScanId = scan.rows[0]!.id;
    await pool.query(
      `
        INSERT INTO scan_detections (scan_id, acne_type, confidence, x, y, width, height)
        VALUES ($1, 'papule', 0.91, 0.1, 0.1, 0.02, 0.02)
      `,
      [firstScanId],
    );
    await pool.query(
      `INSERT INTO recommendations (scan_id, user_id, source, content) VALUES ($1, $2, 'rules', $3)`,
      [firstScanId, firstUserId, recommendation],
    );
  });

  after(async () => {
    await pool.query('DELETE FROM users WHERE email LIKE $1', [`${emailPrefix}-%@example.test`]);
    await closeDatabase();
  });

  test('uses only the owner context and persists an atomic message pair', async () => {
    const conversation = await createChatConversation(firstUserId, firstScanId);
    let captured: ChatLlmInput | null = null;
    const result = await sendChatMessage(
      firstUserId,
      conversation.id,
      { content: 'ผิวช่วงนี้เป็นอย่างไร', language: 'th' },
      async (input) => {
        captured = input;
        return {
          answer: 'ผลล่าสุดอยู่ในระดับปานกลาง ควรดูแลอย่างอ่อนโยนและติดตามต่อเนื่อง',
          urgency: 'routine',
          provider: 'ollama',
          model: 'qwen3:14b',
          promptVersion: 'chat-v1',
        };
      },
    );

    assert.equal(captured?.profile?.skinType, 'oily');
    assert.equal(captured?.scans.length, 1);
    assert.deepEqual(captured?.scans[0]?.detectedTypes, [{ type: 'papule', count: 1 }]);
    assert.equal(result.userMessage.role, 'user');
    assert.equal(result.assistantMessage.safety?.urgency, 'routine');

    const messages = await listChatMessages(firstUserId, conversation.id, { limit: 20 });
    assert.deepEqual(messages.messages.map((message) => message.role), ['user', 'assistant']);
    const conversations = await listChatConversations(firstUserId, { limit: 20 });
    assert.equal(conversations.conversations[0]?.title, 'ผิวช่วงนี้เป็นอย่างไร');

    await assert.rejects(
      listChatMessages(secondUserId, conversation.id, { limit: 20 }),
      (error: unknown) => error instanceof AppError && error.code === 'CHAT_CONVERSATION_NOT_FOUND',
    );
  });

  test('does not persist a partial user message when Ollama is unavailable', async () => {
    const conversation = await createChatConversation(firstUserId);
    await assert.rejects(
      sendChatMessage(
        firstUserId,
        conversation.id,
        { content: 'ช่วยดูประวัติให้หน่อย', language: 'th' },
        async () => {
          throw new ChatLlmUnavailableError('offline');
        },
      ),
      (error: unknown) => error instanceof AppError && error.code === 'CHAT_UNAVAILABLE',
    );
    assert.deepEqual(
      (await listChatMessages(firstUserId, conversation.id, { limit: 20 })).messages,
      [],
    );
    await deleteChatConversation(firstUserId, conversation.id);
  });
});
