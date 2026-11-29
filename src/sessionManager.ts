import fs from 'fs';
import path from 'path';
import { WhatsAppClient } from './whatsappClient';

export class SessionManager {
  private sessions: Map<string, WhatsAppClient> = new Map();

  constructor() {
    this.ensureSessionsDir();
  }

  private ensureSessionsDir() {
    const dir = path.resolve(process.cwd(), 'data/sessions');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  public getOrCreateSession(userId: string): WhatsAppClient {
    const cleanId = (userId || 'default').trim() || 'default';
    let client = this.sessions.get(cleanId);
    if (!client) {
      client = new WhatsAppClient(cleanId);
      this.sessions.set(cleanId, client);
    }
    return client;
  }

  public getSession(userId: string): WhatsAppClient | undefined {
    const cleanId = (userId || 'default').trim() || 'default';
    return this.sessions.get(cleanId);
  }

  public async clearSession(userId: string) {
    const cleanId = (userId || 'default').trim() || 'default';
    let client = this.sessions.get(cleanId);
    if (!client) {
      client = new WhatsAppClient(cleanId);
      this.sessions.set(cleanId, client);
    }
    await client.clearSession();
  }

  public async logout(userId: string) {
    const cleanId = (userId || 'default').trim() || 'default';
    const client = this.sessions.get(cleanId);
    if (client) {
      await client.logout();
      this.sessions.delete(cleanId);
    }
  }

  public async initAllStoredSessions() {
    this.ensureSessionsDir();
    const sessionsDir = path.resolve(process.cwd(), 'data/sessions');
    try {
      const entries = fs.readdirSync(sessionsDir, { withFileTypes: true });

      console.log(`[SessionManager] Scanning stored sessions in ${sessionsDir}...`);
      for (const entry of entries) {
        if (entry.isDirectory()) {
          const userId = entry.name;
          const credsPath = path.join(sessionsDir, userId, 'auth_info_baileys', 'creds.json');
          if (fs.existsSync(credsPath)) {
            console.log(`[SessionManager] Found existing registered credentials for user: ${userId}. Starting 24/7 session...`);
            const client = this.getOrCreateSession(userId);
            client.startConnection().catch(err => {
              console.error(`[SessionManager] Error starting session for ${userId}:`, err);
            });
          }
        }
      }
    } catch (err) {
      console.warn('[SessionManager] Error scanning sessions directory:', err);
    }
  }
}

export const sessionManager = new SessionManager();
