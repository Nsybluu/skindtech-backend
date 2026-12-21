import { pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import type { AuthUser } from '../domain/auth.js';
import { AppError } from '../errors/app-error.js';
import { hashPassword, verifyPassword } from './password.service.js';

export async function updateDisplayName(userId: string, displayName: string): Promise<AuthUser> {
  const result = await pool.query<{ id: string; email: string; display_name: string }>(
    `
      UPDATE users
      SET display_name = $2, updated_at = now()
      WHERE id = $1
      RETURNING id, email, display_name
    `,
    [userId, displayName],
  );
  const row = result.rows[0];
  if (!row) throw new AppError(401, 'UNAUTHORIZED');
  return { id: row.id, email: row.email, displayName: row.display_name };
}

/**
 * Changes the password of an account that has one, after checking the current one. Every OTHER
 * device is signed out (a stolen session must not survive a password change); the device that made
 * the change stays signed in. A Google-only account has no password to change.
 */
export async function changePassword(
  userId: string,
  sessionId: string,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const newHash = await hashPassword(newPassword);

  await withTransaction(async (client) => {
    const user = await client.query<{ password_hash: string | null }>(
      'SELECT password_hash FROM users WHERE id = $1 FOR UPDATE',
      [userId],
    );
    const row = user.rows[0];
    if (!row) throw new AppError(401, 'UNAUTHORIZED');
    if (!row.password_hash) throw new AppError(409, 'PASSWORD_NOT_SET');
    if (!(await verifyPassword(row.password_hash, currentPassword))) {
      throw new AppError(401, 'INVALID_CREDENTIALS');
    }

    await client.query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [userId, newHash]);
    await client.query(
      `
        UPDATE auth_sessions
        SET revoked_at = now(), revoked_reason = 'password_changed'
        WHERE user_id = $1
          AND revoked_at IS NULL
          AND family_id <> COALESCE(
            (SELECT family_id FROM auth_sessions WHERE id = $2 AND user_id = $1),
            '00000000-0000-0000-0000-000000000000'::uuid
          )
      `,
      [userId, sessionId],
    );
  });
}

/** Most scans / chat messages one export contains; `truncated` says when there were more. */
export const EXPORT_MAX_SCANS = 2_000;
export const EXPORT_MAX_MESSAGES = 10_000;

export type AccountExport = {
  exportedAt: string;
  format: 'skindtech-export-v1';
  account: { email: string; displayName: string; createdAt: string };
  skinProfile: {
    skinType: string;
    sensitivity: string;
    concerns: string[];
    ingredientsToAvoid: string[];
    updatedAt: string;
  } | null;
  consents: Array<{ type: string; granted: boolean; policyVersion: string; source: string; at: string }>;
  scans: Array<{
    id: string;
    scannedAt: string;
    amount: string | null;
    severity: string | null;
    detectedCount: number | null;
    modelName: string | null;
    modelVersion: string | null;
    skinProfileSnapshot: unknown;
    detections: Array<{ type: string; confidence: number; x: number; y: number; width: number; height: number }>;
    recommendation: unknown;
  }>;
  chat: Array<{
    id: string;
    title: string | null;
    relatedScanId: string | null;
    createdAt: string;
    messages: Array<{ role: string; content: string; at: string }>;
  }>;
  truncated: { scans: boolean; messages: boolean };
  /** What is deliberately NOT in this file. */
  notIncluded: string[];
};

/**
 * Everything the account holds, as one JSON document the person can keep (their right to a copy).
 * It never contains the password hash, tokens, sessions, IP addresses or the storage keys of
 * training photos: it is the person's own data, not the system's secrets.
 */
