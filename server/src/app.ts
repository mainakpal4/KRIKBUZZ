import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { Env } from './config/env.js';
import { requireAdmin, requireAuth } from './middleware/auth.js';
import { createAuthRouter } from './routes/auth.js';
import { createHealthRouter } from './routes/health.js';
import { createMatchesRouter } from './routes/matches.js';
import { MatchSimulator } from './sim/simulator.js';

/** Builds the Express application with API routes and static frontend serving. */
export function createApp(
  env: Env,
  simulator: MatchSimulator = new MatchSimulator(),
): Express {
  const app = express();
  app.use(express.json());

  app.use('/api', createHealthRouter());
  app.use('/api/auth', createAuthRouter(env.JWT_SECRET));
  app.use('/api/matches', createMatchesRouter(simulator, env.JWT_SECRET));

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
