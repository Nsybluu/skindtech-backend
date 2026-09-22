export type ChatUrgency = 'routine' | 'professional' | 'urgent';

export type ChatConversation = {
  id: string;
  relatedScanId: string | null;
  title: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  safety?: {
    urgency: ChatUrgency;
    disclaimer: 'general_information_not_diagnosis';
  };
};
