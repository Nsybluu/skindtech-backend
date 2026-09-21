import { randomUUID } from 'node:crypto';

import { withTransaction } from '../db/transaction.js';
import type { AiAnalyzeResponse, ScanResult } from '../domain/scan.js';
import type { SkinProfile } from '../domain/skin-profile.js';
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
  const result = toScanResult(persistedAnalysis, { id: scanId, scannedAt: completedAt });

  await withTransaction(async (client) => {
    await client.query(
      `
        INSERT INTO scans (
          id, user_id, status, acne_count, amount_level, severity,
          model_name, model_version, skin_profile_snapshot,
          started_at, completed_at, created_at
        )
        VALUES ($1, $2, 'completed', $3, $4, $5, $6, $7, $8, $9, $9, $9)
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
        completedAt,
      ],
    );

    for (const detection of persistedAnalysis.detections) {
      await client.query(
        `
          INSERT INTO scan_detections (
            id, scan_id, acne_type, confidence, x, y, width, height
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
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
        ],
      );
    }
  });

  return result;
}
