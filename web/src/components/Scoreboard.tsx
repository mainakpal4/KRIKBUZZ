import { useState } from 'react';
import type { Scorecard } from '../types.js';

interface ScoreboardProps {
  scorecard: Scorecard | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

export function Scoreboard({ scorecard, loading, error, onRetry }: ScoreboardProps) {
  const [expanded, setExpanded] = useState(false);

  if (loading && !scorecard) {
    return (
      <section
        aria-label="Scoreboard loading"
        className="animate-pulse rounded-2xl border border-slate-800 bg-slate-900 p-4"
      >
        <div className="mb-2 h-4 w-40 rounded bg-slate-800" />
        <div className="h-8 w-56 rounded bg-slate-800" />
      </section>
    );
  }

  if (error && !scorecard) {
    return (
      <section
        role="alert"
        className="rounded-2xl border border-rose-800 bg-rose-950/40 p-4 text-sm text-rose-200"
      >
        <p className="mb-2">{error}</p>
        <button
          type="button"
          onClick={onRetry}
          className="rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-600"
        >
          Retry
        </button>
      </section>
    );
  }

  if (!scorecard) return null;

  const active =
    scorecard.currentInnings === 2 && scorecard.innings[2]
      ? scorecard.innings[2]
      : scorecard.innings[1];

  const needed =
    active.innings === 2 && active.target !== null
      ? Math.max(0, active.target - active.runs)
      : null;

  return (
    <section
      aria-label="Live scoreboard"
      className="rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950/40 p-4 shadow-lg"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-emerald-400">
            Cycle {scorecard.cycle} · Innings {active.innings}
          </p>
          <h2 className="text-lg font-bold text-white">
            {active.battingTeam}{' '}
            <span className="text-sm font-normal text-slate-400">vs {active.bowlingTeam}</span>
          </h2>
        </div>

        <div aria-live="polite" aria-atomic="true" className="text-right">
          <div className="text-3xl font-extrabold tracking-tight text-white">
            {active.runs}/{active.wickets}{' '}
            <span className="text-base font-medium text-slate-300">({active.overs} ov)</span>
          </div>
          <p className="text-xs text-slate-300">
            CRR: <span className="font-semibold text-emerald-300">{active.runRate.toFixed(2)}</span>
            {active.target !== null && (
              <>
                {' '}
                · Target: <span className="font-semibold text-amber-300">{active.target}</span>
              </>
            )}
          </p>
        </div>
      </div>

      {scorecard.resultText ? (
        <p className="mt-2 rounded-lg bg-emerald-950/70 px-3 py-1.5 text-xs font-semibold text-emerald-200">
          {scorecard.resultText}
        </p>
      ) : needed !== null ? (
        <p className="mt-2 text-xs text-amber-200">
          {active.battingTeam} need <span className="font-semibold">{needed}</span> more run
          {needed === 1 ? '' : 's'} to win
        </p>
      ) : null}

      <div className="mt-3 grid grid-cols-1 gap-2 border-t border-slate-800 pt-3 text-xs sm:grid-cols-3">
        <div className="rounded-lg bg-slate-950/60 px-3 py-2">
          <span className="text-slate-400">Striker: </span>
          <span className="font-semibold text-white">{active.striker}*</span>
        </div>
        <div className="rounded-lg bg-slate-950/60 px-3 py-2">
          <span className="text-slate-400">Non-striker: </span>
          <span className="font-medium text-slate-200">{active.nonStriker}</span>
        </div>
        <div className="rounded-lg bg-slate-950/60 px-3 py-2">
          <span className="text-slate-400">Bowler: </span>
          <span className="font-semibold text-emerald-300">{active.bowler}</span>
        </div>
      </div>

      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="mt-3 text-xs font-medium text-emerald-400 hover:text-emerald-300"
      >
        {expanded ? 'Hide full scorecard ▲' : 'Show full scorecard ▼'}
      </button>

      {expanded && (
        <div className="mt-3 grid gap-4 border-t border-slate-800 pt-3 md:grid-cols-2">
          <div>
            <h3 className="mb-1.5 text-xs font-semibold uppercase text-slate-400">Batters</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-slate-400">
                  <tr>
                    <th className="py-1">Batter</th>
                    <th className="py-1 text-right">R</th>
                    <th className="py-1 text-right">B</th>
                    <th className="py-1 text-right">4s</th>
                    <th className="py-1 text-right">6s</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {active.batters.map((b) => (
                    <tr key={b.name}>
                      <td className="py-1 pr-2">
                        <span className={b.out ? 'text-slate-400' : 'font-medium text-white'}>
                          {b.name}
                        </span>
                        {b.out && (
                          <span className="ml-1 text-[10px] text-rose-400">({b.wicketKind})</span>
                        )}
                      </td>
                      <td className="py-1 text-right font-semibold">{b.runs}</td>
                      <td className="py-1 text-right text-slate-300">{b.balls}</td>
                      <td className="py-1 text-right text-slate-400">{b.fours}</td>
                      <td className="py-1 text-right text-slate-400">{b.sixes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <h3 className="mb-1.5 text-xs font-semibold uppercase text-slate-400">Bowlers</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-slate-400">
                  <tr>
                    <th className="py-1">Bowler</th>
                    <th className="py-1 text-right">O</th>
                    <th className="py-1 text-right">R</th>
                    <th className="py-1 text-right">W</th>
                    <th className="py-1 text-right">Econ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {active.bowlers.map((bw) => (
                    <tr key={bw.name}>
                      <td className="py-1 pr-2 font-medium text-white">{bw.name}</td>
                      <td className="py-1 text-right text-slate-300">{bw.overs}</td>
                      <td className="py-1 text-right text-slate-300">{bw.runs}</td>
                      <td className="py-1 text-right font-semibold text-emerald-300">{bw.wickets}</td>
                      <td className="py-1 text-right text-slate-400">{bw.economy.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
