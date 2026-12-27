export type UserRole = 'fan' | 'admin';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export type ExtraType = 'none' | 'wide' | 'noball' | 'bye' | 'legbye';

export interface BallData {
  matchId: string;
  cycle: number;
  seq: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsBatter: number;
  runsExtras: number;
  totalRuns: number;
  extraType: ExtraType;
  isLegal: boolean;
  isWicket: boolean;
  wicketKind: string | null;
  dismissedPlayer: string | null;
  commentary: string;
}

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
  wicketKind: string | null;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
  economy: number;
}

export interface InningsScorecard {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  isComplete: boolean;
  striker: string;
  nonStriker: string;
  bowler: string;
  batters: BatterStats[];
  bowlers: BowlerStats[];
}

export interface Scorecard {
  matchId: string;
  cycle: number;
  currentInnings: 1 | 2;
  isMatchComplete: boolean;
  resultText: string | null;
  innings: {
    1: InningsScorecard;
    2?: InningsScorecard;
  };
}

export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
}

export interface ChatMessage {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface InningsSummary {
  cycle: number;
  innings: 1 | 2;
  battingTeam: string;
  score: string;
  overs: string;
  highlights: string[];
}
