import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { CareRecommendationContent } from '../src/domain/recommendation.js';
import {
  requestOllamaRecommendation,
  tryRequestOllamaRecommendation,
  type RecommendationLlmInput,
} from '../src/services/llm-recommendation.service.js';

const rules: CareRecommendationContent = {
  version: 'rules-v1',
  basedOn: { amount: 'moderate', severity: 'moderate' },
  morningSteps: ['gentle_cleanser', 'lightweight_moisturizer', 'broad_spectrum_sunscreen'],
  eveningSteps: ['gentle_cleanser', 'optional_acne_care_product', 'lightweight_moisturizer'],
  basics: ['gentle_cleanser', 'lightweight_moisturizer', 'non_comedogenic_spf'],
  habits: ['avoid_picking', 'avoid_harsh_scrubs', 'clean_pillowcases_and_phone'],
  professionalHelp: {
    recommended: false,
    reasons: ['painful_worsening_or_persistent'],
  },
  disclaimer: 'general_care_not_diagnosis',
};

const input: RecommendationLlmInput = {
  scan: {
    amount: 'moderate',
    severity: 'moderate',
    detectedTypes: [{ type: 'papule', count: 4, confidence: 0.91 }],
  },
  profile: {
    skinType: 'oily',
    sensitivity: 'sensitive',
    concerns: ['acne', 'redness'],
  },
  rules,
};

const config = {
  baseUrl: 'http://127.0.0.1:11434',
  model: 'gemma4:12b',
  contextLength: 4_096,
  timeoutMs: 1_000,
};

function ollamaResponse(content: unknown): Response {
  return new Response(
    JSON.stringify({
      model: 'gemma4:12b',
      message: { role: 'assistant', content: JSON.stringify(content) },
      done: true,
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

describe('Ollama recommendation personalization', () => {
  it('uses structured JSON and excludes identity, image, and confidence data', async () => {
    let requestBody = '';
    const result = await requestOllamaRecommendation(input, config, async (_url, init) => {
      requestBody = String(init?.body ?? '');
      return ollamaResponse({
        summary: {
          en: 'Keep the routine gentle and consistent.',
          th: 'ดูแลผิวอย่างอ่อนโยนและสม่ำเสมอ',
        },
        tips: [
          {
            en: 'Avoid picking and give the routine time.',
            th: 'หลีกเลี่ยงการแกะและให้เวลากับกิจวัตร',
          },
        ],
      });
    });

    assert.equal(result.model, 'gemma4:12b');
    assert.equal(result.personalization.tips.length, 1);
    const parsedRequest = JSON.parse(requestBody) as {
      format: { additionalProperties: boolean };
      messages: Array<{ role: string; content: string }>;
    };
    assert.equal(parsedRequest.format.additionalProperties, false);
    const userMessage = parsedRequest.messages.find((message) => message.role === 'user');
    assert.ok(userMessage);
    const userPayload = JSON.parse(userMessage.content) as {
      scan: { detectedTypes: Array<Record<string, unknown>> };
      profile: Record<string, unknown>;
    };
    assert.deepEqual(Object.keys(userPayload.scan.detectedTypes[0] ?? {}).sort(), [
      'count',
      'type',
    ]);
    assert.deepEqual(Object.keys(userPayload.profile).sort(), [
      'concerns',
      'sensitivity',
      'skinType',
    ]);
    assert.doesNotMatch(userMessage.content, /email|userId|image|ingredientsToAvoid/);
  });

  it('rejects malformed or medically prescriptive output so rules can remain active', async () => {
    await assert.rejects(
      requestOllamaRecommendation(input, config, async () =>
        ollamaResponse({
          summary: { en: 'This diagnosis needs a prescription.', th: 'ควรใช้ใบสั่งยา' },
          tips: [{ en: 'Ask for a dosage.', th: 'ถามปริมาณยา' }],
        }),
      ),
      /safety text filter/,
    );
  });

  it('rejects non-JSON model output', async () => {
    await assert.rejects(
      requestOllamaRecommendation(input, config, async () =>
        new Response(
          JSON.stringify({
            model: 'gemma4:12b',
            message: { role: 'assistant', content: 'not json' },
            done: true,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
      /malformed recommendation JSON/,
    );
  });

  it('returns null on provider failure so deterministic rules remain available', async () => {
    const warnings: string[] = [];
    const result = await tryRequestOllamaRecommendation(
      input,
      config,
      async () => new Response('{}', { status: 503 }),
      (message) => warnings.push(message),
    );

    assert.equal(result, null);
    assert.match(warnings[0] ?? '', /retaining deterministic rules/);
  });
});
