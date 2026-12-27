import type { BallData } from '../types.js';

interface BallFeedProps {
  balls: BallData[];
  loading: boolean;
}

function formatBadge(ball: BallData): { label: string; tone: string } {
  if (ball.isWicket) return { label: 'W', tone: 'bg-rose-600 text-white' };
  if (ball.extraType === 'wide') return { label: `${ball.totalRuns}WD`, tone: 'bg-amber-500 text-slate-950' };
  if (ball.extraType === 'noball') return { label: `${ball.totalRuns}NB`, tone: 'bg-amber-500 text-slate-950' };
  if (ball.extraType === 'bye') return { label: `${ball.totalRuns}B`, tone: 'bg-sky-600 text-white' };
  if (ball.extraType === 'legbye') return { label: `${ball.totalRuns}LB`, tone: 'bg-sky-600 text-white' };
  if (ball.runsBatter === 6) return { label: '6', tone: 'bg-emerald-500 text-slate-950' };
  if (ball.runsBatter === 4) return { label: '4', tone: 'bg-indigo-500 text-white' };
  if (ball.totalRuns === 0) return { label: '•', tone: 'bg-slate-700 text-slate-200' };
  return { label: String(ball.totalRuns), tone: 'bg-slate-700 text-white' };
}

export function BallFeed({ balls, loading }: BallFeedProps) {
  const ordered = [...balls].sort((a, b) => b.seq - a.seq).slice(0, 40);

  return (
    <section
      aria-label="Ball by ball feed"
      className="rounded-2xl border border-slate-800 bg-slate-900 p-4"
    >
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-white">Ball-by-Ball</h3>
        <span className="text-xs text-slate-400">{balls.length} deliveries</span>
      </div>

      {loading && balls.length === 0 ? (
        <div className="space-y-2">
          <div className="h-12 animate-pulse rounded-lg bg-slate-800" />
          <div className="h-12 animate-pulse rounded-lg bg-slate-800" />
        </div>
      ) : ordered.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-400">
          Waiting for the first delivery...
        </p>
      ) : (
        <ul className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
          {ordered.map((ball) => {
            const badge = formatBadge(ball);
            return (
              <li
                key={ball.seq}
                className="flex items-start gap-3 rounded-xl border border-slate-800/80 bg-slate-950/60 p-3"
              >
                <div className="flex flex-col items-center gap-1">
                  <span
                    className={`inline-flex min-w-9 items-center justify-center rounded-md px-1.5 py-0.5 text-xs font-bold ${badge.tone}`}
                  >
                    {badge.label}
                  </span>
                  <span className="text-[11px] text-slate-400">
                    I{ball.innings} · {ball.over - 1}.{ball.ballInOver}
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-slate-300">
                    {ball.bowler} to {ball.batter}
                  </p>
                  <p className="mt-0.5 text-sm text-slate-100">{ball.commentary}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
