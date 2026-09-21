import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  deleteAccountSchema,
  scanIdSchema,
  scanListQuerySchema,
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
