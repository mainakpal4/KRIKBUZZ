import { Router } from 'express';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { BallModel } from '../models/Ball.js';
import type { MatchSimulator } from '../sim/simulator.js';

/** Creates the /api/matches router for match info, balls, scorecard, and admin simulate. */
export function createMatchesRouter(
  simulator: MatchSimulator,
  jwtSecret: string,
): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const summary = await simulator.getMatchSummary();
    res.json({ matches: [summary] });
  });

  router.get('/:id/balls', async (req, res) => {
    const { id } = req.params;
    if (id !== simulator.matchId) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const sinceRaw = req.query.since;
    let since = 0;
    if (sinceRaw !== undefined) {
      const parsed = Number(sinceRaw);
      if (!Number.isInteger(parsed) || parsed < 0) {
        res.status(400).json({ error: 'Invalid since parameter' });
        return;
      }
      since = parsed;
    }

    const balls = await BallModel.find({
      matchId: id,
      seq: { $gt: since },
    })
      .sort({ seq: 1 })
      .lean();

    res.json({ balls });
  });

  router.get('/:id/scorecard', async (req, res) => {
    const { id } = req.params;
    if (id !== simulator.matchId) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    await simulator.init();
    res.json(simulator.getScorecard());
  });

  router.post(
    '/:id/simulate',
    requireAuth(jwtSecret),
    requireAdmin,
    async (req, res) => {
      const id = String(req.params.id);
      if (id !== simulator.matchId) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      const ball = await simulator.bowlNextBall();
      res.status(201).json({ ball });
    },
  );

  return router;
}
