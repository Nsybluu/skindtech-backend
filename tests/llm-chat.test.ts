import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { ChatLlmInput } from '../src/services/llm-chat.service.js';
import {
  ChatLlmInvalidResponseError,
  ChatLlmUnavailableError,
  requestOllamaChat,
} from '../src/services/llm-chat.service.js';

const input: ChatLlmInput = {
  language: 'th',
  question: 'ช่วงนี้ควรดูแลผิวอย่างไร',
  profile: { skinType: 'oily', sensitivity: 'sensitive', concerns: ['acne'] },
  scans: [
    {
      scannedAt: '2026-09-22',
      amount: 'moderate',
      severity: 'moderate',
      detectedTypes: [{ type: 'papule', count: 4 }],
      recommendation: null,
    },
  ],
  recentMessages: [{ role: 'user', content: 'ผิวมันขึ้นเล็กน้อย' }],
};

const config = {
  baseUrl: 'http://127.0.0.1:11434',
  model: 'qwen3:14b',
  contextLength: 4_096,
  timeoutMs: 1_000,
};

function ollamaResponse(content: unknown): Response {
  return new Response(
    JSON.stringify({
      model: 'qwen3:14b',
      message: { role: 'assistant', content: JSON.stringify(content) },
      done: true,
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

describe('Ollama AI chat', () => {
  it('sends only minimized structured history plus user-authored chat text', async () => {
    let body = '';
    const result = await requestOllamaChat(input, config, async (_url, init) => {
      body = String(init?.body ?? '');
      return ollamaResponse({
        answer: 'เน้นการดูแลอย่างอ่อนโยนและติดตามการเปลี่ยนแปลงอย่างสม่ำเสมอ',
        urgency: 'routine',
      });
    });

    assert.equal(result.model, 'qwen3:14b');
    assert.equal(result.urgency, 'routine');
    const request = JSON.parse(body) as {
      format: { additionalProperties: boolean };
      messages: Array<{ role: string; content: string }>;
    };
    assert.equal(request.format.additionalProperties, false);
    const payloadText = request.messages.find((message) => message.role === 'user')?.content;
    assert.ok(payloadText);
    const payload = JSON.parse(payloadText) as {
      scanHistory: Array<{ detectedTypes: Array<Record<string, unknown>> }>;
    };
    assert.deepEqual(Object.keys(payload.scanHistory[0]?.detectedTypes[0] ?? {}).sort(), [
      'count',
      'type',
    ]);
    assert.doesNotMatch(
      payloadText,
      /"(?:userId|email|image|confidence|ingredientsToAvoid)"\s*:/,
    );
  });

  it('rejects medically prescriptive output', async () => {
    await assert.rejects(
      requestOllamaChat(input, config, async () =>
        ollamaResponse({ answer: 'Use a prescription and ask for the dosage.', urgency: 'routine' }),
      ),
      ChatLlmInvalidResponseError,
    );
  });

  it('classifies provider HTTP failures as unavailable', async () => {
    await assert.rejects(
      requestOllamaChat(input, config, async () => new Response('{}', { status: 503 })),
      ChatLlmUnavailableError,
    );
  });
});
