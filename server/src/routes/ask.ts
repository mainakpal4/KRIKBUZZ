import { Router } from 'express';
import { z } from 'zod';
import { askMatch } from '../ai/ask.js';
import type { Env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import type { LlmCaller } from '../services/moderation.js';
import type { MatchSimulator } from '../sim/simulator.js';

const askSchema = z.object({
  question: z.string().trim().min(1).max(300),
});

/** Creates the /api/matches/:id/ask router. */
export function createAskRouter(
  simulator: MatchSimulator,
  env: Env,
  llm?: LlmCaller,
): Router {
  const router = Router();

  router.post('/:id/ask', requireAuth(env.JWT_SECRET), async (req, res) => {
    const id = String(req.params.id);
    if (id !== simulator.matchId) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const parsed = askSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Question must be 1 to 300 characters' });
      return;
    }

    await simulator.init();
    const answer = await askMatch(
      parsed.data.question,
      simulator.getScorecard(),
      simulator.getCycleBalls(),
      env,
      llm,
    );

    res.json({ answer });
  });

  return router;
}
