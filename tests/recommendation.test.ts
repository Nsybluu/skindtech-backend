import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { ScanResult } from '../src/domain/scan.js';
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
});
