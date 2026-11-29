import makeWASocket, {
  Browsers,
  DisconnectReason,
  extractMessageContent,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
  WASocket
} from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import pino from 'pino';
import QRCode from 'qrcode';
import qrcodeTerminal from 'qrcode-terminal';
import path from 'path';
import fs from 'fs';
import { aiEngine } from './aiEngine';
import { knowledgeManager } from './knowledge';
import { WhatsAppConnectionState } from './types';

class SimpleCacheStore {
  private cache = new Map<string, any>();
  get<T>(key: string): T | undefined {
    return this.cache.get(key);
  }
  set<T>(key: string, value: T): void {
    this.cache.set(key, value);
  }
  del(key: string): void {
    this.cache.delete(key);
  }
  flushAll(): void {
    this.cache.clear();
  }
}

export class WhatsAppClient {
  private sock: WASocket | null = null;
  public readonly authDir: string;
  private connectionState: WhatsAppConnectionState = {
    status: 'disconnected',
    qrDataUrl: null,
    qrRaw: null,
    userPhone: null,
    userName: null,
    lastConnectedAt: null
  };

  // Pending reply timers: remoteJid -> NodeJS.Timeout
  private pendingReplies: Map<string, { timeout: NodeJS.Timeout; incomingMessage: string; senderName: string }> = new Map();
  // Pending 3-second delayed read timers to allow phone push notifications to display before marking read
  private pendingReadTimers: Map<string, NodeJS.Timeout> = new Map();
  // Loop Breaker: Tracks consecutive duplicate messages from contacts (remoteJid -> { text, count })
  private lastIncomingMessages: Map<string, { text: string; count: number }> = new Map();
  // Safety Rate-Limiter: Consecutive automated AI replies without human owner intervention
  private consecutiveAiReplies: Map<string, number> = new Map();
  // Keeps track of chats where assistant already greeted
  private greetedChats: Set<string> = new Set();
  private retryCache = new SimpleCacheStore();

  private isLikelyBotMessage(text: string): boolean {
    const t = text.trim().toLowerCase();
    // Repetitive bot greetings & opt-ins
    if (/^(welcome|welcome!|welcome to [a-z0-9 ]+|opt[- ]?in|opt[- ]?out)$/i.test(t)) return true;
    // IVR / Bot Menu choices
    if (/(press \d|type \d|reply with \d|select an option|main menu|reply stop to unsubscribe|type stop to|reply help)/i.test(t)) return true;
    // Broadcast / promotional disclaimers
    if (/(terms and conditions apply|powered by [a-z]+|reply 1 for|reply 2 for|to talk to an executive press)/i.test(t)) return true;
    return false;
  }

