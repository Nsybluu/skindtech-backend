import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { amountFromTotal, severityFromCounts } from '../src/domain/grading.js';
import type { AcneLesionType } from '../src/domain/scan.js';

function grade(counts: Record<AcneLesionType, number>) {
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  return { amount: amountFromTotal(total), severity: severityFromCounts(counts) };
}

describe('display-only scan grading heuristic', () => {
  it('keeps amount count-based while weighting inflammatory severity', () => {
    assert.deepEqual(grade({ comedone: 0, papule: 0, pustule: 0, nodule: 0 }), {
      amount: 'none',
      severity: 'none',
    });
    assert.deepEqual(grade({ comedone: 3, papule: 0, pustule: 0, nodule: 0 }), {
      amount: 'mild',
      severity: 'mild',
    });
    assert.deepEqual(grade({ comedone: 0, papule: 8, pustule: 2, nodule: 0 }), {
      amount: 'moderate',
      severity: 'moderate',
    });
    assert.deepEqual(grade({ comedone: 38, papule: 1, pustule: 2, nodule: 0 }), {
      amount: 'high',
      severity: 'moderate',
    });
    assert.deepEqual(grade({ comedone: 0, papule: 0, pustule: 6, nodule: 2 }), {
      amount: 'moderate',
      severity: 'severe',
    });
  });
});
