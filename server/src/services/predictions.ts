import type { BallData } from '../models/Ball.js';
import { PredictionModel, type PredictionBucket } from '../models/Prediction.js';
import type { MatchTeamsConfig, Scorecard } from '../sim/scoring.js';

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
}

const BUCKETS: PredictionBucket[] = ['0-5', '6-10', '11+'];

/** Maps total runs in an over (including extras) to its prediction bucket. */
export function runsToBucket(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

/** Computes prediction points: 10 exact, 3 adjacent, 0 otherwise. */
export function scoreBucket(predicted: PredictionBucket, actualRuns: number): number {
  const actualBucket = runsToBucket(actualRuns);
  const diff = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(actualBucket));
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

export interface TargetOverInfo {
  cycle: number;
  innings: 1 | 2;
  over: number;
}

/**
 * Determines the single next unstarted over allowed for predictions.
 * Returns { cycle, innings, over } for the next unstarted over.
 */
export function getNextUnstartedOver(
  cycleBalls: BallData[],
  scorecard: Scorecard,
  config: MatchTeamsConfig,
): TargetOverInfo {
  const cycle = scorecard.cycle;

  if (scorecard.isMatchComplete) {
    return { cycle: cycle + 1, innings: 1, over: 1 };
  }

  const activeInnings = scorecard.currentInnings;
  const innCard =
    activeInnings === 2 && scorecard.innings[2]
      ? scorecard.innings[2]
      : scorecard.innings[1];

  const currentOver = Math.floor(innCard.legalBalls / 6) + 1;
  const hasCurrentOverStarted = cycleBalls.some(
    (b) => b.innings === activeInnings && b.over === currentOver,
  );

  if (!hasCurrentOverStarted && currentOver <= config.oversLimit) {
    return { cycle, innings: activeInnings, over: currentOver };
  }

  if (currentOver < config.oversLimit) {
    return { cycle, innings: activeInnings, over: currentOver + 1 };
  }

  if (activeInnings === 1) {
    return { cycle, innings: 2, over: 1 };
  }

  return { cycle: cycle + 1, innings: 1, over: 1 };
}

/**
 * Checks whether a requested (innings, over) is valid for prediction:
 * - Only the next unstarted over is accepted.
 * - Already started/completed overs in the current cycle -> 'started' (409).
 * - Any other over -> 'invalid' (400).
 */
export function validatePredictionTarget(
  reqInnings: 1 | 2,
  reqOver: number,
  cycleBalls: BallData[],
  scorecard: Scorecard,
  config: MatchTeamsConfig,
): { ok: true; target: TargetOverInfo } | { ok: false; reason: 'started' | 'invalid' } {
  const next = getNextUnstartedOver(cycleBalls, scorecard, config);

  if (next.cycle === scorecard.cycle && reqInnings === next.innings && reqOver === next.over) {
    return { ok: true, target: next };
  }

  // If the match is complete, only next cycle's (1, 1) is unstarted; current cycle overs are started/done.
  if (scorecard.isMatchComplete) {
    if (reqInnings === 1 && reqOver === 1 && next.cycle > scorecard.cycle) {
      return { ok: true, target: next };
    }
    return { ok: false, reason: 'started' };
  }

  const activeInnings = scorecard.currentInnings;
  if (reqInnings < activeInnings) {
    return { ok: false, reason: 'started' };
  }

  if (reqInnings === activeInnings) {
    const innCard =
      activeInnings === 2 && scorecard.innings[2]
        ? scorecard.innings[2]
        : scorecard.innings[1];
    const currentOver = Math.floor(innCard.legalBalls / 6) + 1;
    const hasCurrentOverStarted = cycleBalls.some(
      (b) => b.innings === activeInnings && b.over === currentOver,
    );

    if (reqOver < currentOver || (reqOver === currentOver && hasCurrentOverStarted)) {
      return { ok: false, reason: 'started' };
    }
  }

  return { ok: false, reason: 'invalid' };
}

/**
 * Idempotently scores all unscored predictions for a completed (or short-ended) over.
 * Returns the number of predictions newly scored.
 */
export async function scoreOverPredictions(
  matchId: string,
  cycle: number,
  innings: 1 | 2,
  over: number,
  overBalls: BallData[],
): Promise<number> {
  if (overBalls.length === 0) return 0;

  const actualRuns = overBalls.reduce((sum, b) => sum + b.totalRuns, 0);
  const now = new Date();
  let updatedCount = 0;

  for (const bucket of BUCKETS) {
    const points = scoreBucket(bucket, actualRuns);
    const res = await PredictionModel.updateMany(
      {
        matchId,
        cycle,
        innings,
        over,
        bucket,
        scoredAt: null,
      },
      {
        $set: {
          pointsAwarded: points,
          scoredAt: now,
        },
      },
    );
    updatedCount += res.modifiedCount;
  }

  return updatedCount;
}

/** Computes the cumulative leaderboard across all cycles for a match. */
export async function getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
  const rows = await PredictionModel.aggregate<{
    _id: unknown;
    name: string;
    points: number;
  }>([
    { $match: { matchId } },
    {
      $group: {
        _id: '$userId',
        name: { $last: '$userName' },
        points: { $sum: { $ifNull: ['$pointsAwarded', 0] } },
      },
    },
    { $sort: { points: -1, name: 1 } },
  ]);

  return rows.map((row, idx) => ({
    rank: idx + 1,
    userId: String(row._id),
    name: row.name,
    points: row.points,
  }));
}
