import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  aiTrainingConsentSchema,
  skinProfileSchema,
} from '../src/validation/profile.schemas.js';

describe('Phase 4 request validation', () => {
  it('accepts the app skin-profile shape', () => {
    const result = skinProfileSchema.parse({
      skinType: 'combination',
      sensitivity: 'sensitive',
      concerns: ['acne', 'redness'],
      ingredientsToAvoid: 'fragrance, alcohol',
    });
    assert.equal(result.skinType, 'combination');
  });

  it('rejects unknown values, duplicate concerns, and extra fields', () => {
    assert.equal(
      skinProfileSchema.safeParse({
        skinType: 'unknown',
        sensitivity: 'sensitive',
        concerns: [],
        ingredientsToAvoid: '',
      }).success,
      false,
    );
    assert.equal(
      skinProfileSchema.safeParse({
        skinType: 'oily',
        sensitivity: 'notSure',
        concerns: ['acne', 'acne'],
        ingredientsToAvoid: '',
      }).success,
      false,
    );
    assert.equal(aiTrainingConsentSchema.safeParse({ granted: true, other: true }).success, false);
  });
});
