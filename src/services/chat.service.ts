import { pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import type { ChatConversation, ChatMessage, ChatUrgency } from '../domain/chat.js';
import type { CareRecommendationContent } from '../domain/recommendation.js';
import type { AcneAmount, AcneLesionType, Severity } from '../domain/scan.js';
import type { SkinConcern, SkinSensitivity, SkinType } from '../domain/skin-profile.js';
import { AppError } from '../errors/app-error.js';
import { describesEmergency, emergencyReply, type EmergencyReply } from './chat-emergency.js';
import {
  ChatLlmInvalidResponseError,
  ChatLlmTimeoutError,
  ChatLlmUnavailableError,
  generateChatReply,
  type ChatLlmInput,
  type ChatLlmResult,
} from './llm-chat.service.js';
import { describeScanComparison } from './scan-comparison.js';

type ConversationRow = {
  id: string;
  related_scan_id: string | null;
  title: string | null;
  created_at: Date;
  updated_at: Date;
};

type MessageRow = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  context_snapshot: unknown;
  created_at: Date;
};

type ProfileRow = {
  skin_type: SkinType;
  sensitivity: SkinSensitivity;
  main_concerns: SkinConcern[];
};

type ScanContextRow = {
  id: string;
  amount_level: AcneAmount;
  severity: Severity;
  completed_at: Date | null;
  created_at: Date;
};

type DetectionCountRow = {
  scan_id: string;
  acne_type: AcneLesionType;
  count: number;
};

type RecommendationRow = {
  scan_id: string;
  content: CareRecommendationContent;
};

type Cursor = { timestamp: string; id: string };
type ChatReplyGenerator = (input: ChatLlmInput) => Promise<ChatLlmResult>;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function encodeCursor(timestamp: Date, id: string): string {
  return Buffer.from(JSON.stringify({ timestamp: timestamp.toISOString(), id } satisfies Cursor)).toString(
    'base64url',
  );
}

function decodeCursor(value: string): Cursor {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Partial<Cursor>;
    if (
      typeof parsed.timestamp !== 'string' ||
      Number.isNaN(Date.parse(parsed.timestamp)) ||
      typeof parsed.id !== 'string' ||
      !uuidPattern.test(parsed.id)
    ) {
      throw new Error('invalid cursor');
    }
    return { timestamp: parsed.timestamp, id: parsed.id };
  } catch {
    throw new AppError(400, 'VALIDATION_ERROR', { fields: { cursor: 'invalid_value' } });
  }
}

