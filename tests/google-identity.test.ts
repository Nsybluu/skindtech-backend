import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { AppError } from '../src/errors/app-error.js';
import {
  assertGoogleAuthorizedParty,
  googleIdentityFromClaims,
} from '../src/services/google-identity.service.js';

describe('googleIdentityFromClaims', () => {
  test('normalizes a verified Gmail identity as authoritative', () => {
    const identity = googleIdentityFromClaims({
      sub: 'google-subject',
      email: 'Person@Gmail.com ',
      email_verified: true,
      name: '  Example Person  ',
    });

    assert.deepEqual(identity, {
      provider: 'google',
      subject: 'google-subject',
      email: 'person@gmail.com',
      displayName: 'Example Person',
      emailAuthoritative: true,
    });
  });

  test('treats a hosted Workspace identity as authoritative', () => {
    const identity = googleIdentityFromClaims({
      sub: 'workspace-subject',
      email: 'person@example.org',
      email_verified: true,
      hd: 'example.org',
    });
    assert.equal(identity.emailAuthoritative, true);
  });

  test('does not auto-link a third-party email address', () => {
    const identity = googleIdentityFromClaims({
      sub: 'third-party-subject',
      email: 'person@example.org',
      email_verified: true,
    });
    assert.equal(identity.emailAuthoritative, false);
  });

  test('rejects missing, malformed, or unverified identity claims', () => {
    const invalidClaims = [
      { email: 'person@gmail.com', email_verified: true },
      { sub: 'subject', email: 'not-an-email', email_verified: true },
      { sub: 'subject', email: 'person@gmail.com', email_verified: false },
    ];

    for (const claims of invalidClaims) {
      assert.throws(
        () => googleIdentityFromClaims(claims),
        (error) => error instanceof AppError && error.code === 'INVALID_GOOGLE_TOKEN',
      );
    }
  });

  test('requires azp to match an allowed OAuth client when present', () => {
    assert.doesNotThrow(() => {
      assertGoogleAuthorizedParty({ azp: 'ios-client-id' }, ['web-client-id', 'ios-client-id']);
    });
    assert.throws(
      () => assertGoogleAuthorizedParty({ azp: 'attacker-client-id' }, ['web-client-id']),
      (error) => error instanceof AppError && error.code === 'INVALID_GOOGLE_TOKEN',
    );
  });
});
