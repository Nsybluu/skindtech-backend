import { z } from 'zod';

export const chatConversationIdSchema = z.string().uuid();

export const createChatConversationSchema = z
  .object({
    relatedScanId: z.string().uuid().optional(),
  })
  .strict();

export const sendChatMessageSchema = z
  .object({
    content: z.string().trim().min(1).max(1_000),
    language: z.enum(['th', 'en']).default('th'),
  })
  .strict();

export const chatListQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(50).default(20),
    cursor: z.string().trim().min(1).max(1_024).optional(),
  })
  .strict();
