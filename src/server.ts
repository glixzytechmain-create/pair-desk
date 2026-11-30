import express, { Request, Response } from 'express';
import cors from 'cors';
import path from 'path';
import { sessionManager } from './sessionManager';
import { knowledgeManager } from './knowledge';
import { aiEngine } from './aiEngine';

function extractUserId(req: Request): string {
  const headerId = req.headers['x-user-id'] as string;
  const queryId = req.query.userId as string;
  const bodyId = req.body?.userId as string;
  return (headerId || queryId || bodyId || 'default').trim() || 'default';
}

export function createServer() {
  const app = express();

  app.use(cors());
  app.use(express.json());
  app.use(express.static(path.resolve(process.cwd(), 'public')));

  // Get status for this user
  app.get('/api/status', (req: Request, res: Response) => {
    const userId = extractUserId(req);
    const client = sessionManager.getOrCreateSession(userId);
    res.json({
      userId,
      whatsapp: client.getConnectionState(),
      profile: knowledgeManager.getProfile(userId),
      unreadCount: knowledgeManager.getRelayedMessages(userId).filter(m => m.status === 'unread').length
    });
  });

  // Get current QR code for this user
  app.get('/api/qr', (req: Request, res: Response) => {
    const userId = extractUserId(req);
    const client = sessionManager.getOrCreateSession(userId);
    const state = client.getConnectionState();
    if (state.status === 'disconnected' && !state.qrDataUrl) {
      client.startConnection();
    }
    res.json({
      userId,
      status: state.status,
      qrDataUrl: state.qrDataUrl,
      userPhone: state.userPhone,
      userName: state.userName
    });
  });

  // Get & update profile
  app.get('/api/profile', (req: Request, res: Response) => {
    const userId = extractUserId(req);
    res.json(knowledgeManager.getProfile(userId));
  });

  app.post('/api/profile', (req: Request, res: Response) => {
    const userId = extractUserId(req);
    const updated = knowledgeManager.saveProfile(userId, req.body);
    res.json({ success: true, profile: updated });
  });

  // AI Title & Metadata Extraction (Clean title extraction from conversational intro)
  app.post('/api/intro/extract-title', (req: Request, res: Response) => {
    try {
      const { ownerName, introText } = req.body;
      const metadata = aiEngine.extractTitleAndDomain(ownerName || '', introText || '');
      res.json({ success: true, ...metadata });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to extract title' });
    }
  });

  // AI Knowledge Curation Endpoint (Analyzes quick user interview and creates personalized knowledge base)
  app.post('/api/curate-knowledge', async (req: Request, res: Response) => {
    const userId = extractUserId(req);
    try {
      const curatedPartial = await aiEngine.curateUserProfile(req.body, userId);
      const updated = knowledgeManager.saveProfile(userId, curatedPartial);
      res.json({ success: true, profile: updated });
    } catch (err: any) {
      console.error(`[Curate Knowledge:${userId}] Error:`, err);
      res.status(500).json({ error: err.message || 'Failed to curate profile' });
    }
  });
  // Dynamic AI Interview Chat endpoint (interactive multi-turn onboarding interview)
  app.post('/api/interview/chat', async (req: Request, res: Response) => {
    const userId = extractUserId(req);
    try {
      const { intro, messages, chatHistory, questionCount } = req.body;
      const history = messages || chatHistory || [];
      const result = await aiEngine.generateInterviewChat(intro || {}, history, questionCount || 0, userId);
      res.json(result);
    } catch (err: any) {
      console.error(`[Interview Chat:${userId}] Error:`, err);
      res.status(500).json({ error: err.message || 'Failed to generate interview response' });
    }
  });

  // Finalize interview and curate complete UserProfile
  app.post('/api/interview/finalize', async (req: Request, res: Response) => {
    const userId = extractUserId(req);
    try {
      const { intro, messages, chatHistory } = req.body;
      const history = messages || chatHistory || [];
      const curatedPartial = await aiEngine.finalizeInterviewProfile(intro || {}, history, userId);
      const updated = knowledgeManager.saveProfile(userId, curatedPartial);
      res.json({ success: true, profile: updated });
    } catch (err: any) {
      console.error(`[Interview Finalize:${userId}] Error:`, err);
      res.status(500).json({ error: err.message || 'Failed to finalize profile' });
    }
  });

  // Relayed messages inbox
  app.get('/api/messages', (req: Request, res: Response) => {
    const userId = extractUserId(req);
    res.json(knowledgeManager.getRelayedMessages(userId));
  });

  app.patch('/api/messages/:id', (req: Request, res: Response) => {
    const userId = extractUserId(req);
    const { status } = req.body;
    knowledgeManager.markRelayedMessageStatus(userId, req.params.id as string, status);
    res.json({ success: true });
  });

  app.delete('/api/messages/:id', (req: Request, res: Response) => {
    const userId = extractUserId(req);
    knowledgeManager.deleteRelayedMessage(userId, req.params.id as string);
    res.json({ success: true });
  });

  // Simulator endpoint: test conversation directly from browser
  app.post('/api/simulate', async (req: Request, res: Response) => {
    const userId = extractUserId(req);
    const { message, senderName } = req.body;
    if (!message) {
      return res.status(400).json({ error: 'message is required' });
    }

    try {
      const response = await aiEngine.generateResponse(
        message,
        senderName || 'Web Tester',
        'simulator@whatsapp.net',
        false,
        userId
      );
      res.json(response);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Reset simulator history
  app.post('/api/simulate/reset', (req: Request, res: Response) => {
    const userId = extractUserId(req);
    knowledgeManager.clearChatHistory(userId, 'simulator@whatsapp.net');
    res.json({ success: true });
  });

  // Reconnect / start connection
  app.post('/api/reconnect', async (req: Request, res: Response) => {
    const userId = extractUserId(req);
    const client = sessionManager.getOrCreateSession(userId);
    await client.startConnection();
    res.json({ success: true, state: client.getConnectionState() });
  });

  // Disconnect / logout
  app.post('/api/logout', async (req: Request, res: Response) => {
    const userId = extractUserId(req);
    await sessionManager.logout(userId);
    res.json({ success: true });
  });

  // Reset pairing session & pre-keys for fresh QR scan
  app.post('/api/clear-session', async (req: Request, res: Response) => {
    const userId = extractUserId(req);
    await sessionManager.clearSession(userId);
    res.json({ success: true, message: `Session cleared for user ${userId}. Fresh QR code initializing.` });
  });

  app.get('/api/reset-qr', async (req: Request, res: Response) => {
    const userId = extractUserId(req);
    await sessionManager.clearSession(userId);
    res.json({ success: true, message: `Fresh QR initializing for user ${userId}.` });
  });

  return app;
}
