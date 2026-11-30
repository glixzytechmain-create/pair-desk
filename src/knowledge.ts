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
  plan: 'free',
  knowledgeBaseText: `# 👤 Identity & Persona
- Name / Brand: Executive Partner
- Role: Founder & Professional (PairDesk)
- Persona & Tone: Professional, warm, and responsive

# 💼 Core Services & Focus
- Intelligent AI agents, customer success pipelines, and automated business workflows
- Custom tech solutions and product development

# 💰 Pricing & Quotation Policies
- Estimates are customized based on project scope, deliverables, and timeline
- Send project requirements here for an accurate estimate

# ⏱️ Turnaround Times & Availability
- Status: In deep work / focused building
- Turnaround: Active messages reviewed regularly between focus sessions

# 📅 Consultation & Booking Workflow
- Send preferred day and time window for calls/meetings
- Notes are flagged directly in priority inbox

# 🚨 Urgent Inquiries & Escalation
- Urgent requests are flagged for high-priority review

# ❓ Frequently Asked Questions
- Q: Where is the owner?
  A: Currently focused on deep work, but I am logging all inquiries.
- Q: Can I leave a message?
  A: Yes! Send your note or proposal and I will pass it directly to them.

# ⛔ Out-of-Scope / Boundaries
- Does not take unbooked calls during focus blocks`,
  autoReplyEnabled: true,
  notifyOnRelay: true
};

class KnowledgeManager {
  private profiles: Map<string, UserProfile> = new Map();
  // Ephemeral in-memory only — STRICT ZERO-CONVERSATION DATABASE STORAGE
  private relayedMessages: Map<string, RelayedMessage[]> = new Map();
  private chatHistories: Map<string, ChatMessage[]> = new Map(); // key: `${userId}:${remoteJid}`

  constructor() {
    this.ensureDataDir();
  }

  private ensureDataDir() {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const sessionsDir = path.join(DATA_DIR, 'sessions');
    if (!fs.existsSync(sessionsDir)) {
      fs.mkdirSync(sessionsDir, { recursive: true });
    }
  }

  private getProfilePath(userId: string): string {
    const safeUser = (userId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
    const userDir = path.join(DATA_DIR, 'sessions', safeUser);
    if (!fs.existsSync(userDir)) {
      fs.mkdirSync(userDir, { recursive: true });
    }
    return path.join(userDir, 'profile.json');
  }

  public getProfile(userId: string = 'default'): UserProfile {
    const cleanId = (userId || 'default').trim() || 'default';
    if (this.profiles.has(cleanId)) {
      return this.profiles.get(cleanId)!;
    }

    const pPath = this.getProfilePath(cleanId);
    let loaded: UserProfile = { ...DEFAULT_PROFILE };
    try {
      if (fs.existsSync(pPath)) {
        const raw = fs.readFileSync(pPath, 'utf-8');
        loaded = { ...DEFAULT_PROFILE, ...JSON.parse(raw) };
      }
    } catch (e) {}

    if (!loaded.geminiApiKey && process.env.GEMINI_API_KEY) {
      loaded.geminiApiKey = process.env.GEMINI_API_KEY;
    }

    this.profiles.set(cleanId, loaded);

    // Sync from Firestore in background
    loadProfileFromFirestore(cleanId).then(remote => {
      if (remote) {
        if (!remote.geminiApiKey && process.env.GEMINI_API_KEY) {
          remote.geminiApiKey = process.env.GEMINI_API_KEY;
        }
        this.profiles.set(cleanId, { ...loaded, ...remote });
      }
    }).catch(() => {});

    return loaded;
  }

  public saveProfile(userId: string = 'default', newProfile: Partial<UserProfile>): UserProfile {
    const cleanId = (userId || 'default').trim() || 'default';
    const current = this.getProfile(cleanId);
    const updated: UserProfile = { ...current, ...newProfile };
    this.profiles.set(cleanId, updated);

    try {
      const pPath = this.getProfilePath(cleanId);
      fs.writeFileSync(pPath, JSON.stringify(updated, null, 2), 'utf-8');
    } catch (err) {
      console.error(`[Knowledge:${cleanId}] Error writing profile.json:`, err);
    }

    // Sync to Firestore
    saveProfileToFirestore(cleanId, updated).catch((err) => {
      console.warn(`[Knowledge:${cleanId}] Firestore sync error:`, err);
    });

    return updated;
  }

  /**
   * ZERO-CONVERSATION DATABASE STORAGE:
   * Relayed messages exist ONLY in volatile RAM while the session is live.
   * Nothing is written to Firestore or any database table.
   */
  public addRelayedMessage(userId: string = 'default', item: Omit<RelayedMessage, 'id' | 'timestamp' | 'status'>): RelayedMessage {
    const cleanId = (userId || 'default').trim() || 'default';
    const newMessage: RelayedMessage = {
      ...item,
      id: 'msg_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      timestamp: Date.now(),
      status: 'unread'
    };
    const list = this.relayedMessages.get(cleanId) || [];
    list.unshift(newMessage);
    if (list.length > 50) {
      list.length = 50;
    }
    this.relayedMessages.set(cleanId, list);
    return newMessage;
  }

  public getRelayedMessages(userId: string = 'default'): RelayedMessage[] {
    const cleanId = (userId || 'default').trim() || 'default';
    return this.relayedMessages.get(cleanId) || [];
  }

  public markRelayedMessageStatus(userId: string = 'default', id: string, status: 'unread' | 'read' | 'replied') {
    const list = this.getRelayedMessages(userId);
    const msg = list.find(m => m.id === id);
    if (msg) {
      msg.status = status;
    }
  }

  public deleteRelayedMessage(userId: string = 'default', id: string) {
    const cleanId = (userId || 'default').trim() || 'default';
    const list = this.getRelayedMessages(cleanId).filter(m => m.id !== id);
    this.relayedMessages.set(cleanId, list);
  }

  public getChatHistory(userId: string = 'default', remoteJid: string): ChatMessage[] {
    const cleanId = (userId || 'default').trim() || 'default';
    return this.chatHistories.get(`${cleanId}:${remoteJid}`) || [];
  }

  public addChatMessage(userId: string = 'default', remoteJid: string, message: ChatMessage) {
    const cleanId = (userId || 'default').trim() || 'default';
    const list = this.getChatHistory(cleanId, remoteJid);
    list.push(message);
    if (list.length > 10) {
      list.shift(); // keep ephemeral memory small
    }
    this.chatHistories.set(`${cleanId}:${remoteJid}`, list);
  }

  public clearChatHistory(userId: string = 'default', remoteJid: string) {
    const cleanId = (userId || 'default').trim() || 'default';
    this.chatHistories.delete(`${cleanId}:${remoteJid}`);
  }
}

export const knowledgeManager = new KnowledgeManager();
