import { useState, type FormEvent } from 'react';
import { ApiError, submitPrediction } from '../api.js';
import type { BallData, LeaderboardEntry, PredictionBucket, Scorecard } from '../types.js';

interface PredictionsPanelProps {
  matchId: string;
  token: string | null;
  scorecard: Scorecard | null;
  balls: BallData[];
  leaderboard: LeaderboardEntry[];
  onRequireAuth: () => void;
}

const BUCKETS: Array<{ value: PredictionBucket; label: string }> = [
  { value: '0-5', label: '0 – 5 runs' },
  { value: '6-10', label: '6 – 10 runs' },
  { value: '11+', label: '11+ runs' },
];

function computeNextTarget(
  scorecard: Scorecard | null,
  balls: BallData[],
): { innings: 1 | 2; over: number } {
  if (!scorecard) return { innings: 1, over: 1 };
  if (scorecard.isMatchComplete) return { innings: 1, over: 1 };

  const activeInnings = scorecard.currentInnings;
  const innCard =
    activeInnings === 2 && scorecard.innings[2]
      ? scorecard.innings[2]
      : scorecard.innings[1];
  const currentOver = Math.floor(innCard.legalBalls / 6) + 1;
  const currentCycleBalls = balls.filter((b) => b.cycle === scorecard.cycle);
  const started = currentCycleBalls.some(
    (b) => b.innings === activeInnings && b.over === currentOver,
  );

  if (!started && currentOver <= 20) {
    return { innings: activeInnings, over: currentOver };
  }
  if (currentOver < 20) {
    return { innings: activeInnings, over: currentOver + 1 };
  }
  if (activeInnings === 1) {
    return { innings: 2, over: 1 };
  }
  return { innings: 1, over: 1 };
}

export function PredictionsPanel({
  matchId,
  token,
  scorecard,
  balls,
  leaderboard,
  onRequireAuth,
}: PredictionsPanelProps) {
  const [bucket, setBucket] = useState<PredictionBucket>('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const target = computeNextTarget(scorecard, balls);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!token) {
      onRequireAuth();
      return;
    }
    setSubmitting(true);
    setStatus(null);
    try {
      const res = await submitPrediction(matchId, token, {
        innings: target.innings,
        over: target.over,
        bucket,
      });
      setStatus({
        type: 'ok',
        text: `Locked in "${res.prediction.bucket}" for Innings ${res.prediction.innings}, Over ${res.prediction.over}.`,
      });
    } catch (err) {
      setStatus({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Could not submit prediction',
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <section
        aria-label="Over prediction"
        className="rounded-2xl border border-slate-800 bg-slate-900 p-4"
      >
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">Predict Next Over</h3>
          <span className="rounded-md bg-emerald-950 px-2 py-0.5 text-xs font-medium text-emerald-300">
            Innings {target.innings} · Over {target.over}
          </span>
        </div>
        <p className="mb-3 text-xs text-slate-400">
          10 pts for exact bucket, 3 pts for adjacent. Locks on the 1st delivery of the over.
        </p>

        <form onSubmit={handleSubmit} className="space-y-3">
          <fieldset>
            <legend className="sr-only">Select predicted runs bucket</legend>
            <div className="grid grid-cols-3 gap-2">
              {BUCKETS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={bucket === opt.value}
                  onClick={() => setBucket(opt.value)}
                  className={`rounded-xl border px-2 py-2.5 text-xs font-semibold transition ${
                    bucket === opt.value
                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                      : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </fieldset>

          {status && (
            <p
              role={status.type === 'err' ? 'alert' : 'status'}
              className={`rounded-lg px-3 py-2 text-xs ${
                status.type === 'ok'
                  ? 'bg-emerald-950/70 text-emerald-200'
                  : 'bg-rose-950/70 text-rose-200'
              }`}
            >
              {status.text}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            {submitting
              ? 'Submitting...'
              : token
                ? `Submit for Over ${target.over}`
                : 'Log in to predict'}
          </button>
        </form>
      </section>

      <section
        aria-label="Leaderboard"
        className="rounded-2xl border border-slate-800 bg-slate-900 p-4"
      >
        <h3 className="mb-3 text-sm font-semibold text-white">Leaderboard</h3>
        {leaderboard.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-400">
            No scored predictions yet. Predict an over to climb the board!
          </p>
        ) : (
          <ol className="divide-y divide-slate-800/80 text-sm">
            {leaderboard.map((entry) => (
              <li key={entry.userId} className="flex items-center justify-between py-2">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-800 text-xs font-bold text-emerald-300">
                    {entry.rank}
                  </span>
                  <span className="font-medium text-slate-100">{entry.name}</span>
                </div>
                <span className="font-bold text-emerald-400">{entry.points} pts</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
