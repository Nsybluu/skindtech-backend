import { Router } from 'express';

import { getAuthContext, authenticate } from '../middleware/authenticate.js';
import { chatRateLimit } from '../middleware/chat-rate-limit.js';
import {
  createChatConversation,
  deleteChatConversation,
  listChatConversations,
  listChatMessages,
  sendChatMessage,
} from '../services/chat.service.js';
import { parseBody } from '../validation/auth.schemas.js';
import {
  chatConversationIdSchema,
  chatListQuerySchema,
  createChatConversationSchema,
  sendChatMessageSchema,
} from '../validation/chat.schemas.js';

export const chatRouter = Router();

chatRouter.use(authenticate);

chatRouter.get('/conversations', async (request, response) => {
  const auth = getAuthContext(response);
  const query = parseBody(chatListQuerySchema, request.query);
  response.json({ status: 'success', data: await listChatConversations(auth.userId, query) });
});

chatRouter.post('/conversations', async (request, response) => {
  const auth = getAuthContext(response);
  const input = parseBody(createChatConversationSchema, request.body);
  const conversation = await createChatConversation(auth.userId, input.relatedScanId);
  response.status(201).json({ status: 'success', data: { conversation } });
});

chatRouter.get('/conversations/:id/messages', async (request, response) => {
  const auth = getAuthContext(response);
  const conversationId = parseBody(chatConversationIdSchema, request.params.id);
  const query = parseBody(chatListQuerySchema, request.query);
  response.json({
    status: 'success',
    data: await listChatMessages(auth.userId, conversationId, query),
  });
});

chatRouter.post('/conversations/:id/messages', chatRateLimit, async (request, response) => {
  const auth = getAuthContext(response);
  const conversationId = parseBody(chatConversationIdSchema, request.params.id);
  const input = parseBody(sendChatMessageSchema, request.body);
  response.status(201).json({
    status: 'success',
    data: await sendChatMessage(auth.userId, conversationId, input),
  });
});

chatRouter.delete('/conversations/:id', async (request, response) => {
  const auth = getAuthContext(response);
  const conversationId = parseBody(chatConversationIdSchema, request.params.id);
  await deleteChatConversation(auth.userId, conversationId);
  response.status(204).end();
});