export async function exportAccountData(userId: string): Promise<AccountExport> {
  const [account, profile, consents, scans, chats] = await Promise.all([
    pool.query<{ email: string; display_name: string | null; created_at: Date }>(
      'SELECT email, display_name, created_at FROM users WHERE id = $1',
      [userId],
    ),
    pool.query<{
      skin_type: string;
      sensitivity: string;
      main_concerns: string[];
      ingredients_to_avoid: string[];
      updated_at: Date;
    }>('SELECT skin_type, sensitivity, main_concerns, ingredients_to_avoid, updated_at FROM skin_profiles WHERE user_id = $1', [userId]),
    pool.query<{ consent_type: string; granted: boolean; policy_version: string; source: string; created_at: Date }>(
      `
        SELECT consent_type, granted, policy_version, source, created_at
        FROM user_consents
        WHERE user_id = $1
        ORDER BY created_at, id
      `,
      [userId],
    ),
    pool.query<{
      id: string;
      completed_at: Date | null;
      created_at: Date;
      amount_level: string | null;
      severity: string | null;
      acne_count: number | null;
      model_name: string | null;
      model_version: string | null;
      skin_profile_snapshot: unknown;
    }>(
      `
        SELECT id, completed_at, created_at, amount_level, severity, acne_count, model_name, model_version,
               skin_profile_snapshot
        FROM scans
        WHERE user_id = $1 AND status = 'completed'
        ORDER BY created_at DESC, id DESC
        LIMIT $2
      `,
      [userId, EXPORT_MAX_SCANS + 1],
    ),
    pool.query<{ id: string; title: string | null; related_scan_id: string | null; created_at: Date }>(
      `
        SELECT id, title, related_scan_id, created_at
        FROM chat_conversations
        WHERE user_id = $1
        ORDER BY created_at, id
      `,
      [userId],
    ),
  ]);

  const accountRow = account.rows[0];
  if (!accountRow) throw new AppError(401, 'UNAUTHORIZED');

  const scanRows = scans.rows.slice(0, EXPORT_MAX_SCANS);
  const scanIds = scanRows.map((scan) => scan.id);
  const conversationIds = chats.rows.map((chat) => chat.id);

  const [detections, recommendations, messages] = await Promise.all([
    scanIds.length
      ? pool.query<{
          scan_id: string;
          acne_type: string;
          confidence: string;
          x: number;
          y: number;
          width: number;
          height: number;
        }>(
          `
            SELECT scan_id, acne_type, confidence, x, y, width, height
            FROM scan_detections
            WHERE scan_id = ANY($1::uuid[])
            ORDER BY scan_id, created_at, id
          `,
          [scanIds],
        )
      : Promise.resolve({ rows: [] as never[] }),
    scanIds.length
      ? pool.query<{ scan_id: string; content: unknown }>(
          `
            SELECT DISTINCT ON (scan_id) scan_id, content
            FROM recommendations
            WHERE user_id = $1 AND scan_id = ANY($2::uuid[])
            ORDER BY scan_id, created_at DESC, id DESC
          `,
          [userId, scanIds],
        )
      : Promise.resolve({ rows: [] as never[] }),
    conversationIds.length
      ? pool.query<{ conversation_id: string; role: string; content: string; created_at: Date }>(
          `
            SELECT conversation_id, role, content, created_at
            FROM chat_messages
            WHERE conversation_id = ANY($1::uuid[])
            ORDER BY created_at, id
            LIMIT $2
          `,
          [conversationIds, EXPORT_MAX_MESSAGES + 1],
        )
      : Promise.resolve({ rows: [] as never[] }),
  ]);

  const detectionsByScan = new Map<string, AccountExport['scans'][number]['detections']>();
  for (const row of detections.rows) {
    const list = detectionsByScan.get(row.scan_id) ?? [];
    list.push({ type: row.acne_type, confidence: Number(row.confidence), x: row.x, y: row.y, width: row.width, height: row.height });
    detectionsByScan.set(row.scan_id, list);
  }
  const recommendationByScan = new Map(recommendations.rows.map((row) => [row.scan_id, row.content]));

  const messageRows = messages.rows.slice(0, EXPORT_MAX_MESSAGES);
  const messagesByConversation = new Map<string, AccountExport['chat'][number]['messages']>();
  for (const row of messageRows) {
    const list = messagesByConversation.get(row.conversation_id) ?? [];
    list.push({ role: row.role, content: row.content, at: row.created_at.toISOString() });
    messagesByConversation.set(row.conversation_id, list);
  }

  const profileRow = profile.rows[0];
  return {
    exportedAt: new Date().toISOString(),
    format: 'skindtech-export-v1',
    account: {
      email: accountRow.email,
      displayName: accountRow.display_name ?? accountRow.email.split('@')[0] ?? '',
      createdAt: accountRow.created_at.toISOString(),
    },
    skinProfile: profileRow
      ? {
          skinType: profileRow.skin_type,
          sensitivity: profileRow.sensitivity,
          concerns: profileRow.main_concerns,
          ingredientsToAvoid: profileRow.ingredients_to_avoid,
          updatedAt: profileRow.updated_at.toISOString(),
        }
      : null,
    consents: consents.rows.map((row) => ({
      type: row.consent_type,
      granted: row.granted,
      policyVersion: row.policy_version,
      source: row.source,
      at: row.created_at.toISOString(),
    })),
    scans: scanRows.map((scan) => ({
      id: scan.id,
      scannedAt: (scan.completed_at ?? scan.created_at).toISOString(),
      amount: scan.amount_level,
      severity: scan.severity,
      detectedCount: scan.acne_count,
      modelName: scan.model_name,
      modelVersion: scan.model_version,
      skinProfileSnapshot: scan.skin_profile_snapshot ?? null,
      detections: detectionsByScan.get(scan.id) ?? [],
      recommendation: recommendationByScan.get(scan.id) ?? null,
    })),
    chat: chats.rows.map((chat) => ({
      id: chat.id,
      title: chat.title,
      relatedScanId: chat.related_scan_id,
      createdAt: chat.created_at.toISOString(),
      messages: messagesByConversation.get(chat.id) ?? [],
    })),
    truncated: { scans: scans.rows.length > EXPORT_MAX_SCANS, messages: messages.rows.length > EXPORT_MAX_MESSAGES },
    notIncluded: ['password', 'sign-in sessions and tokens', 'face photos (they are never kept unless you allowed training storage, and are not part of this file)'],
  };
}
