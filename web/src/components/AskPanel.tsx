import { useState, type FormEvent } from 'react';
import { ApiError, askMatchQuestion } from '../api.js';

interface AskPanelProps {
  matchId: string;
  token: string | null;
  onRequireAuth: () => void;
}

const SAMPLE_QUESTIONS = [
  'What is the current score?',
  'Who is the top scorer?',
  'Who is the best bowler?',
  'What is the current run rate?',
];

export function AskPanel({ matchId, token, onRequireAuth }: AskPanelProps) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submitQuestion(q: string) {
    if (!token) {
      onRequireAuth();
      return;
    }
    const trimmed = q.trim();
    if (!trimmed) return;

    setLoading(true);
    setError(null);
    try {
      const res = await askMatchQuestion(matchId, token, trimmed);
      setAnswer(res.answer);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to ask the match');
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void submitQuestion(question);
  }

  return (
    <section
      aria-label="Ask the match"
      className="rounded-2xl border border-slate-800 bg-slate-900 p-4"
    >
      <h3 className="mb-1 text-sm font-semibold text-white">Ask the Match</h3>
      <p className="mb-3 text-xs text-slate-400">
        All stats are computed directly from live match data.
      </p>

      <div className="mb-3 flex flex-wrap gap-1.5">
        {SAMPLE_QUESTIONS.map((sample) => (
          <button
            key={sample}
            type="button"
            onClick={() => {
              setQuestion(sample);
              void submitQuestion(sample);
            }}
            className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-300 hover:border-emerald-500 hover:text-emerald-200"
          >
            {sample}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="flex gap-2">
        <label htmlFor="ask-input" className="sr-only">
          Ask a question about the match
        </label>
        <input
          id="ask-input"
          type="text"
          maxLength={300}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={token ? 'Ask about score, batters, bowlers...' : 'Log in to ask'}
          className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500"
        />
        <button
          type="submit"
          disabled={loading}
          className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          {loading ? '...' : 'Ask'}
        </button>
      </form>

      {error && (
        <p role="alert" className="mt-2 rounded-lg bg-rose-950/70 px-3 py-2 text-xs text-rose-200">
          {error}
        </p>
      )}

      {answer && (
        <div
          aria-live="polite"
          className="mt-3 rounded-xl border border-emerald-800/60 bg-emerald-950/30 p-3 text-sm text-emerald-100"
        >
          {answer}
        </div>
      )}
    </section>
  );
}
