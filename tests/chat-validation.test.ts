import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  chatListQuerySchema,
  createChatConversationSchema,
  sendChatMessageSchema,
} from '../src/validation/chat.schemas.js';

describe('Phase 10 chat validation', () => {
  it('normalizes chat messages and defaults to Thai', () => {
    assert.deepEqual(sendChatMessageSchema.parse({ content: '  สวัสดี  ' }), {
      content: 'สวัสดี',
      language: 'th',
    });
  });

  it('rejects oversized messages and unknown fields', () => {
    assert.throws(() => sendChatMessageSchema.parse({ content: 'x'.repeat(1_001) }));
    assert.throws(() => createChatConversationSchema.parse({ extra: true }));
  });

  it('bounds pagination', () => {
    assert.deepEqual(chatListQuerySchema.parse({}), { limit: 20 });
    assert.throws(() => chatListQuerySchema.parse({ limit: 51 }));
  });
});
