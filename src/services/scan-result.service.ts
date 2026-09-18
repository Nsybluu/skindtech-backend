import { randomUUID } from 'node:crypto';

import type {
  AcneAmount,
  AcneLesionType,
  AiAnalyzeResponse,
  Severity,
} from '../domain/scan.js';

function amountFromTotal(total: number): AcneAmount {
  if (total === 0) return 'none';
  if (total <= 5) return 'mild';
  if (total <= 15) return 'moderate';
  return 'high';
}

function severityFromTotal(total: number): Severity {
  if (total === 0) return 'none';
  if (total <= 5) return 'mild';
  if (total <= 15) return 'moderate';
  return 'severe';
}

export function toScanResult(analysis: AiAnalyzeResponse) {
  const detectedTypes = (Object.entries(analysis.counts) as [AcneLesionType, number][])
    .filter(([, count]) => count > 0)
    .map(([type, count]) => ({
      type,
      count,
      confidence: Math.max(
        ...analysis.detections
          .filter((detection) => detection.className === type)
          .map((detection) => detection.confidence),
      ),
    }));

  return {
    id: randomUUID(),
    scannedAt: new Date().toISOString(),
    modelVersion: analysis.modelVersion,
    image: analysis.image,
    amount: amountFromTotal(analysis.total),
    severity: severityFromTotal(analysis.total),
    detectedTypes,
    detectionAreas: analysis.detections.map((detection) => ({
      id: detection.id,
      category: detection.category,
      box: detection.box,
    })),
  };
}
