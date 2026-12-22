import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { ScanResult } from '../src/domain/scan.js';
import { skinConcerns, skinTypes, type SkinProfile } from '../src/domain/skin-profile.js';
import { buildCareRecommendation } from '../src/services/recommendation.service.js';

function scan(overrides: Partial<ScanResult> = {}): ScanResult {
  return {
    id: 'scan-id',
    scannedAt: new Date(0).toISOString(),
    modelVersion: 'test',
    skinProfileSnapshot: null,
    amount: 'none',
    severity: 'none',
    detectedTypes: [],
    detectionAreas: [],
    ...overrides,
  };
}

describe('care recommendation rules', () => {
  it('keeps a clear-skin routine simple and gentle', () => {
    const recommendation = buildCareRecommendation(scan());
    assert.deepEqual(recommendation.eveningSteps, [
      'gentle_cleanser',
      'lightweight_moisturizer',
    ]);
    assert.equal(recommendation.professionalHelp.recommended, false);
    assert.equal(recommendation.disclaimer, 'general_care_not_diagnosis');
  });

  it('flags severe or nodular patterns for professional help without diagnosing', () => {
    const recommendation = buildCareRecommendation(
      scan({
        amount: 'moderate',
        severity: 'severe',
        detectedTypes: [{ type: 'nodule', count: 2, confidence: 0.9 }],
      }),
    );
    assert.ok(recommendation.eveningSteps.includes('optional_acne_care_product'));
    assert.equal(recommendation.professionalHelp.recommended, true);
    assert.deepEqual(recommendation.professionalHelp.reasons, [
      'severe_pattern',
      'nodules_detected',
      'painful_worsening_or_persistent',
    ]);
  });

  const profile = (overrides: Partial<SkinProfile> = {}): SkinProfile => ({
    skinType: 'oily',
    sensitivity: 'notSensitive',
    concerns: [],
    ingredientsToAvoid: '',
    ...overrides,
  });

  it('gives every skin type its own advice, and none without a profile', () => {
    assert.equal('profileTips' in buildCareRecommendation(scan(), null), false);
    const tips = skinTypes.map(
      (skinType) => buildCareRecommendation(scan(), profile({ skinType })).profileTips?.[0],
    );
    assert.equal(new Set(tips).size, skinTypes.length);
  });

  it('adds sensitivity, concern and ingredient tips without duplicates', () => {
    const { profileTips } = buildCareRecommendation(
      scan(),
      profile({
        skinType: 'dry',
        sensitivity: 'sensitive',
        concerns: [...skinConcerns],
        ingredientsToAvoid: 'fragrance',
      }),
    );
    assert.deepEqual(profileTips, [
      'dry_richer_moisturizer',
      'sensitive_one_new_product',
      'excess_oil_no_overwashing',
      'dryness_moisturize_after_washing',
      'redness_avoid_irritation',
      'acne_marks_daily_sunscreen',
      'check_avoided_ingredients',
    ]);
  });

  it('never copies the ingredient text, which would reach the language model through chat', () => {
    const content = buildCareRecommendation(scan(), profile({ ingredientsToAvoid: 'my secret text' }));
    assert.ok(!JSON.stringify(content).includes('my secret text'));
    assert.equal(buildCareRecommendation(scan(), profile({ ingredientsToAvoid: '  ' })).profileTips?.length, 1);
  });
});
