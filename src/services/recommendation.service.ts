import { pool } from '../db/pool.js';
import type {
  CareRecommendation,
  CareRecommendationContent,
  ProfileTip,
} from '../domain/recommendation.js';
import type { ScanResult } from '../domain/scan.js';
import type { SkinConcern, SkinProfile, SkinType } from '../domain/skin-profile.js';
import { AppError } from '../errors/app-error.js';
import { generateRecommendationPersonalization } from './llm-recommendation.service.js';

const skinTypeTips: Record<SkinType, ProfileTip> = {
  oily: 'oily_light_moisturizer',
  dry: 'dry_richer_moisturizer',
  combination: 'combination_adjust_by_area',
  normal: 'normal_keep_simple',
  notSure: 'unsure_start_simple',
};

/** `acne` has no tip of its own: the routine itself already answers it. */
const concernTips: Partial<Record<SkinConcern, ProfileTip>> = {
  excessOil: 'excess_oil_no_overwashing',
  dryness: 'dryness_moisturize_after_washing',
  redness: 'redness_avoid_irritation',
  acneMarks: 'acne_marks_daily_sunscreen',
};

/**
 * Only keys leave this function. The ingredient text itself must not be put in the content: the
 * content is part of the chat context sent to the language model.
 */
export function buildProfileTips(profile: SkinProfile): ProfileTip[] {
  const tips: ProfileTip[] = [skinTypeTips[profile.skinType]];
  if (profile.sensitivity === 'sensitive') tips.push('sensitive_one_new_product');
  for (const concern of profile.concerns) {
    const tip = concernTips[concern];
    if (tip) tips.push(tip);
  }
  if (profile.ingredientsToAvoid.trim() !== '') tips.push('check_avoided_ingredients');
  return tips;
}

export function buildCareRecommendation(
  result: ScanResult,
  profile: SkinProfile | null = null,
): CareRecommendationContent {
  const hasVisibleAcne = result.amount !== 'none';
  const hasNodules = result.detectedTypes.some(
    (detected) => detected.type === 'nodule' && detected.count > 0,
  );
  const professionalReasons: CareRecommendationContent['professionalHelp']['reasons'] = [];
  if (result.severity === 'severe') professionalReasons.push('severe_pattern');
  if (hasNodules) professionalReasons.push('nodules_detected');
  professionalReasons.push('painful_worsening_or_persistent');

  return {
    version: 'rules-v1',
    basedOn: { amount: result.amount, severity: result.severity },
    morningSteps: [
      'gentle_cleanser',
      'lightweight_moisturizer',
      'broad_spectrum_sunscreen',
    ],
    eveningSteps: [
      'gentle_cleanser',
      ...(hasVisibleAcne ? (['optional_acne_care_product'] as const) : []),
      'lightweight_moisturizer',
    ],
    basics: ['gentle_cleanser', 'lightweight_moisturizer', 'non_comedogenic_spf'],
    habits: ['avoid_picking', 'avoid_harsh_scrubs', 'clean_pillowcases_and_phone'],
    professionalHelp: {
      recommended: result.severity === 'severe' || hasNodules,
      reasons: professionalReasons,
    },
    disclaimer: 'general_care_not_diagnosis',
    ...(profile ? { profileTips: buildProfileTips(profile) } : {}),
  };
}

type RecommendationRow = {
  id: string;
  scan_id: string;
  source: 'rules' | 'llm';
  content: CareRecommendationContent;
  created_at: Date;
};

export async function enhanceCareRecommendation(
  userId: string,
  scanId: string,
  scan: ScanResult,
  profile: SkinProfile | null,
  rules: CareRecommendationContent,
): Promise<boolean> {
  const generated = await generateRecommendationPersonalization({
    scan,
    profile: profile
      ? {
          skinType: profile.skinType,
          sensitivity: profile.sensitivity,
          concerns: profile.concerns,
        }
      : null,
    rules,
  });
  if (!generated) return false;

  try {
    await pool.query(
      `
        INSERT INTO recommendations (
          scan_id, user_id, source, content, llm_provider, model_name, prompt_version
        )
        VALUES ($1, $2, 'llm', $3, $4, $5, $6)
      `,
      [
        scanId,
        userId,
        {
          ...rules,
          version: 'rules-v1+llm-v1',
          personalization: generated.personalization,
        } satisfies CareRecommendationContent,
        generated.provider,
        generated.model,
        generated.promptVersion,
      ],
    );
    return true;
  } catch (error) {
    console.warn(
      'Could not persist LLM recommendation; retaining deterministic rules:',
      error instanceof Error ? error.message : 'unknown error',
    );
    return false;
  }
}

export async function getCareRecommendation(
  userId: string,
  scanId: string,
): Promise<CareRecommendation> {
  const result = await pool.query<RecommendationRow>(
    `
      SELECT r.id, r.scan_id, r.source, r.content, r.created_at
      FROM recommendations r
      JOIN scans s ON s.id = r.scan_id
      WHERE r.scan_id = $1 AND r.user_id = $2 AND s.user_id = $2
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT 1
    `,
    [scanId, userId],
  );
  const row = result.rows[0];
  if (!row) throw new AppError(404, 'RECOMMENDATION_NOT_FOUND');
  return {
    id: row.id,
    scanId: row.scan_id,
    source: row.source,
    content: row.content,
    createdAt: row.created_at.toISOString(),
  };
}
