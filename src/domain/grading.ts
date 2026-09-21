import type { AcneAmount, AcneLesionType, Severity } from './scan.js';

// Display-only heuristic pending clinical-advisor sign-off. It is not a diagnosis
// or a validated clinical acne grading scale.
const severityWeights: Record<AcneLesionType, number> = {
  comedone: 0.25,
  papule: 1,
  pustule: 2,
  nodule: 3,
};

export function amountFromTotal(total: number): AcneAmount {
  if (total === 0) return 'none';
  if (total <= 5) return 'mild';
  if (total <= 15) return 'moderate';
  return 'high';
}

export function severityFromCounts(counts: Record<AcneLesionType, number>): Severity {
  const score = (Object.entries(counts) as [AcneLesionType, number][]).reduce(
    (total, [type, count]) => total + count * severityWeights[type],
    0,
  );

  if (score === 0) return 'none';
  if (score <= 5) return 'mild';
  if (score <= 15) return 'moderate';
  return 'severe';
}
