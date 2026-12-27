import type {
  AuthUser,
  BallData,
  ChatMessage,
  LeaderboardEntry,
  PredictionBucket,
  Scorecard,
} from './types.js';

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(url, { ...options, headers });
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    throw new ApiError(res.status, body.error ?? `Request failed (${res.status})`);
  }
  return body as T;
}

export function signup(payload: {
  email: string;
  password: string;
  name: string;
}): Promise<{ token: string; user: AuthUser }> {
  return requestJson('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function login(payload: {
  email: string;
  password: string;
}): Promise<{ token: string; user: AuthUser }> {
  return requestJson('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchBalls(matchId: string, since = 0): Promise<{ balls: BallData[] }> {
  return requestJson(`/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`);
}

export function fetchScorecard(matchId: string): Promise<Scorecard> {
  return requestJson(`/api/matches/${encodeURIComponent(matchId)}/scorecard`);
}

export function simulateBall(matchId: string, token: string): Promise<{ ball: BallData }> {
  return requestJson(
    `/api/matches/${encodeURIComponent(matchId)}/simulate`,
    { method: 'POST' },
    token,
  );
}

export function submitPrediction(
  matchId: string,
  token: string,
  payload: { innings: 1 | 2; over: number; bucket: PredictionBucket },
): Promise<{
  prediction: { id: string; cycle: number; innings: 1 | 2; over: number; bucket: PredictionBucket };
}> {
  return requestJson(
    `/api/matches/${encodeURIComponent(matchId)}/predictions`,
    { method: 'POST', body: JSON.stringify(payload) },
    token,
  );
}

export function fetchLeaderboard(matchId: string): Promise<{ leaderboard: LeaderboardEntry[] }> {
  return requestJson(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`);
}

export function fetchChat(matchId: string): Promise<{ messages: ChatMessage[] }> {
  return requestJson(`/api/matches/${encodeURIComponent(matchId)}/chat`);
}

export function postChat(
  matchId: string,
  token: string,
  text: string,
): Promise<{ message: ChatMessage }> {
  return requestJson(
    `/api/matches/${encodeURIComponent(matchId)}/chat`,
    { method: 'POST', body: JSON.stringify({ text }) },
    token,
  );
}

export function askMatchQuestion(
  matchId: string,
  token: string,
  question: string,
): Promise<{ answer: string }> {
  return requestJson(
    `/api/matches/${encodeURIComponent(matchId)}/ask`,
    { method: 'POST', body: JSON.stringify({ question }) },
    token,
  );
}
