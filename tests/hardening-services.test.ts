import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { runTransaction } from '../src/db/transaction.js';
import { canViewHealthDetails } from '../src/services/health-details.service.js';

describe('backend hardening helpers', () => {
  it('requires the exact configured token for health details', () => {
    assert.equal(canViewHealthDetails(null, undefined), false);
    assert.equal(canViewHealthDetails('secret-value', undefined), false);
    assert.equal(canViewHealthDetails('secret-value', 'wrong-value'), false);
    assert.equal(canViewHealthDetails('secret-value', 'secret-value'), true);
  });

  it('preserves the original transaction error when rollback also fails', async () => {
    const original = new Error('operation failed');
    const queries: string[] = [];
    const client = {
      async query(sql: string) {
        queries.push(sql);
        if (sql === 'ROLLBACK') throw new Error('rollback failed');
        return { rows: [], rowCount: 0 };
      },
    };
    const originalConsoleError = console.error;
    console.error = () => undefined;
    try {
      await assert.rejects(
        runTransaction(client, async () => {
          throw original;
        }),
        (error: unknown) => error === original,
      );
    } finally {
      console.error = originalConsoleError;
    }
    assert.deepEqual(queries, ['BEGIN', 'ROLLBACK']);
  });
});
