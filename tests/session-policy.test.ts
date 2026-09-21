import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { canRetryRotatedSession } from '../src/domain/session-policy.js';

const retryable = {
  revokedReason: 'rotated',
  replacedBySessionId: 'successor-id',
  withinReuseGrace: true,
  familyHasActiveSession: true,
};

describe('canRetryRotatedSession', () => {
  test('allows a recent rotation while its family remains active', () => {
    assert.equal(canRetryRotatedSession(retryable), true);
  });

  test('does not resurrect a family after logout or reuse revocation', () => {
    assert.equal(canRetryRotatedSession({ ...retryable, familyHasActiveSession: false }), false);
  });

  test('rejects sessions outside the grace window', () => {
    assert.equal(canRetryRotatedSession({ ...retryable, withinReuseGrace: false }), false);
  });

  test('requires a rotated session with a recorded successor', () => {
    assert.equal(canRetryRotatedSession({ ...retryable, revokedReason: 'logout' }), false);
    assert.equal(canRetryRotatedSession({ ...retryable, replacedBySessionId: null }), false);
  });
});