function toConversation(row: ConversationRow): ChatConversation {
  return {
    id: row.id,
    relatedScanId: row.related_scan_id,
    title: row.title,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function urgencyFromSnapshot(snapshot: unknown): ChatUrgency | null {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const urgency = (snapshot as { urgency?: unknown }).urgency;
  return urgency === 'routine' || urgency === 'professional' || urgency === 'urgent'
    ? urgency
    : null;
}

function toMessage(row: MessageRow): ChatMessage {
  const urgency = row.role === 'assistant' ? urgencyFromSnapshot(row.context_snapshot) : null;
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    createdAt: row.created_at.toISOString(),
    ...(urgency
      ? { safety: { urgency, disclaimer: 'general_information_not_diagnosis' as const } }
      : {}),
  };
}

function titleFor(content: string): string {
  return Array.from(content.replace(/\s+/gu, ' ').trim()).slice(0, 80).join('');
}

export async function createChatConversation(
  userId: string,
  relatedScanId?: string,
): Promise<ChatConversation> {
  const result = relatedScanId
    ? await pool.query<ConversationRow>(
        `
          INSERT INTO chat_conversations (user_id, related_scan_id)
          SELECT $1, s.id FROM scans s
          WHERE s.id = $2 AND s.user_id = $1 AND s.status = 'completed'
          RETURNING id, related_scan_id, title, created_at, updated_at
        `,
        [userId, relatedScanId],
      )
    : await pool.query<ConversationRow>(
        `
          INSERT INTO chat_conversations (user_id)
          VALUES ($1)
          RETURNING id, related_scan_id, title, created_at, updated_at
        `,
        [userId],
      );
  const row = result.rows[0];
  if (!row) throw new AppError(404, 'SCAN_NOT_FOUND');
  return toConversation(row);
}

export async function listChatConversations(
  userId: string,
  options: { limit: number; cursor?: string | undefined },
): Promise<{ conversations: ChatConversation[]; nextCursor: string | null }> {
  const cursor = options.cursor ? decodeCursor(options.cursor) : null;
  const result = await pool.query<ConversationRow>(
    `
      SELECT id, related_scan_id, title, created_at, updated_at
      FROM chat_conversations
      WHERE user_id = $1
        AND ($2::timestamptz IS NULL OR (updated_at, id) < ($2::timestamptz, $3::uuid))
      ORDER BY updated_at DESC, id DESC
      LIMIT $4
    `,
    [userId, cursor?.timestamp ?? null, cursor?.id ?? null, options.limit + 1],
  );
  const hasMore = result.rows.length > options.limit;
  const page = result.rows.slice(0, options.limit);
  const last = page[page.length - 1];
  return {
    conversations: page.map(toConversation),
    nextCursor: hasMore && last ? encodeCursor(last.updated_at, last.id) : null,
  };
}

export async function listChatMessages(
  userId: string,
  conversationId: string,
  options: { limit: number; cursor?: string | undefined },
): Promise<{ messages: ChatMessage[]; nextCursor: string | null }> {
  const cursor = options.cursor ? decodeCursor(options.cursor) : null;
  const result = await pool.query<MessageRow>(
    `
      SELECT m.id, m.role, m.content, m.context_snapshot, m.created_at
      FROM chat_messages m
      JOIN chat_conversations c ON c.id = m.conversation_id
      WHERE c.id = $1 AND c.user_id = $2
        AND ($3::timestamptz IS NULL OR (m.created_at, m.id) < ($3::timestamptz, $4::uuid))
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT $5
    `,
    [conversationId, userId, cursor?.timestamp ?? null, cursor?.id ?? null, options.limit + 1],
  );
  if (result.rows.length === 0) {
    const exists = await pool.query(
      'SELECT 1 FROM chat_conversations WHERE id = $1 AND user_id = $2',
      [conversationId, userId],
    );
    if (exists.rowCount !== 1) throw new AppError(404, 'CHAT_CONVERSATION_NOT_FOUND');
  }
  const hasMore = result.rows.length > options.limit;
  const pageDescending = result.rows.slice(0, options.limit);
  const oldest = pageDescending[pageDescending.length - 1];
  return {
    messages: pageDescending.reverse().map(toMessage),
    nextCursor: hasMore && oldest ? encodeCursor(oldest.created_at, oldest.id) : null,
  };
}

async function buildLlmInput(
  userId: string,
  conversationId: string,
  question: string,
  language: 'th' | 'en',
): Promise<ChatLlmInput> {
  const conversation = await pool.query<{ related_scan_id: string | null }>(
    'SELECT related_scan_id FROM chat_conversations WHERE id = $1 AND user_id = $2',
    [conversationId, userId],
  );
  const conversationRow = conversation.rows[0];
  if (!conversationRow) throw new AppError(404, 'CHAT_CONVERSATION_NOT_FOUND');

  const [profileResult, messageResult, scanResult] = await Promise.all([
    pool.query<ProfileRow>(
      'SELECT skin_type, sensitivity, main_concerns FROM skin_profiles WHERE user_id = $1',
      [userId],
    ),
    pool.query<Pick<MessageRow, 'role' | 'content'>>(
      `
        SELECT m.role, m.content
        FROM chat_messages m
        WHERE m.conversation_id = $1
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT 8
      `,
      [conversationId],
    ),
    pool.query<ScanContextRow>(
      `
        SELECT id, amount_level, severity, completed_at, created_at
        FROM scans
        WHERE user_id = $1 AND status = 'completed'
        ORDER BY CASE
                   WHEN id = $2::uuid THEN 0
                   -- The scan just before the one the chat is about, needed for the comparison.
                   WHEN id = (
                     SELECT earlier.id FROM scans earlier
                     JOIN scans related ON related.id = $2::uuid AND related.user_id = $1
                     WHERE earlier.user_id = $1 AND earlier.status = 'completed'
                       AND earlier.created_at < related.created_at
                     ORDER BY earlier.created_at DESC, earlier.id DESC
                     LIMIT 1
                   ) THEN 1
                   ELSE 2
                 END,
                 created_at DESC, id DESC
        LIMIT 5
      `,
      [userId, conversationRow.related_scan_id],
    ),
  ]);

  const scanIds = scanResult.rows.map((scan) => scan.id);
  const [detectionResult, recommendationResult] = scanIds.length
    ? await Promise.all([
        pool.query<DetectionCountRow>(
          `
            SELECT scan_id, acne_type, count(*)::integer AS count
            FROM scan_detections
            WHERE scan_id = ANY($1::uuid[])
            GROUP BY scan_id, acne_type
            ORDER BY scan_id, acne_type
          `,
          [scanIds],
        ),
        pool.query<RecommendationRow>(
          `
            SELECT DISTINCT ON (scan_id) scan_id, content
            FROM recommendations
            WHERE user_id = $1 AND scan_id = ANY($2::uuid[])
            ORDER BY scan_id, created_at DESC, id DESC
          `,
          [userId, scanIds],
        ),
      ])
    : [{ rows: [] as DetectionCountRow[] }, { rows: [] as RecommendationRow[] }];

  const detectionsByScan = new Map<string, Array<{ type: AcneLesionType; count: number }>>();
  for (const detection of detectionResult.rows) {
    const values = detectionsByScan.get(detection.scan_id) ?? [];
    values.push({ type: detection.acne_type, count: detection.count });
    detectionsByScan.set(detection.scan_id, values);
  }
  const recommendationsByScan = new Map(
    recommendationResult.rows.map((recommendation) => [recommendation.scan_id, recommendation.content]),
  );
  const profile = profileResult.rows[0];
  const scans = scanResult.rows.map((scan) => ({
    scannedAt: (scan.completed_at ?? scan.created_at).toISOString().slice(0, 10),
    amount: scan.amount_level,
    severity: scan.severity,
    detectedTypes: detectionsByScan.get(scan.id) ?? [],
    recommendation: recommendationsByScan.get(scan.id) ?? null,
  }));
  // The first row is the scan the chat is about (or the newest one); compare it with the one before it.
  const [currentRow] = scanResult.rows;
  const previousIndex = currentRow
    ? scanResult.rows.findIndex((scan) => scan.created_at < currentRow.created_at)
    : -1;
  const current = scans[0];
  const previous = previousIndex === -1 ? undefined : scans[previousIndex];

  return {
    language,
    question,
    profile: profile
      ? {
          skinType: profile.skin_type,
          sensitivity: profile.sensitivity,
          concerns: profile.main_concerns,
        }
      : null,
    scans,
    scanComparison: current && previous ? describeScanComparison(current, previous, language) : null,
    recentMessages: messageResult.rows.reverse(),
  };
}

export async function sendChatMessage(
  userId: string,
  conversationId: string,
  input: { content: string; language: 'th' | 'en' },
  generate: ChatReplyGenerator = generateChatReply,
): Promise<{ userMessage: ChatMessage; assistantMessage: ChatMessage }> {
  const llmInput = await buildLlmInput(userId, conversationId, input.content, input.language);

  let reply: ChatLlmResult | EmergencyReply;
  try {
    // Emergency signs never reach the model, and are answered even when Ollama is off.
    reply = describesEmergency(input.content) ? emergencyReply(input.language) : await generate(llmInput);
  } catch (error) {
    if (error instanceof ChatLlmTimeoutError) throw new AppError(504, 'CHAT_TIMEOUT');
    if (error instanceof ChatLlmInvalidResponseError) {
      throw new AppError(502, 'CHAT_RESPONSE_INVALID');
    }
    if (error instanceof ChatLlmUnavailableError) throw new AppError(503, 'CHAT_UNAVAILABLE');
    throw error;
  }

  return withTransaction(async (client) => {
    const locked = await client.query<{ title: string | null }>(
      'SELECT title FROM chat_conversations WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [conversationId, userId],
    );
    const conversation = locked.rows[0];
    if (!conversation) throw new AppError(404, 'CHAT_CONVERSATION_NOT_FOUND');

    const userResult = await client.query<MessageRow>(
      `
        INSERT INTO chat_messages (conversation_id, role, content, created_at)
        VALUES ($1, 'user', $2, clock_timestamp())
        RETURNING id, role, content, context_snapshot, created_at
      `,
      [conversationId, input.content],
    );
    const userRow = userResult.rows[0];
    if (!userRow) throw new Error('Could not persist user chat message');

    const contextSnapshot = {
      promptVersion: reply.promptVersion,
      urgency: reply.urgency,
      scanCount: llmInput.scans.length,
      priorMessageCount: llmInput.recentMessages.length,
      disclaimer: 'general_information_not_diagnosis',
    };
    const assistantResult = await client.query<MessageRow>(
      `
        INSERT INTO chat_messages (
          conversation_id, role, content, model_name, context_snapshot, created_at
        )
        VALUES (
          $1, 'assistant', $2, $3, $4,
          GREATEST(clock_timestamp(), $5::timestamptz + interval '1 microsecond')
        )
        RETURNING id, role, content, context_snapshot, created_at
      `,
      [conversationId, reply.answer, reply.model, contextSnapshot, userRow.created_at],
    );
    const assistantRow = assistantResult.rows[0];
    if (!assistantRow) throw new Error('Could not persist assistant chat message');

    await client.query(
      `
        UPDATE chat_conversations
        SET title = COALESCE(title, $3), updated_at = $4
        WHERE id = $1 AND user_id = $2
      `,
      [conversationId, userId, titleFor(input.content), assistantRow.created_at],
    );

    return { userMessage: toMessage(userRow), assistantMessage: toMessage(assistantRow) };
  });
}

export async function deleteChatConversation(
  userId: string,
  conversationId: string,
): Promise<void> {
  const result = await pool.query(
    'DELETE FROM chat_conversations WHERE id = $1 AND user_id = $2',
    [conversationId, userId],
  );
  if (result.rowCount !== 1) throw new AppError(404, 'CHAT_CONVERSATION_NOT_FOUND');
}
