import type { Env } from '../config/env.js';
import { BallModel, type BallData } from '../models/Ball.js';
import { CommentaryCacheModel } from '../models/CommentaryCache.js';
import type { LlmCaller } from '../services/moderation.js';
import { callLlm } from './llm.js';

/** Builds the cache key from batter + bowler + outcome (runs, extraType, wicketKind). */
export function buildCommentaryKey(ball: Pick<
  BallData,
  'batter' | 'bowler' | 'totalRuns' | 'extraType' | 'isWicket' | 'wicketKind'
>): string {
  const wicket = ball.isWicket ? (ball.wicketKind ?? 'wicket') : 'none';
  return `${ball.batter}|${ball.bowler}|${ball.totalRuns}|${ball.extraType}|${wicket}`;
}

interface PendingItem {
  ball: BallData;
  key: string;
}

export interface CommentaryServiceDeps {
  env: Pick<Env, 'GROQ_API_KEY' | 'GROQ_MODEL' | 'GEMINI_API_KEY' | 'GEMINI_MODEL'>;
  getViewerCount: (matchId: string) => number;
  onCommentary: (matchId: string, ballSeq: number, commentary: string) => void;
  llm?: LlmCaller;
  batchDelayMs?: number;
  maxBatchSize?: number;
}

/**
 * Generates AI commentary for balls in batches, cached in MongoDB by batter+bowler+outcome,
 * and only calls the LLM when viewers are connected.
 */
export class CommentaryService {
  private readonly deps: CommentaryServiceDeps;
  private readonly llm: LlmCaller;
  private readonly batchDelayMs: number;
  private readonly maxBatchSize: number;
  private pending: PendingItem[] = [];
  private timer: NodeJS.Timeout | null = null;
  private flushing: Promise<void> = Promise.resolve();

  constructor(deps: CommentaryServiceDeps) {
    this.deps = deps;
    this.llm = deps.llm ?? callLlm;
    this.batchDelayMs = deps.batchDelayMs ?? 250;
    this.maxBatchSize = deps.maxBatchSize ?? 4;
  }

  /** Queues a ball for commentary enrichment if viewers are connected. */
  async enqueueBall(ball: BallData): Promise<void> {
    if (this.deps.getViewerCount(ball.matchId) <= 0) {
      return;
    }

    const key = buildCommentaryKey(ball);
    const cached = await CommentaryCacheModel.findOne({ key }).lean();
    if (cached) {
      await BallModel.updateOne(
        { matchId: ball.matchId, seq: ball.seq },
        { $set: { commentary: cached.line } },
      );
      this.deps.onCommentary(ball.matchId, ball.seq, cached.line);
      return;
    }

    this.pending.push({ ball, key });
    if (this.pending.length >= this.maxBatchSize) {
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
      }
      await this.flush();
      return;
    }

    if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.flush();
      }, this.batchDelayMs);
    }
  }

  /** Flushes pending cache misses in one batched LLM request. */
  flush(): Promise<void> {
    const task = this.flushing.then(() => this.executeFlush());
    this.flushing = task.catch(() => undefined);
    return task;
  }

  private async executeFlush(): Promise<void> {
    if (this.pending.length === 0) return;

    const batch = this.pending.splice(0, this.maxBatchSize);
    if (this.deps.getViewerCount(batch[0].ball.matchId) <= 0) {
      return;
    }

    // Deduplicate identical keys within the same batch.
    const uniqueByKey = new Map<string, BallData>();
    for (const item of batch) {
      if (!uniqueByKey.has(item.key)) {
        uniqueByKey.set(item.key, item.ball);
      }
    }

    const entries = Array.from(uniqueByKey.entries());
    const ballLines = entries.map(([key, b], idx) => {
      const outcome = b.isWicket
        ? `WICKET (${b.wicketKind ?? 'out'})`
        : `${b.totalRuns} runs, extra=${b.extraType}`;
      return `${idx + 1}. key="${key}" bowler=${b.bowler} batter=${b.batter} outcome=${outcome}`;
    });

    const reply = await this.llm(
      {
        system:
          'You are a crisp T20 cricket commentator. Given numbered ball data ONLY, return a JSON array of short 1-sentence commentary strings in the exact same order. No markdown.',
        prompt: ballLines.join('\n'),
        maxTokens: 300,
        temperature: 0.4,
      },
      this.deps.env,
    );

    if (!reply) return;

    let lines: string[] = [];
    try {
      const cleaned = reply.text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      const parsed = JSON.parse(cleaned);
      if (Array.isArray(parsed)) {
        lines = parsed.map((v) => String(v).trim()).filter(Boolean);
      }
    } catch {
      return;
    }

    const keyToLine = new Map<string, string>();
    for (let i = 0; i < entries.length; i += 1) {
      const line = lines[i];
      if (!line) continue;
      const [key] = entries[i];
      keyToLine.set(key, line);
      await CommentaryCacheModel.updateOne(
        { key },
        { $setOnInsert: { key, line } },
        { upsert: true },
      );
    }

    for (const item of batch) {
      const line = keyToLine.get(item.key);
      if (!line) continue;
      await BallModel.updateOne(
        { matchId: item.ball.matchId, seq: item.ball.seq },
        { $set: { commentary: line } },
      );
      this.deps.onCommentary(item.ball.matchId, item.ball.seq, line);
    }
  }

  /** Clears any pending batch timer on shutdown. */
  close(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.pending = [];
  }
}
