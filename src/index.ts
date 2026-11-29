import dotenv from 'dotenv';
dotenv.config();

// Global crash-prevention: prevents socket timeouts / bad MAC from stopping the daemon
process.on('uncaughtException', (err: any) => {
  console.warn('[Process] Caught uncaughtException safely (keeping assistant alive):', err?.message || err);
});

process.on('unhandledRejection', (reason: any) => {
  console.warn('[Process] Caught unhandledRejection safely (keeping assistant alive):', reason?.message || reason);
});

import { createServer } from './server';
import { sessionManager } from './sessionManager';

const PORT = process.env.PORT || 3005;

async function bootstrap() {
  const app = createServer();

  app.listen(PORT, () => {
    console.log(`\n============================================================`);
    console.log(`🚀 PairDesk Multi-Tenant Cloud Engine is live!`);
    console.log(`🌐 Web Dashboard: http://localhost:${PORT}`);
    console.log(`============================================================\n`);
  });

  // Re-connect any previously active registered user sessions
  await sessionManager.initAllStoredSessions();
}

bootstrap().catch((err) => {
  console.error('[Main] Fatal bootstrap error:', err);
});