  constructor(public readonly userId: string = 'default') {
    const safeUser = (userId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
    this.authDir = path.resolve(process.cwd(), 'data/sessions', safeUser, 'auth_info_baileys');
    this.ensureAuthDir();
  }

  private ensureAuthDir() {
    if (!fs.existsSync(this.authDir)) {
      fs.mkdirSync(this.authDir, { recursive: true });
    }
  }

  public getConnectionState(): WhatsAppConnectionState {
    return this.connectionState;
  }

  public async clearSession() {
    console.log(`[WhatsApp:${this.userId}] Resetting and clearing pairing session files...`);
    try {
      if (this.sock) {
        try {
          this.sock.end(new Error('Reset session'));
        } catch (e) {}
        this.sock = null;
      }
      if (fs.existsSync(this.authDir)) {
        fs.rmSync(this.authDir, { recursive: true, force: true });
        fs.mkdirSync(this.authDir, { recursive: true });
      }
      this.connectionState.status = 'disconnected';
      this.connectionState.qrDataUrl = null;
      this.connectionState.qrRaw = null;
      this.connectionState.userPhone = null;
      this.connectionState.userName = null;
      setTimeout(() => this.startConnection(), 500);
    } catch (err) {
      console.error(`[WhatsApp:${this.userId}] Error in clearSession:`, err);
    }
  }

  public async startConnection() {
    console.log(`[WhatsApp:${this.userId}] Initializing WhatsApp connection in ${this.authDir}...`);
    this.connectionState.status = 'connecting';

    try {
      let version: [number, number, number] | undefined = undefined;
      try {
        const v = await fetchLatestBaileysVersion();
        version = v.version;
        console.log(`[WhatsApp:${this.userId}] Using latest WhatsApp Web protocol v${version.join('.')}`);
      } catch (err) {
        console.warn(`[WhatsApp:${this.userId}] Could not fetch latest WA version, using default Baileys version:`, err);
      }

      const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
      const silentLogger = pino({ level: 'silent' });

      this.sock = makeWASocket({
        version,
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(state.keys, silentLogger)
        },
        logger: silentLogger,
        printQRInTerminal: false,
        browser: Browsers.macOS('Desktop'),
        syncFullHistory: false,
        markOnlineOnConnect: true,
        defaultQueryTimeoutMs: 60000,
        connectTimeoutMs: 60000,
        keepAliveIntervalMs: 25000,
        msgRetryCounterCache: this.retryCache,
        getMessage: async () => undefined
      });

      this.sock.ev.on('creds.update', saveCreds);

      this.sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          console.log('\n============================================================');
          console.log(`📱 SCAN THIS QR CODE FOR USER [${this.userId}] TO LINK ASSISTANT:`);
          console.log('============================================================');
          qrcodeTerminal.generate(qr, { small: true });
          console.log(`Or view the QR code in browser dashboard for user: ${this.userId}\n`);

          this.connectionState.status = 'waiting_qr';
          this.connectionState.qrRaw = qr;
          try {
            this.connectionState.qrDataUrl = await QRCode.toDataURL(qr, { margin: 2, scale: 8 });
          } catch (e) {
            console.error(`[WhatsApp:${this.userId}] Failed to generate QR data URL:`, e);
          }
        }

        if (connection === 'close') {
          const statusCode = (lastDisconnect?.error as Boom)?.output?.statusCode;
          const isLoggedOut = statusCode === DisconnectReason.loggedOut;
          console.log(`[WhatsApp:${this.userId}] Connection closed (code: ${statusCode}). LoggedOut: ${isLoggedOut}`);

          this.connectionState.status = 'disconnected';
          this.connectionState.qrDataUrl = null;
          this.connectionState.qrRaw = null;

          if (statusCode === DisconnectReason.restartRequired) {
            console.log(`[WhatsApp:${this.userId}] Handshake restart required. Reconnecting immediately...`);
            this.startConnection();
          } else if (isLoggedOut) {
            console.log(`[WhatsApp:${this.userId}] Logged out. Clearing session files and generating fresh QR code...`);
            try {
              fs.rmSync(this.authDir, { recursive: true, force: true });
            } catch (err) {}
            this.connectionState.userPhone = null;
            this.connectionState.userName = null;
            setTimeout(() => this.startConnection(), 1500);
          } else {
            // If connection closed before pairing finished, clean stale keys so next scan is fresh
            if (!this.connectionState.userPhone && statusCode === 428) {
              console.log(`[WhatsApp:${this.userId}] Stale handshake detected. Refreshing auth keys for clean pairing...`);
              try {
                fs.rmSync(this.authDir, { recursive: true, force: true });
              } catch (e) {}
            }
            setTimeout(() => this.startConnection(), 2000);
          }
        } else if (connection === 'open') {
          console.log(`[WhatsApp:${this.userId}] 🎉 Connection successfully established!`);
          const userJid = this.sock?.user?.id || '';
          const phone = userJid.split(':')[0] || userJid.split('@')[0];
          const name = this.sock?.user?.name || knowledgeManager.getProfile(this.userId).name || 'Owner';

          this.connectionState.status = 'connected';
          this.connectionState.qrDataUrl = null;
          this.connectionState.qrRaw = null;
          this.connectionState.userPhone = phone;
          this.connectionState.userName = name;
          this.connectionState.lastConnectedAt = new Date().toISOString();

          console.log(`[WhatsApp:${this.userId}] Connected as: ${name} (+${phone})`);
          try {
            await this.sock?.sendPresenceUpdate('available');
          } catch (e) {}
        }
      });

      this.sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify' && type !== 'append') return;

        for (const m of messages) {
          if (!m.message) continue;

          const remoteJid = m.key.remoteJid;
          if (!remoteJid) continue;

          // Ignore broadcast, status, newsletter
          if (
            remoteJid.endsWith('@broadcast') ||
            remoteJid.includes('status') ||
            remoteJid.includes('@newsletter')
          ) {
            continue;
          }

          // Case 1: Owner replied personally from phone
          if (m.key.fromMe) {
            // Cancel pending 3s read timer if message hasn't been marked read yet
            if (this.pendingReadTimers.has(remoteJid)) {
              clearTimeout(this.pendingReadTimers.get(remoteJid)!);
              this.pendingReadTimers.delete(remoteJid);
            }
            // Cancel pending AI auto-reply
            if (this.pendingReplies.has(remoteJid)) {
              console.log(`[Assistant:${this.userId}] Owner replied personally to ${remoteJid}! Canceling pending AI reply timer.`);
              clearTimeout(this.pendingReplies.get(remoteJid)!.timeout);
              this.pendingReplies.delete(remoteJid);
            }
            // Reset AI consecutive reply counter because human owner actively intervened
            this.consecutiveAiReplies.delete(remoteJid);
            this.lastIncomingMessages.delete(remoteJid);
            continue;
          }

          // Case 2: Incoming message from another contact
          const content = extractMessageContent(m.message);
          const text =
            content?.conversation ||
            content?.extendedTextMessage?.text ||
            content?.imageMessage?.caption ||
            content?.videoMessage?.caption ||
            '';

          if (!text.trim()) continue;

          const senderName = m.pushName || 'WhatsApp Contact';
          console.log(`[WhatsApp:${this.userId}] Incoming message from ${senderName} (${remoteJid}): "${text}"`);

          const profile = knowledgeManager.getProfile(this.userId);
          if (!profile.autoReplyEnabled) {
            console.log(`[Assistant:${this.userId}] Auto-reply is currently disabled in profile.`);
            continue;
          }

          const normalizedText = text.trim().toLowerCase();

          // 1. Loop Breaker: Detect repetitive duplicate messages from sender (e.g. bots repeatedly echoing "Welcome!")
          const prevEntry = this.lastIncomingMessages.get(remoteJid);
          if (prevEntry && prevEntry.text === normalizedText) {
            prevEntry.count += 1;
          } else {
            this.lastIncomingMessages.set(remoteJid, { text: normalizedText, count: 1 });
          }

          if (this.lastIncomingMessages.get(remoteJid)!.count > 1) {
            console.log(
              `[Assistant:${this.userId}] ⚠️ Loop Breaker: Duplicate message from ${senderName} (${remoteJid}) received ${this.lastIncomingMessages.get(remoteJid)!.count}x ("${text}"). Suppressing reply to break loop.`
            );
            continue;
          }

          // 2. Bot Message Filter: Detect IVR, promotional bot, or automated greeting disclaimers
          if (this.isLikelyBotMessage(normalizedText)) {
            console.log(
              `[Assistant:${this.userId}] ⚠️ Bot Filter: Detected automated bot/service message from ${senderName} ("${text}"). Suppressing reply.`
            );
            continue;
          }

          // 3. Safety Rate-Limit: Limit consecutive automated AI replies without human owner response (max 3)
          const currentAiReplyCount = this.consecutiveAiReplies.get(remoteJid) || 0;
          if (currentAiReplyCount >= 3) {
            console.log(
              `[Assistant:${this.userId}] ⚠️ Safety Rate-Limit: AI has replied ${currentAiReplyCount} consecutive times to ${senderName} (${remoteJid}) without owner response. Pausing auto-reply.`
            );
            continue;
          }

          // 4. Cancel existing read and reply timers for this contact if a newer message arrived
          if (this.pendingReadTimers.has(remoteJid)) {
            clearTimeout(this.pendingReadTimers.get(remoteJid)!);
            this.pendingReadTimers.delete(remoteJid);
          }
          if (this.pendingReplies.has(remoteJid)) {
            clearTimeout(this.pendingReplies.get(remoteJid)!.timeout);
            this.pendingReplies.delete(remoteJid);
          }

          // 5. Total reply delay:
          // Default is 10s. The 3s unread notification window counts toward this total delay!
          const totalDelaySeconds =
            profile.currentStatus === 'online'
              ? Math.max(4, profile.replyDelaySeconds || 10)
              : Math.max(4, profile.replyDelaySeconds || 5);

          // 6. Schedule Delayed Read Receipt (3 seconds):
          // This gives the owner's phone lock-screen push notifications 3 full seconds to ring/vibrate
          // before marking the message as read (blue ticks) on WhatsApp servers!
          const msgKey = m.key;
          const readTimeout = setTimeout(async () => {
            this.pendingReadTimers.delete(remoteJid);
            if (this.sock && msgKey) {
              try {
                await this.sock.readMessages([msgKey]);
                console.log(`[Assistant:${this.userId}] 3s notification window elapsed. Marked message as read (✓✓) for ${senderName} (${remoteJid}).`);
              } catch (e) {}
            }
          }, 3000);
          this.pendingReadTimers.set(remoteJid, readTimeout);

          // 7. Schedule AI Auto-Reply (fires at totalDelaySeconds):
          console.log(
            `[Assistant:${this.userId}] Queuing AI reply in ${totalDelaySeconds}s for ${senderName} (Notification delay: 3s, Total: ${totalDelaySeconds}s)`
          );

          const replyTimeout = setTimeout(async () => {
            this.pendingReplies.delete(remoteJid);
            await this.handleDelayedAiReply(remoteJid, text, senderName);
          }, totalDelaySeconds * 1000);

          this.pendingReplies.set(remoteJid, {
            timeout: replyTimeout,
            incomingMessage: text,
            senderName
          });
        }
      });
    } catch (err) {
      console.error(`[WhatsApp:${this.userId}] Connection error:`, err);
      this.connectionState.status = 'disconnected';
    }
  }

  private async handleDelayedAiReply(remoteJid: string, incomingText: string, senderName: string) {
    if (!this.sock) return;

    try {
      console.log(`[Assistant:${this.userId}] Timer expired without owner replying. AI Assistant stepping in for ${senderName}...`);
      
      const isInitial = !this.greetedChats.has(remoteJid);
      this.greetedChats.add(remoteJid);

      // Show typing indicator
      await this.sock.sendPresenceUpdate('composing', remoteJid);
      await new Promise(r => setTimeout(r, 1200));

      const { text: replyText, messageRelayed } = await aiEngine.generateResponse(
        incomingText,
        senderName,
        remoteJid,
        isInitial,
        this.userId
      );

      // If AI determined no reply should be sent (e.g. bot greeting / suppress), return
      if (!replyText || !replyText.trim()) {
        await this.sock.sendPresenceUpdate('paused', remoteJid);
        return;
      }

      // Send the reply
      await this.sock.sendMessage(remoteJid, { text: replyText });
      await this.sock.sendPresenceUpdate('paused', remoteJid);

      // Increment consecutive AI replies for this sender
      const prevReplies = this.consecutiveAiReplies.get(remoteJid) || 0;
      this.consecutiveAiReplies.set(remoteJid, prevReplies + 1);

      console.log(`[Assistant:${this.userId}] Sent AI response to ${senderName} (${remoteJid}):\n${replyText}\n`);

      if (messageRelayed) {
        console.log(`[Assistant:${this.userId}] 📥 Message saved to Priority Relayed Inbox!`);
      }
    } catch (err) {
      console.error(`[Assistant:${this.userId}] Failed to send AI reply:`, err);
    }
  }

  public async sendManualMessage(remoteJid: string, text: string) {
    if (!this.sock || this.connectionState.status !== 'connected') {
      throw new Error(`WhatsApp client for ${this.userId} is not connected`);
    }
    await this.sock.sendMessage(remoteJid, { text });
  }

  public async logout() {
    try {
      if (this.sock) {
        await this.sock.logout();
        this.sock = null;
      }
      if (fs.existsSync(this.authDir)) {
        fs.rmSync(this.authDir, { recursive: true, force: true });
      }
      this.connectionState.status = 'disconnected';
      this.connectionState.qrDataUrl = null;
      this.connectionState.userPhone = null;
      this.connectionState.userName = null;
    } catch (err) {
      console.error(`[WhatsApp:${this.userId}] Error during logout:`, err);
    }
  }
}
