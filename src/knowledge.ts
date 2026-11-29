import fs from 'fs';
import path from 'path';
import { UserProfile, RelayedMessage, ChatMessage } from './types';
import { saveProfileToFirestore, loadProfileFromFirestore } from './firebase';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const PROFILE_PATH = path.join(DATA_DIR, 'profile.json');

const DEFAULT_PROFILE: UserProfile = {
  name: 'Executive Partner',
  title: 'Founder & Professional (PairDesk)',
  bio: 'Building intelligent workflows, customer success pipelines, and high-impact services.',
  workDetails: 'Working on product architecture, business operations, client engagements, and tech innovations.',
  currentStatus: 'online',
  statusMessage: 'Currently in flow / focused on deep work. May take a little longer to respond personally.',
  replyDelaySeconds: 10,
  passMessageNote: "I'll make sure they see your message as soon as they check in!",
  faqs: [
    {
      question: 'Where is the owner?',
      answer: 'The owner is currently away or occupied with deep work, but I am keeping track of all incoming inquiries.'
    },
    {
      question: 'When will they reply?',
      answer: 'Messages are checked frequently throughout the day as soon as tasks are completed.'
    },
    {
      question: 'Can I leave a message?',
      answer: 'Yes absolutely! Please send over your message, request, or proposal, and I will record it in the prioritized inbox.'
    },
    {
      question: 'What is PairDesk?',
      answer: 'PairDesk is an intelligent 24/7 AI companion that handles inquiries when you are busy, sleeping, or focused.'
    }
  ],
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  autoReplyEnabled: true,
  notifyOnRelay: true
};

class KnowledgeManager {
  private profile: UserProfile;
  // Ephemeral in-memory only — STRICT ZERO-CONVERSATION DATABASE STORAGE
  private relayedMessages: RelayedMessage[] = [];
  private chatHistories: Map<string, ChatMessage[]> = new Map();

  constructor() {
    this.ensureDataDir();
    this.profile = this.loadLocalProfile();
    this.syncFromFirestore();
  }

  private ensureDataDir() {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  }

  private async syncFromFirestore() {
    try {
      const remote = await loadProfileFromFirestore('priyank_default');
      if (remote) {
        this.profile = { ...this.profile, ...remote };
        console.log('[PairDesk] Synced profile from Firebase Firestore.');
      }
    } catch (err) {
      console.warn('[PairDesk] Could not load from Firestore at startup:', err);
    }
  }

  private loadLocalProfile(): UserProfile {
    try {
      if (fs.existsSync(PROFILE_PATH)) {
        const raw = fs.readFileSync(PROFILE_PATH, 'utf-8');
        return { ...DEFAULT_PROFILE, ...JSON.parse(raw) };
      }
    } catch (err) {
      console.error('[Knowledge] Error loading profile.json, using defaults:', err);
    }
    this.saveProfile(DEFAULT_PROFILE);
    return DEFAULT_PROFILE;
  }

  public saveProfile(newProfile: Partial<UserProfile>): UserProfile {
    this.profile = { ...this.profile, ...newProfile };
    try {
      fs.writeFileSync(PROFILE_PATH, JSON.stringify(this.profile, null, 2), 'utf-8');
      console.log('[Knowledge] Local profile updated successfully.');
    } catch (err) {
      console.error('[Knowledge] Error writing profile.json:', err);
    }

    // Also sync knowledge base to Firestore (non-blocking)
    saveProfileToFirestore('priyank_default', this.profile).catch((err) => {
      console.warn('[Knowledge] Firestore sync error:', err);
    });

    return this.profile;
  }

  public getProfile(): UserProfile {
    return this.profile;
  }

  /**
   * ZERO-CONVERSATION DATABASE STORAGE:
   * Relayed messages exist ONLY in volatile RAM while the session is live.
   * Nothing is written to Firestore or any database table.
   */
  public addRelayedMessage(item: Omit<RelayedMessage, 'id' | 'timestamp' | 'status'>): RelayedMessage {
    const newMessage: RelayedMessage = {
      ...item,
      id: 'msg_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      timestamp: Date.now(),
      status: 'unread'
    };
    this.relayedMessages.unshift(newMessage);
    if (this.relayedMessages.length > 50) {
      this.relayedMessages = this.relayedMessages.slice(0, 50);
    }
    return newMessage;
  }

  public getRelayedMessages(): RelayedMessage[] {
    return this.relayedMessages;
  }

  public markRelayedMessageStatus(id: string, status: 'unread' | 'read' | 'replied') {
    const msg = this.relayedMessages.find(m => m.id === id);
    if (msg) {
      msg.status = status;
    }
  }

  public deleteRelayedMessage(id: string) {
    this.relayedMessages = this.relayedMessages.filter(m => m.id !== id);
  }

  public getChatHistory(remoteJid: string): ChatMessage[] {
    return this.chatHistories.get(remoteJid) || [];
  }

  public addChatMessage(remoteJid: string, message: ChatMessage) {
    const list = this.getChatHistory(remoteJid);
    list.push(message);
    if (list.length > 10) {
      list.shift(); // keep ephemeral memory small
    }
    this.chatHistories.set(remoteJid, list);
  }

  public clearChatHistory(remoteJid: string) {
    this.chatHistories.delete(remoteJid);
  }
}

export const knowledgeManager = new KnowledgeManager();
