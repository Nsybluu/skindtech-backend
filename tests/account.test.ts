import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { updateAccountProfileSchema } from '../src/validation/account.schemas.js';

describe('account validation', () => {
  it('trims a display name and refuses an empty, huge or control-character one', () => {
    assert.equal(updateAccountProfileSchema.parse({ displayName: '  Mimi  ' }).displayName, 'Mimi');
    assert.equal(updateAccountProfileSchema.safeParse({ displayName: '   ' }).success, false);
    assert.equal(updateAccountProfileSchema.safeParse({ displayName: 'a'.repeat(101) }).success, false);
    assert.equal(updateAccountProfileSchema.safeParse({ displayName: 'bad\u0000name' }).success, false);
    assert.equal(updateAccountProfileSchema.safeParse({ displayName: 'ok', admin: true }).success, false);
  });
});
