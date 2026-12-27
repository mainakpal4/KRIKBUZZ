import { Router } from 'express';
import { z } from 'zod';
import type { Env } from '../config/env.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { ChatMessageModel } from '../models/ChatMessage.js';
import { moderateChatText, type LlmCaller } from '../services/moderation.js';
import { UserRateLimiter } from '../services/rateLimit.js';
import type { MatchSimulator } from '../sim/simulator.js';
import type { WsHub } from '../ws/hub.js';

const chatSchema = z.object({
  text: z.string().trim().min(1).max(300),
});

export interface ChatRouterDeps {
  simulator: MatchSimulator;
  env: Env;
  wsHub?: WsHub;
  rateLimiter?: UserRateLimiter;
  llm?: LlmCaller;
}

/** Creates the /api/matches/:id/chat router with rate limiting and moderation. */
export function createChatRouter(deps: ChatRouterDeps): Router {
  const router = Router();
  const limiter = deps.rateLimiter ?? new UserRateLimiter(5, 10_000);

  router.get('/:id/chat', async (req, res) => {
    const id = String(req.params.id);
    if (id !== deps.simulator.matchId) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const recent = await ChatMessageModel.find({ matchId: id })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    const messages = recent.reverse().map((m) => ({
      id: String(m._id),
      matchId: m.matchId,
      userId: String(m.userId),
      userName: m.userName,
      text: m.text,
      createdAt: m.createdAt,
    }));

    res.json({ messages });
  });

  router.post('/:id/chat', requireAuth(deps.env.JWT_SECRET), async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    if (id !== deps.simulator.matchId) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Message text must be 1 to 300 characters' });
      return;
    }

    const rate = limiter.check(req.user!.id);
    if (!rate.allowed) {
      res.status(429).json({
        error: 'Rate limit exceeded: max 5 messages per 10 seconds',
        retryAfterMs: rate.retryAfterMs,
      });
      return;
    }

    const mod = await moderateChatText(parsed.data.text, deps.env, deps.llm);
    if (!mod.allowed) {
      res.status(422).json({ error: 'Message rejected by moderation' });
      return;
    }

    const saved = await ChatMessageModel.create({
      matchId: id,
      userId: req.user!.id,
      userName: req.user!.name,
      text: parsed.data.text,
    });

    const message = {
      id: String(saved._id),
      matchId: saved.matchId,
      userId: String(saved.userId),
      userName: saved.userName,
      text: saved.text,
      createdAt: saved.createdAt,
    };

    deps.wsHub?.broadcastEvent(id, 'chat', { message });
    res.status(201).json({ message });
  });

  return router;
}
