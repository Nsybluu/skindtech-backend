import { randomUUID } from 'node:crypto';

import { withTransaction } from '../db/transaction.js';
import type { AiAnalyzeResponse, ScanResult } from '../domain/scan.js';
import type { SkinProfile } from '../domain/skin-profile.js';
import {
  buildCareRecommendation,
  enhanceCareRecommendation,
} from './recommendation.service.js';
import { toScanResult } from './scan-result.service.js';

export async function persistCompletedScan(
  userId: string,
  analysis: AiAnalyzeResponse,
  skinProfileSnapshot: SkinProfile | null,
): Promise<ScanResult> {
  const scanId = randomUUID();
  const completedAt = new Date();
  const persistedAnalysis: AiAnalyzeResponse = {
    ...analysis,
    detections: analysis.detections.map((detection) => ({
      ...detection,
      id: randomUUID(),
    })),
  };
  const result = toScanResult(
    persistedAnalysis,
    { id: scanId, scannedAt: completedAt },
    skinProfileSnapshot,
  );
  const rulesRecommendation = buildCareRecommendation(result, skinProfileSnapshot);

  await withTransaction(async (client) => {
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
    await client.query(
      `
        INSERT INTO scans (
          id, user_id, status, acne_count, amount_level, severity,
          model_name, model_version, skin_profile_snapshot, image_width, image_height,
          started_at, completed_at, created_at
        )
        VALUES ($1, $2, 'completed', $3, $4, $5, $6, $7, $8, $9, $10, $11, $11, $11)
      `,
      [
        scanId,
        userId,
        analysis.total,
        result.amount,
        result.severity,
        'yolov8s-p2',
        analysis.modelVersion,
        skinProfileSnapshot,
        analysis.image.width,
        analysis.image.height,
        completedAt,
      ],
    );

    for (const detection of persistedAnalysis.detections) {
      await client.query(
        `
          INSERT INTO scan_detections (
            id, scan_id, acne_type, confidence, x, y, width, height, region
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        `,
        [
          detection.id,
          scanId,
          detection.className,
          detection.confidence,
          detection.box.x,
          detection.box.y,
          detection.box.width,
          detection.box.height,
          detection.region ?? null,
        ],
      );
    }

    await client.query(
      `
        INSERT INTO recommendations (scan_id, user_id, source, content, prompt_version)
        VALUES ($1, $2, 'rules', $3, 'rules-v1')
      `,
      [scanId, userId, rulesRecommendation],
    );
  });

  // Never make scan completion depend on a workstation-hosted LLM. The rules
  // result is already durable; a validated personalization is appended later.
  void enhanceCareRecommendation(
    userId,
    scanId,
    result,
    skinProfileSnapshot,
    rulesRecommendation,
  ).catch((error: unknown) => {
    console.warn(
      'Unexpected LLM enhancement failure; retaining deterministic rules:',
      error instanceof Error ? error.message : 'unknown error',
    );
  });

  return result;
}
