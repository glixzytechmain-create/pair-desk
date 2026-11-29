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
  // Keeps track of chats where assistant already greeted
  private greetedChats: Set<string> = new Set();
  private retryCache = new SimpleCacheStore();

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
            if (this.pendingReplies.has(remoteJid)) {
              console.log(`[Assistant:${this.userId}] Owner replied personally to ${remoteJid}! Canceling pending AI reply timer.`);
              clearTimeout(this.pendingReplies.get(remoteJid)!.timeout);
              this.pendingReplies.delete(remoteJid);
            }
            continue;
          }

          // Mark message as read/delivered so sender gets blue ticks and WhatsApp servers know the client is active
          if (this.sock && m.key) {
            try {
              await this.sock.readMessages([m.key]);
            } catch (e) {}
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

          // Cancel any existing timer for this contact and re-queue with latest message
          if (this.pendingReplies.has(remoteJid)) {
            clearTimeout(this.pendingReplies.get(remoteJid)!.timeout);
          }

          // Determine reply delay based on status:
          // If offline, away, or busy: reply quickly (2 seconds)
          // If online: wait replyDelaySeconds (default 4s) to give owner time to reply first!
          const delaySeconds =
            profile.currentStatus === 'online'
              ? Math.max(2, profile.replyDelaySeconds || 4)
              : 2;

          console.log(
            `[Assistant:${this.userId}] Queuing AI reply in ${delaySeconds}s for ${senderName} (Status: ${profile.currentStatus})`
          );

          const timeout = setTimeout(async () => {
            this.pendingReplies.delete(remoteJid);
            await this.handleDelayedAiReply(remoteJid, text, senderName);
          }, delaySeconds * 1000);

          this.pendingReplies.set(remoteJid, {
            timeout,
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

      // Send the reply
      await this.sock.sendMessage(remoteJid, { text: replyText });
      await this.sock.sendPresenceUpdate('paused', remoteJid);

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
