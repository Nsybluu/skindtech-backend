import { pool } from '../db/pool.js';
import type {
  AcneAmount,
  AcneCategory,
  AcneLesionType,
  FaceRegion,
  ScanResult,
  Severity,
} from '../domain/scan.js';
import type { SkinProfile } from '../domain/skin-profile.js';
import { AppError } from '../errors/app-error.js';

type ScanRow = {
  id: string;
  amount_level: AcneAmount;
  severity: Severity;
  model_version: string;
  skin_profile_snapshot: SkinProfile | null;
  image_width: number | null;
  image_height: number | null;
  completed_at: Date | null;
  created_at: Date;
};

type DetectionRow = {
  id: string;
  scan_id: string;
  acne_type: AcneLesionType;
  confidence: string | number;
  x: number;
  y: number;
  width: number;
  height: number;
  region: FaceRegion | null;
};

type Cursor = { createdAt: string; id: string };

function categoryForType(type: AcneLesionType): AcneCategory {
  return type === 'comedone' ? 'comedonal' : 'inflammatory';
}

function encodeCursor(scan: ScanRow): string {
  return Buffer.from(
    JSON.stringify({ createdAt: scan.created_at.toISOString(), id: scan.id } satisfies Cursor),
  ).toString('base64url');
}

function decodeCursor(value: string): Cursor {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Partial<Cursor>;
    if (
      typeof parsed.createdAt !== 'string' ||
      Number.isNaN(Date.parse(parsed.createdAt)) ||
      typeof parsed.id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        parsed.id,
      )
    ) {
      throw new Error('invalid cursor');
    }
    return { createdAt: parsed.createdAt, id: parsed.id };
  } catch {
    throw new AppError(400, 'VALIDATION_ERROR', { fields: { cursor: 'invalid_value' } });
  }
}

async function loadDetections(scanIds: string[]): Promise<Map<string, DetectionRow[]>> {
  if (scanIds.length === 0) return new Map();
  const result = await pool.query<DetectionRow>(
    `
      SELECT id, scan_id, acne_type, confidence, x, y, width, height, region
      FROM scan_detections
      WHERE scan_id = ANY($1::uuid[])
      ORDER BY created_at, id
    `,
    [scanIds],
  );
  const grouped = new Map<string, DetectionRow[]>();
  for (const detection of result.rows) {
    const values = grouped.get(detection.scan_id) ?? [];
    values.push(detection);
    grouped.set(detection.scan_id, values);
  }
  return grouped;
}

function toHistoryResult(scan: ScanRow, detections: DetectionRow[]): ScanResult {
  const grouped = new Map<AcneLesionType, { count: number; confidence: number }>();
  for (const detection of detections) {
    const existing = grouped.get(detection.acne_type) ?? { count: 0, confidence: 0 };
    existing.count += 1;
    existing.confidence = Math.max(existing.confidence, Number(detection.confidence));
    grouped.set(detection.acne_type, existing);
  }

  return {
    id: scan.id,
    scannedAt: (scan.completed_at ?? scan.created_at).toISOString(),
    modelVersion: scan.model_version,
    skinProfileSnapshot: scan.skin_profile_snapshot,
    ...(scan.image_width && scan.image_height
      ? { image: { width: scan.image_width, height: scan.image_height } }
      : {}),
    amount: scan.amount_level,
    severity: scan.severity,
    detectedTypes: [...grouped.entries()].map(([type, summary]) => ({ type, ...summary })),
    detectionAreas: detections.map((detection) => ({
      id: detection.id,
      category: categoryForType(detection.acne_type),
      box: {
        x: detection.x,
        y: detection.y,
        width: detection.width,
        height: detection.height,
      },
      ...(detection.region ? { region: detection.region } : {}),
    })),
  };
}

export async function listScans(
  userId: string,
  options: { limit: number; cursor?: string | undefined },
): Promise<{ scans: ScanResult[]; nextCursor: string | null }> {
  const cursor = options.cursor ? decodeCursor(options.cursor) : null;
  const result = await pool.query<ScanRow>(
    `
      SELECT id, amount_level, severity, model_version, skin_profile_snapshot,
             image_width, image_height,
             completed_at, created_at
      FROM scans
      WHERE user_id = $1
        AND status = 'completed'
        AND ($2::timestamptz IS NULL OR (created_at, id) < ($2::timestamptz, $3::uuid))
      ORDER BY created_at DESC, id DESC
      LIMIT $4
    `,
    [userId, cursor?.createdAt ?? null, cursor?.id ?? null, options.limit + 1],
  );
  const hasMore = result.rows.length > options.limit;
  const page = result.rows.slice(0, options.limit);
  const detections = await loadDetections(page.map((scan) => scan.id));
  return {
    scans: page.map((scan) => toHistoryResult(scan, detections.get(scan.id) ?? [])),
    nextCursor: hasMore && page.length > 0 ? encodeCursor(page[page.length - 1]!) : null,
  };
}

export async function getScan(userId: string, scanId: string): Promise<ScanResult> {
  const result = await pool.query<ScanRow>(
    `
      SELECT id, amount_level, severity, model_version, skin_profile_snapshot,
             image_width, image_height,
             completed_at, created_at
      FROM scans
      WHERE id = $1 AND user_id = $2 AND status = 'completed'
    `,
    [scanId, userId],
  );
  const scan = result.rows[0];
  if (!scan) throw new AppError(404, 'SCAN_NOT_FOUND');
  const detections = await loadDetections([scan.id]);
  return toHistoryResult(scan, detections.get(scan.id) ?? []);
}
