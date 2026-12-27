import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { Env } from './config/env.js';
import { requireAdmin, requireAuth } from './middleware/auth.js';
import type { LlmCaller } from './services/moderation.js';
import type { UserRateLimiter } from './services/rateLimit.js';
import { createAskRouter } from './routes/ask.js';
import { createAuthRouter } from './routes/auth.js';
import { createChatRouter } from './routes/chat.js';
import { createHealthRouter } from './routes/health.js';
import { createMatchesRouter } from './routes/matches.js';
import { createPredictionsRouter } from './routes/predictions.js';
import { MatchSimulator } from './sim/simulator.js';
import type { WsHub } from './ws/hub.js';

export interface AppOptions {
  wsHub?: WsHub;
  rateLimiter?: UserRateLimiter;
  llm?: LlmCaller;
}

/** Builds the Express application with API routes and static frontend serving. */
export function createApp(
  env: Env,
  simulator: MatchSimulator = new MatchSimulator(),
  options: AppOptions = {},
): Express {
  const app = express();
  app.use(express.json());

  app.use('/api', createHealthRouter());
  app.use('/api/auth', createAuthRouter(env.JWT_SECRET));
  app.use('/api/matches', createMatchesRouter(simulator, env.JWT_SECRET));
  app.use('/api/matches', createPredictionsRouter(simulator, env.JWT_SECRET));
  app.use('/api/matches', createAskRouter(simulator, env, options.llm));
  app.use(
    '/api/matches',
    createChatRouter({
      simulator,
      env,
      wsHub: options.wsHub,
      rateLimiter: options.rateLimiter,
      llm: options.llm,
    }),
  );

  // Admin-only role check endpoint used to verify role enforcement in P1.
  app.get('/api/admin/ping', requireAuth(env.JWT_SECRET), requireAdmin, (_req, res) => {
    res.json({ status: 'ok', role: 'admin' });
  });

  const webDist = path.resolve(process.cwd(), 'web', 'dist');
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get(/^\/(?!api|ws).*/, (_req, res) => {
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : 'Internal server error';
    res.status(500).json({ error: message });
  });

  return app;
}
