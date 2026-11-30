export type UserStatus = 'online' | 'busy' | 'away' | 'offline';

export interface FAQItem {
  question: string;
  answer: string;
}

export interface UserProfile {
  name: string;
  title: string;
  bio: string;
  workDetails: string;
  currentStatus: UserStatus;
  statusMessage: string;
  replyDelaySeconds: number;
  passMessageNote: string;
  faqs: FAQItem[];
  geminiApiKey: string;
  plan?: 'free' | 'basic' | 'pro';
  knowledgeBaseText?: string;
  autoReplyEnabled: boolean;
  notifyOnRelay: boolean;
}

export interface RelayedMessage {
  id: string;
  sender: string;
  senderName: string;
  timestamp: number;
  originalMessage: string;
  summary: string;
  status: 'unread' | 'read' | 'replied';
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
}

export interface WhatsAppConnectionState {
  status: 'disconnected' | 'connecting' | 'waiting_qr' | 'connected';
  qrDataUrl: string | null;
  qrRaw: string | null;
  userPhone: string | null;
  userName: string | null;
  lastConnectedAt: string | null;
}
