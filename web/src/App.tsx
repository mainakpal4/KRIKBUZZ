import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  fetchBalls,
  fetchChat,
  fetchLeaderboard,
  fetchScorecard,
  simulateBall,
} from './api.js';
import { AskPanel } from './components/AskPanel.js';
import { AuthPanel } from './components/AuthPanel.js';
import { BallFeed } from './components/BallFeed.js';
import { ChatPanel } from './components/ChatPanel.js';
import { PredictionsPanel } from './components/PredictionsPanel.js';
import { Scoreboard } from './components/Scoreboard.js';
import type {
  AuthUser,
  BallData,
  ChatMessage,
  InningsSummary,
  LeaderboardEntry,
  Scorecard,
} from './types.js';

const MATCH_ID = 'demo';
const STORAGE_TOKEN_KEY = 'krikbuzz_token';
const STORAGE_USER_KEY = 'krikbuzz_user';
const STORAGE_SCORECARD_KEY = 'krikbuzz_scorecard';

type MobileTab = 'feed' | 'predict' | 'chat' | 'ask';
type WsStatus = 'connecting' | 'live' | 'reconnecting';

function loadStoredAuth(): { token: string | null; user: AuthUser | null } {
  try {
    const token = localStorage.getItem(STORAGE_TOKEN_KEY);
    const rawUser = localStorage.getItem(STORAGE_USER_KEY);
    const user = rawUser ? (JSON.parse(rawUser) as AuthUser) : null;
    return { token, user };
  } catch {
    return { token: null, user: null };
  }
}

