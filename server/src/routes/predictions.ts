import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { PredictionModel } from '../models/Prediction.js';
import { getLeaderboard, validatePredictionTarget } from '../services/predictions.js';
import type { MatchSimulator } from '../sim/simulator.js';

const predictionSchema = z.object({
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(1).max(20),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

/** Creates the predictions & leaderboard router for /api/matches. */
export function createPredictionsRouter(
  simulator: MatchSimulator,
  jwtSecret: string,
): Router {
  const router = Router();

  router.post('/:id/predictions', requireAuth(jwtSecret), async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    if (id !== simulator.matchId) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const parsed = predictionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid prediction payload' });
      return;
    }

    await simulator.init();
    const cycleBalls = simulator.getCycleBalls();
    const scorecard = simulator.getScorecard();
    const check = validatePredictionTarget(
      parsed.data.innings,
      parsed.data.over,
      cycleBalls,
      scorecard,
      simulator.getConfig(),
    );

    if (!check.ok) {
      const status = check.reason === 'started' ? 409 : 400;
      const message =
        check.reason === 'started'
          ? 'Prediction locked: over has already started'
          : 'Can only predict the next unstarted over';
      res.status(status).json({ error: message });
      return;
    }

    try {
      const created = await PredictionModel.create({
        userId: req.user!.id,
        userName: req.user!.name,
        matchId: id,
        cycle: check.target.cycle,
        innings: check.target.innings,
        over: check.target.over,
        bucket: parsed.data.bucket,
      });

      res.status(201).json({
        prediction: {
          id: String(created._id),
          matchId: created.matchId,
          cycle: created.cycle,
          innings: created.innings,
          over: created.over,
          bucket: created.bucket,
        },
      });
    } catch (err: unknown) {
      const code = typeof err === 'object' && err !== null && 'code' in err
        ? (err as { code?: number }).code
        : undefined;
      if (code === 11000) {
        res.status(409).json({ error: 'Prediction already submitted for this over' });
        return;
      }
      throw err;
    }
  });

  router.get('/:id/leaderboard', async (req, res) => {
    const id = String(req.params.id);
    if (id !== simulator.matchId) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const leaderboard = await getLeaderboard(id);
    res.json({ leaderboard });
  });

  return router;
}
