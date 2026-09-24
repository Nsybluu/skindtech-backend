import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  deleteAccountSchema,
  MAX_SCAN_SELECTION,
  scanIdSchema,
  scanListQuerySchema,
  scanSelectionSchema,
} from '../src/validation/privacy.schemas.js';

describe('Phase 6 request validation', () => {
  it('coerces bounded pagination and accepts UUID scan ids', () => {
    assert.deepEqual(scanListQuerySchema.parse({ limit: '25' }), { limit: 25 });
    assert.equal(scanListQuerySchema.safeParse({ limit: '51' }).success, false);
    assert.equal(scanIdSchema.safeParse('550e8400-e29b-41d4-a716-446655440000').success, true);
  });

  it('allows passwordless deletion but validates a supplied password', () => {
    assert.deepEqual(deleteAccountSchema.parse({}), {});
    assert.equal(deleteAccountSchema.safeParse({ password: 'short' }).success, false);
  });
});

describe('scan selection request validation', () => {
  const uuid = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;

  it('accepts 1 to 50 distinct uuids', () => {
    assert.equal(scanSelectionSchema.safeParse({ ids: [uuid(1)] }).success, true);
    const fifty = Array.from({ length: MAX_SCAN_SELECTION }, (_, index) => uuid(index + 1));
    assert.equal(scanSelectionSchema.safeParse({ ids: fifty }).success, true);
  });

  it('rejects empty, oversized and missing lists', () => {
    assert.equal(scanSelectionSchema.safeParse({ ids: [] }).success, false);
    const tooMany = Array.from({ length: MAX_SCAN_SELECTION + 1 }, (_, index) => uuid(index + 1));
    assert.equal(scanSelectionSchema.safeParse({ ids: tooMany }).success, false);
    assert.equal(scanSelectionSchema.safeParse({}).success, false);
    assert.equal(scanSelectionSchema.safeParse(undefined).success, false);
    assert.equal(scanSelectionSchema.safeParse({ ids: uuid(1) }).success, false);
  });

  it('rejects invalid uuids and duplicates, including case variants', () => {
    assert.equal(scanSelectionSchema.safeParse({ ids: ['not-a-uuid'] }).success, false);
    assert.equal(scanSelectionSchema.safeParse({ ids: [uuid(1), 'selection'] }).success, false);
    assert.equal(scanSelectionSchema.safeParse({ ids: [uuid(1), uuid(1)] }).success, false);
    const upper = '550E8400-E29B-41D4-A716-446655440000';
    assert.equal(scanSelectionSchema.safeParse({ ids: [upper, upper.toLowerCase()] }).success, false);
    assert.equal(scanSelectionSchema.safeParse({ ids: [null] }).success, false);
  });

  it('rejects unknown fields, so a user id can never be supplied by the client', () => {
    assert.equal(scanSelectionSchema.safeParse({ ids: [uuid(1)], userId: uuid(2) }).success, false);
  });
});