export default function App() {
  const initialAuth = loadStoredAuth();
  const [token, setToken] = useState<string | null>(initialAuth.token);
  const [user, setUser] = useState<AuthUser | null>(initialAuth.user);
  const [showAuth, setShowAuth] = useState(false);

  const [scorecard, setScorecard] = useState<Scorecard | null>(() => {
    try {
      const cached = localStorage.getItem(STORAGE_SCORECARD_KEY);
      return cached ? (JSON.parse(cached) as Scorecard) : null;
    } catch {
      return null;
    }
  });
  const [balls, setBalls] = useState<BallData[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [inningsSummary, setInningsSummary] = useState<InningsSummary | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<WsStatus>('connecting');
  const [activeTab, setActiveTab] = useState<MobileTab>('feed');
  const [simulating, setSimulating] = useState(false);

  const lastSeqRef = useRef<number>(0);
  const seenSeqsRef = useRef<Set<number>>(new Set());

  const loadInitialData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [ballsRes, cardRes, lbRes, chatRes] = await Promise.all([
        fetchBalls(MATCH_ID, 0),
        fetchScorecard(MATCH_ID),
        fetchLeaderboard(MATCH_ID),
        fetchChat(MATCH_ID),
      ]);

      const seqs = new Set<number>();
      for (const b of ballsRes.balls) {
        seqs.add(b.seq);
        if (b.seq > lastSeqRef.current) lastSeqRef.current = b.seq;
      }
      seenSeqsRef.current = seqs;

      setBalls(ballsRes.balls);
      setScorecard(cardRes);
      try {
        localStorage.setItem(STORAGE_SCORECARD_KEY, JSON.stringify(cardRes));
      } catch {
        // Ignore storage quota errors
      }
      setLeaderboard(lbRes.leaderboard);
      setChatMessages(chatRes.messages);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Failed to load match data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  useEffect(() => {
    let disposed = false;
    let ws: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    function connect() {
      if (disposed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const sinceQuery = lastSeqRef.current > 0 ? `&since=${lastSeqRef.current}` : '';
      const url = `${proto}//${window.location.host}/ws?matchId=${MATCH_ID}${sinceQuery}`;

      setWsStatus(attempt === 0 ? 'connecting' : 'reconnecting');
      ws = new WebSocket(url);

      ws.onopen = () => {
        attempt = 0;
        setWsStatus('live');
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as
            | { type: 'ball'; seq: number; ball: BallData }
            | { type: 'commentary'; ballSeq: number; commentary: string }
            | { type: 'chat'; message: ChatMessage }
            | { type: 'leaderboard'; leaderboard: LeaderboardEntry[] }
            | { type: 'summary'; summary: InningsSummary };

          if (msg.type === 'ball') {
            if (seenSeqsRef.current.has(msg.seq)) return;
            seenSeqsRef.current.add(msg.seq);
            if (msg.seq > lastSeqRef.current) lastSeqRef.current = msg.seq;

            setBalls((prev) => [...prev.slice(-140), msg.ball]);
            void fetchScorecard(MATCH_ID)
              .then((card) => {
                if (!disposed) {
                  setScorecard(card);
                  try {
                    localStorage.setItem(STORAGE_SCORECARD_KEY, JSON.stringify(card));
                  } catch {
                    // Ignore storage quota errors
                  }
                }
              })
              .catch(() => undefined);
          } else if (msg.type === 'commentary') {
            setBalls((prev) =>
              prev.map((b) =>
                b.seq === msg.ballSeq ? { ...b, commentary: msg.commentary } : b,
              ),
            );
          } else if (msg.type === 'chat') {
            setChatMessages((prev) => {
              if (prev.some((m) => m.id === msg.message.id)) return prev;
              return [...prev.slice(-49), msg.message];
            });
          } else if (msg.type === 'leaderboard') {
            setLeaderboard(msg.leaderboard);
          } else if (msg.type === 'summary') {
            setInningsSummary(msg.summary);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        setWsStatus('reconnecting');
        const delayMs = Math.min(10_000, 1000 * 2 ** attempt);
        attempt += 1;
        retryTimer = setTimeout(connect, delayMs);
      };

      ws.onerror = () => {
        ws?.close();
      };
    }

    connect();
    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      ws?.close();
    };
  }, []);

  function handleAuthSuccess(newToken: string, newUser: AuthUser) {
    setToken(newToken);
    setUser(newUser);
    setShowAuth(false);
    localStorage.setItem(STORAGE_TOKEN_KEY, newToken);
    localStorage.setItem(STORAGE_USER_KEY, JSON.stringify(newUser));
  }

  function handleLogout() {
    setToken(null);
    setUser(null);
    localStorage.removeItem(STORAGE_TOKEN_KEY);
    localStorage.removeItem(STORAGE_USER_KEY);
  }

  async function handleAdminSimulate() {
    if (!token || user?.role !== 'admin') return;
    setSimulating(true);
    try {
      await simulateBall(MATCH_ID, token);
    } catch {
      // Errors surface via API/UI if token expired
    } finally {
      setSimulating(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500 text-sm font-black text-slate-950">
              KB
            </span>
            <div>
              <h1 className="text-base font-bold leading-tight text-white">Krikbuzz Live</h1>
              <div className="flex items-center gap-1.5 text-[11px]">
                <span
                  className={`inline-block h-2 w-2 rounded-full ${
                    wsStatus === 'live'
                      ? 'bg-emerald-400'
                      : wsStatus === 'reconnecting'
                        ? 'bg-amber-400 animate-pulse'
                        : 'bg-slate-400 animate-pulse'
                  }`}
                />
                <span role="status" className="text-slate-300">
                  {wsStatus === 'live'
                    ? 'Live'
                    : wsStatus === 'reconnecting'
                      ? 'Reconnecting...'
                      : 'Connecting...'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {user?.role === 'admin' && (
              <button
                type="button"
                disabled={simulating}
                onClick={handleAdminSimulate}
                className="rounded-lg bg-amber-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {simulating ? 'Bowling...' : 'Bowl Ball'}
              </button>
            )}

            {user ? (
              <div className="flex items-center gap-2">
                <span className="hidden text-xs text-slate-300 sm:inline">
                  {user.name} ({user.role})
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                >
                  Log out
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowAuth((prev) => !prev)}
                className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                {showAuth ? 'Close' : 'Log in'}
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-4 px-4 py-4">
        {showAuth && !user && (
          <div className="mx-auto max-w-md">
            <AuthPanel onSuccess={handleAuthSuccess} onCancel={() => setShowAuth(false)} />
          </div>
        )}

        <Scoreboard
          scorecard={scorecard}
          loading={loading}
          error={loadError}
          onRetry={() => void loadInitialData()}
        />

        {inningsSummary && (
          <section
            aria-label="Innings summary"
            className="rounded-2xl border border-emerald-700/60 bg-emerald-950/30 p-4"
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-emerald-300">
                Innings {inningsSummary.innings} Summary · {inningsSummary.battingTeam}{' '}
                {inningsSummary.score} ({inningsSummary.overs} ov)
              </h3>
              <button
                type="button"
                onClick={() => setInningsSummary(null)}
                className="text-xs text-slate-400 hover:text-slate-200"
              >
                Dismiss
              </button>
            </div>
            <ul className="list-disc space-y-1 pl-5 text-xs text-slate-100">
              {inningsSummary.highlights.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          </section>
        )}

        {/* Mobile navigation tabs */}
        <nav aria-label="Match sections" className="grid grid-cols-4 gap-1.5 md:hidden">
          {(
            [
              { id: 'feed', label: 'Feed' },
              { id: 'predict', label: 'Predict' },
              { id: 'chat', label: 'Chat' },
              { id: 'ask', label: 'Ask AI' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-current={activeTab === tab.id ? 'page' : undefined}
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-xl py-2 text-xs font-semibold ${
                activeTab === tab.id
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-slate-900 text-slate-300'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        {/* Responsive layout: tabbed on mobile, 2-column grid on desktop */}
        <div className="grid gap-4 md:grid-cols-12">
          <div className={`space-y-4 md:col-span-7 ${activeTab === 'feed' ? 'block' : 'hidden md:block'}`}>
            <BallFeed balls={balls} loading={loading} />
            <div className="hidden md:block">
              <AskPanel
                matchId={MATCH_ID}
                token={token}
                onRequireAuth={() => setShowAuth(true)}
              />
            </div>
          </div>

          <div className="space-y-4 md:col-span-5">
            <div className={activeTab === 'predict' ? 'block' : 'hidden md:block'}>
              <PredictionsPanel
                matchId={MATCH_ID}
                token={token}
                scorecard={scorecard}
                balls={balls}
                leaderboard={leaderboard}
                onRequireAuth={() => setShowAuth(true)}
              />
            </div>

            <div className={activeTab === 'chat' ? 'block' : 'hidden md:block'}>
              <ChatPanel
                matchId={MATCH_ID}
                token={token}
                messages={chatMessages}
                loading={loading}
                onRequireAuth={() => setShowAuth(true)}
                onSent={(msg) =>
                  setChatMessages((prev) =>
                    prev.some((m) => m.id === msg.id) ? prev : [...prev.slice(-49), msg],
                  )
                }
              />
            </div>

            <div className={activeTab === 'ask' ? 'block md:hidden' : 'hidden'}>
              <AskPanel
                matchId={MATCH_ID}
                token={token}
                onRequireAuth={() => setShowAuth(true)}
              />
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
