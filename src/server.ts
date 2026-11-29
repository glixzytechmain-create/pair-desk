import express, { Request, Response } from 'express';
import cors from 'cors';
import path from 'path';
import { whatsappClient } from './whatsappClient';
import { knowledgeManager } from './knowledge';
import { aiEngine } from './aiEngine';

export function createServer() {
  const app = express();

  app.use(cors());
  app.use(express.json());
  app.use(express.static(path.resolve(process.cwd(), 'public')));

  // Get status
  app.get('/api/status', (_req: Request, res: Response) => {
    res.json({
      whatsapp: whatsappClient.getConnectionState(),
      profile: knowledgeManager.getProfile(),
      unreadCount: knowledgeManager.getRelayedMessages().filter(m => m.status === 'unread').length
    });
  });

  // Get current QR code
  app.get('/api/qr', (_req: Request, res: Response) => {
    const state = whatsappClient.getConnectionState();
    if (state.status === 'disconnected' && !state.qrDataUrl) {
      whatsappClient.startConnection();
    }
    res.json({
      status: state.status,
      qrDataUrl: state.qrDataUrl,
      userPhone: state.userPhone,
      userName: state.userName
    });
  });

  // Get & update profile
  app.get('/api/profile', (_req: Request, res: Response) => {
    res.json(knowledgeManager.getProfile());
  });

  app.post('/api/profile', (req: Request, res: Response) => {
    const updated = knowledgeManager.saveProfile(req.body);
    res.json({ success: true, profile: updated });
  });

  // Relayed messages inbox
  app.get('/api/messages', (_req: Request, res: Response) => {
    res.json(knowledgeManager.getRelayedMessages());
  });

  app.patch('/api/messages/:id', (req: Request, res: Response) => {
    const { status } = req.body;
    knowledgeManager.markRelayedMessageStatus(req.params.id as string, status);
    res.json({ success: true });
  });

  app.delete('/api/messages/:id', (req: Request, res: Response) => {
    knowledgeManager.deleteRelayedMessage(req.params.id as string);
    res.json({ success: true });
  });

  // Simulator endpoint: test conversation directly from browser
  app.post('/api/simulate', async (req: Request, res: Response) => {
    const { message, senderName } = req.body;
    if (!message) {
      return res.status(400).json({ error: 'message is required' });
    }

    try {
      const response = await aiEngine.generateResponse(
        message,
        senderName || 'Web Tester',
        'simulator@whatsapp.net',
        false
      );
      res.json(response);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Reset simulator history
  app.post('/api/simulate/reset', (_req: Request, res: Response) => {
    knowledgeManager.clearChatHistory('simulator@whatsapp.net');
    res.json({ success: true });
  });

  // Reconnect / start connection
  app.post('/api/reconnect', async (_req: Request, res: Response) => {
    await whatsappClient.startConnection();
    res.json({ success: true, state: whatsappClient.getConnectionState() });
  });

  // Disconnect / logout
  app.post('/api/logout', async (_req: Request, res: Response) => {
    await whatsappClient.logout();
    res.json({ success: true });
  });

  // Reset pairing session & pre-keys for fresh QR scan
  app.post('/api/clear-session', async (_req: Request, res: Response) => {
    await whatsappClient.clearSession();
    res.json({ success: true, message: 'Session cleared. Fresh QR code initializing.' });
  });

  app.get('/api/reset-qr', async (_req: Request, res: Response) => {
    await whatsappClient.clearSession();
    res.json({ success: true, message: 'Fresh QR initializing.' });
  });

  return app;
}
