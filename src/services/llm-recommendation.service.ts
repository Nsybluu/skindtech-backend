import { z } from 'zod';

import { env } from '../config/env.js';
import type {
  CareRecommendationContent,
  RecommendationPersonalization,
} from '../domain/recommendation.js';
import type { ScanResult } from '../domain/scan.js';
import type { SkinProfile } from '../domain/skin-profile.js';
import { hasUnsafeText, humanizeCodes, removeCodes } from './llm-text.js';

const localizedTextSchema = z
  .object({
    en: z.string().trim().min(1).max(280),
    th: z.string().trim().min(1).max(280),
  })
  .strict();

const personalizationSchema = z
  .object({
    summary: localizedTextSchema,
    tips: z.array(localizedTextSchema).min(1).max(3),
  })
  .strict();

const ollamaResponseSchema = z.object({
  model: z.string().min(1),
  message: z.object({ content: z.string().min(1) }),
  done: z.boolean(),
});

const outputJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'tips'],
  properties: {
    summary: {
      type: 'object',
      additionalProperties: false,
      required: ['en', 'th'],
      properties: {
        en: { type: 'string', minLength: 1, maxLength: 280 },
        th: { type: 'string', minLength: 1, maxLength: 280 },
      },
    },
    tips: {
      type: 'array',
      minItems: 1,
      maxItems: 3,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['en', 'th'],
        properties: {
          en: { type: 'string', minLength: 1, maxLength: 280 },
          th: { type: 'string', minLength: 1, maxLength: 280 },
        },
      },
    },
  },
} as const;

export type RecommendationLlmInput = {
  scan: Pick<ScanResult, 'amount' | 'severity' | 'detectedTypes'>;
  profile: Pick<SkinProfile, 'skinType' | 'sensitivity' | 'concerns'> | null;
  rules: CareRecommendationContent;
};

export type OllamaRecommendationConfig = {
  baseUrl: string;
  model: string;
  contextLength: number;
  timeoutMs: number;
};

export type LlmRecommendationResult = {
  provider: 'ollama';
  model: string;
  promptVersion: 'recommendation-llm-v1';
  personalization: RecommendationPersonalization;
};

function assertSafePersonalization(value: RecommendationPersonalization): void {
  const text = [
    value.summary.en,
    value.summary.th,
    ...value.tips.flatMap((tip) => [tip.en, tip.th]),
  ].join('\n');
  if (hasUnsafeText(text)) {
    throw new Error('LLM recommendation failed the safety text filter');
  }
}

function promptFor(input: RecommendationLlmInput): string {
  return JSON.stringify({
    task: 'Explain the existing general-care routine in warm, concise English and Thai.',
    constraints: [
      'Do not diagnose or name a disease.',
      'Do not recommend medicines, active ingredients, brands, doses, or percentages.',
      'Do not change the routine or professional-help decision supplied by the rules engine.',
      'Do not mention confidence scores or claim clinical certainty.',
      'Keep every text to one or two short, complete sentences, at most 180 characters.',
      'In the summary, say what matters most for this skin; do not list the routine step by step.',
      'Return only the requested JSON object.',
    ],
    scan: {
      amount: input.scan.amount,
      severity: input.scan.severity,
      detectedTypes: input.scan.detectedTypes.map(({ type, count }) => ({ type, count })),
    },
    profile: input.profile,
    approvedRoutine: humanizeCodes({
      morningSteps: input.rules.morningSteps,
      eveningSteps: input.rules.eveningSteps,
      basics: input.rules.basics,
      habits: input.rules.habits,
      professionalHelp: input.rules.professionalHelp,
    }),
  });
}

export async function requestOllamaRecommendation(
  input: RecommendationLlmInput,
  config: OllamaRecommendationConfig,
  fetchImplementation: typeof fetch = globalThis.fetch,
): Promise<LlmRecommendationResult> {
  const response = await fetchImplementation(`${config.baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: config.model,
      stream: false,
      think: false,
      format: outputJsonSchema,
      options: {
        num_ctx: config.contextLength,
        temperature: 0.2,
      },
      messages: [
        {
          role: 'system',
          content:
            'You personalize a non-medical skin-care explanation. The deterministic rules are authoritative. Never infer identity or unseen image details.',
        },
        { role: 'user', content: promptFor(input) },
      ],
    }),
    signal: AbortSignal.timeout(config.timeoutMs),
  });

  if (!response.ok) {
    throw new Error(`Ollama returned HTTP ${response.status}`);
  }
  const ollamaResponse = ollamaResponseSchema.parse(await response.json());
  if (!ollamaResponse.done) throw new Error('Ollama response was incomplete');

  let parsedContent: unknown;
  try {
    parsedContent = JSON.parse(ollamaResponse.message.content);
  } catch {
    throw new Error('Ollama returned malformed recommendation JSON');
  }
  const raw = personalizationSchema.parse(parsedContent);
  const clean = ({ en, th }: { en: string; th: string }) => ({ en: removeCodes(en), th: removeCodes(th) });
  const personalization = { summary: clean(raw.summary), tips: raw.tips.map(clean) };
  assertSafePersonalization(personalization);
  return {
    provider: 'ollama',
    model: ollamaResponse.model,
    promptVersion: 'recommendation-llm-v1',
    personalization,
  };
}

export async function tryRequestOllamaRecommendation(
  input: RecommendationLlmInput,
  config: OllamaRecommendationConfig,
  fetchImplementation: typeof fetch = globalThis.fetch,
  warn: (message: string) => void = (message) => console.warn(message),
): Promise<LlmRecommendationResult | null> {
  try {
    return await requestOllamaRecommendation(input, config, fetchImplementation);
  } catch (error) {
    warn(
      `LLM recommendation unavailable; retaining deterministic rules: ${
        error instanceof Error ? error.message : 'unknown error'
      }`,
    );
    return null;
  }
}

export async function generateRecommendationPersonalization(
  input: RecommendationLlmInput,
): Promise<LlmRecommendationResult | null> {
  if (env.llmProvider === 'off') return null;

  return tryRequestOllamaRecommendation(input, {
      baseUrl: env.ollamaBaseUrl,
      model: env.ollamaRecommendationModel,
      contextLength: env.ollamaContextLength,
      timeoutMs: env.llmTimeoutMs,
  });
}
