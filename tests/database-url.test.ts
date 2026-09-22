import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { readRequiredPostgresUrl } from '../src/config/database-url.js';

describe('database URL configuration', () => {
  it('accepts PostgreSQL connection URLs', () => {
    const previous = process.env.TEST_DATABASE_URL;
    process.env.TEST_DATABASE_URL = 'postgresql://user:password@127.0.0.1:5432/database';
    try {
      assert.equal(
        readRequiredPostgresUrl('TEST_DATABASE_URL'),
        process.env.TEST_DATABASE_URL,
      );
    } finally {
      if (previous === undefined) delete process.env.TEST_DATABASE_URL;
      else process.env.TEST_DATABASE_URL = previous;
    }
  });

  it('rejects missing and non-PostgreSQL values', () => {
    const previous = process.env.TEST_DATABASE_URL;
    delete process.env.TEST_DATABASE_URL;
    try {
      assert.throws(() => readRequiredPostgresUrl('TEST_DATABASE_URL'), /is required/);
      process.env.TEST_DATABASE_URL = 'https://example.test/database';
      assert.throws(() => readRequiredPostgresUrl('TEST_DATABASE_URL'), /must use/);
    } finally {
      if (previous === undefined) delete process.env.TEST_DATABASE_URL;
      else process.env.TEST_DATABASE_URL = previous;
    }
  });
});
