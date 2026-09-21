import { createHash } from 'node:crypto';

import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import sharp from 'sharp';

import { env } from '../config/env.js';
import { withTransaction } from '../db/transaction.js';
import type { SupportedImageMimeType } from '../middleware/upload.js';

export type TrainingImageStorage = {
  put(key: string, body: Buffer, contentType: SupportedImageMimeType): Promise<void>;
  delete(key: string): Promise<void>;
};

export class TrainingImageStorageUnavailableError extends Error {
  constructor() {
    super('Training image storage is not configured');
    this.name = 'TrainingImageStorageUnavailableError';
  }
}

let r2Storage: TrainingImageStorage | null | undefined;

function getR2Storage(): TrainingImageStorage | null {
  if (r2Storage !== undefined) return r2Storage;
  if (!env.r2) {
    r2Storage = null;
    return null;
  }

  const client = new S3Client({
    region: 'auto',
    endpoint: `https://${env.r2.accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: env.r2.accessKeyId,
      secretAccessKey: env.r2.secretAccessKey,
    },
  });
  const bucket = env.r2.trainingBucket;
  r2Storage = {
    async put(key, body, contentType) {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          CacheControl: 'private, no-store',
        }),
      );
    },
    async delete(key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
  };
  return r2Storage;
}

export async function sanitizeTrainingImage(
  source: Buffer,
  mimeType: SupportedImageMimeType,
): Promise<{ bytes: Buffer; width: number; height: number }> {
  const pipeline = sharp(source, { failOn: 'error' }).rotate();
  const output =
    mimeType === 'image/jpeg'
      ? pipeline.jpeg({ quality: 90, mozjpeg: true })
      : pipeline.png({ compressionLevel: 9 });
  const { data, info } = await output.toBuffer({ resolveWithObject: true });
  return { bytes: data, width: info.width, height: info.height };
}

export async function storeConsentedTrainingImage(
  input: {
    userId: string;
    scanId: string;
    source: Buffer;
    mimeType: SupportedImageMimeType;
  },
  storage: TrainingImageStorage | null = getR2Storage(),
): Promise<boolean> {
  if (!storage) return false;

  return withTransaction(async (client) => {
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [input.userId]);
    const consent = await client.query<{ id: string; granted: boolean }>(
      `
        SELECT id, granted
        FROM user_consents
        WHERE user_id = $1 AND consent_type = 'ai-training'
        ORDER BY created_at DESC, id DESC
        LIMIT 1
      `,
      [input.userId],
    );
    const latest = consent.rows[0];
    if (!latest?.granted) return false;

    const sanitized = await sanitizeTrainingImage(input.source, input.mimeType);
    const extension = input.mimeType === 'image/jpeg' ? 'jpg' : 'png';
    const storageKey = `training/${input.userId}/${input.scanId}.${extension}`;
    const fileHash = createHash('sha256').update(sanitized.bytes).digest('hex');

    await storage.put(storageKey, sanitized.bytes, input.mimeType);
    try {
      await client.query(
        `
          INSERT INTO scan_images (
            scan_id, image_type, storage_key, mime_type, width, height,
            consent_id, retention_purpose, file_size_bytes, file_hash,
            exif_removed_at, training_status, labeling_status
          )
          VALUES (
            $1, 'original', $2, $3, $4, $5,
            $6, 'ai_training', $7, $8,
            now(), 'pending_review', 'unlabeled'
          )
        `,
        [
          input.scanId,
          storageKey,
          input.mimeType,
          sanitized.width,
          sanitized.height,
          latest.id,
          sanitized.bytes.length,
          fileHash,
        ],
      );
    } catch (error) {
      try {
        await storage.delete(storageKey);
      } catch (cleanupError) {
        console.error('Failed to remove orphaned R2 object:', cleanupError);
      }
      throw error;
    }
    return true;
  });
}

export async function deleteTrainingImages(
  storageKeys: string[],
  storage: TrainingImageStorage | null = getR2Storage(),
): Promise<void> {
  if (storageKeys.length === 0) return;
  if (!storage) throw new TrainingImageStorageUnavailableError();

  for (const storageKey of storageKeys) {
    await storage.delete(storageKey);
  }
}
