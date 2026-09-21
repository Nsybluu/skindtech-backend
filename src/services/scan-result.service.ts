import { randomUUID } from 'node:crypto';

import { amountFromTotal, severityFromCounts } from '../domain/grading.js';
import type {
  AcneLesionType,
  AiAnalyzeResponse,
  ScanResult,
} from '../domain/scan.js';

export function toScanResult(
  analysis: AiAnalyzeResponse,
  identity: { id: string; scannedAt: Date } = { id: randomUUID(), scannedAt: new Date() },
): ScanResult {
  const detectedTypes = (Object.entries(analysis.counts) as [AcneLesionType, number][])
    .filter(([, count]) => count > 0)
    .map(([type, count]) => {
      const confidences = analysis.detections
        .filter((detection) => detection.className === type)
        .map((detection) => detection.confidence);

      return {
        type,
        count,
        confidence: confidences.length > 0 ? Math.max(...confidences) : 0,
      };
    });

  return {
    id: identity.id,
    scannedAt: identity.scannedAt.toISOString(),
    modelVersion: analysis.modelVersion,
    image: analysis.image,
    amount: amountFromTotal(analysis.total),
    severity: severityFromCounts(analysis.counts),
    detectedTypes,
    detectionAreas: analysis.detections.map((detection) => ({
      id: detection.id,
      category: detection.category,
      box: detection.box,
    })),
  };
}
