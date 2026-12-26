import type { BallData, ExtraType } from '../models/Ball.js';

export interface MatchTeamsConfig {
  matchId: string;
  teamA: string;
  teamB: string;
  teamAPlayers: string[];
  teamBPlayers: string[];
  oversLimit: number;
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

export interface NextDeliveryContext {
  innings: 1 | 2;
  over: number;
  legalBallsInOver: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  startsNewCycle: boolean;
}

/** Formats legal balls as cricket overs string (e.g. 14 -> "2.2"). */
export function formatOvers(legalBalls: number): string {
  const completed = Math.floor(legalBalls / 6);
  const remainder = legalBalls % 6;
  return `${completed}.${remainder}`;
}

/** Computes run rate = runs * 6 / legalBalls, rounded to 2 decimal places. */
export function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

function getOrCreateBatter(map: Map<string, BatterStats>, name: string): BatterStats {
  let entry = map.get(name);
  if (!entry) {
    entry = { name, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, wicketKind: null };
    map.set(name, entry);
  }
  return entry;
}

function getOrCreateBowler(map: Map<string, BowlerStats>, name: string): BowlerStats {
  let entry = map.get(name);
  if (!entry) {
    entry = { name, legalBalls: 0, overs: '0.0', runs: 0, wickets: 0, economy: 0 };
    map.set(name, entry);
  }
  return entry;
}

function getRunningRuns(ball: Pick<BallData, 'extraType' | 'runsBatter' | 'runsExtras'>): number {
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
    return ball.runsExtras;
  }
  if (ball.extraType === 'wide') {
    return Math.max(0, ball.runsExtras - 1);
  }
  return ball.runsBatter;
}

function pickBowlerForOver(bowlingPlayers: string[], overNumber: number): string {
  // Use last 5 players in the 11-player squad as bowlers, rotating per over.
  const bowlers = bowlingPlayers.slice(6);
  const pool = bowlers.length > 0 ? bowlers : bowlingPlayers;
  return pool[(overNumber - 1) % pool.length];
}

function buildInningsState(
  innings: 1 | 2,
  balls: BallData[],
  config: MatchTeamsConfig,
  target: number | null,
): InningsScorecard {
  const battingTeam = innings === 1 ? config.teamA : config.teamB;
  const bowlingTeam = innings === 1 ? config.teamB : config.teamA;
  const battingPlayers = innings === 1 ? config.teamAPlayers : config.teamBPlayers;
  const bowlingPlayers = innings === 1 ? config.teamBPlayers : config.teamAPlayers;

  const battersMap = new Map<string, BatterStats>();
  const bowlersMap = new Map<string, BowlerStats>();

  let striker = battingPlayers[0];
  let nonStriker = battingPlayers[1];
  let nextBatterIndex = 2;
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let currentBowler = pickBowlerForOver(bowlingPlayers, 1);

  getOrCreateBatter(battersMap, striker);
  getOrCreateBatter(battersMap, nonStriker);

  for (const ball of balls) {
    const batter = getOrCreateBatter(battersMap, ball.batter);
    getOrCreateBatter(battersMap, ball.nonStriker);
    const bowler = getOrCreateBowler(bowlersMap, ball.bowler);

    striker = ball.batter;
    nonStriker = ball.nonStriker;
    currentBowler = ball.bowler;

    runs += ball.totalRuns;

    // Batter faces a ball on all deliveries except wides.
    if (ball.extraType !== 'wide') {
      batter.balls += 1;
    }

    // Only bat runs (none or noball) credit the batter.
    if (ball.extraType === 'none' || ball.extraType === 'noball') {
      batter.runs += ball.runsBatter;
      if (ball.runsBatter === 4) batter.fours += 1;
      if (ball.runsBatter === 6) batter.sixes += 1;
    }

    // Byes and leg-byes are NOT charged to the bowler.
    if (ball.extraType !== 'bye' && ball.extraType !== 'legbye') {
      bowler.runs += ball.totalRuns;
    }

    if (ball.isLegal) {
      legalBalls += 1;
      bowler.legalBalls += 1;
      bowler.overs = formatOvers(bowler.legalBalls);
    }
    bowler.economy = computeRunRate(bowler.runs, bowler.legalBalls);

    if (ball.isWicket) {
      wickets += 1;
      const outName = ball.dismissedPlayer ?? striker;
      const outBatter = getOrCreateBatter(battersMap, outName);
      outBatter.out = true;
      outBatter.wicketKind = ball.wicketKind ?? 'out';

      if (ball.wicketKind !== 'run out') {
        bowler.wickets += 1;
      }

      if (nextBatterIndex < battingPlayers.length) {
        const incoming = battingPlayers[nextBatterIndex];
        nextBatterIndex += 1;
        getOrCreateBatter(battersMap, incoming);
        if (outName === nonStriker) {
          nonStriker = incoming;
        } else {
          striker = incoming;
        }
      }
    }

    const runningRuns = getRunningRuns(ball);
    if (runningRuns % 2 === 1) {
      [striker, nonStriker] = [nonStriker, striker];
    }

    if (ball.isLegal && legalBalls % 6 === 0) {
      [striker, nonStriker] = [nonStriker, striker];
      const upcomingOver = Math.floor(legalBalls / 6) + 1;
      if (upcomingOver <= config.oversLimit) {
        currentBowler = pickBowlerForOver(bowlingPlayers, upcomingOver);
      }
    }
  }

  const maxBalls = config.oversLimit * 6;
  const isComplete =
    wickets >= 10 ||
    legalBalls >= maxBalls ||
    (target !== null && runs >= target);

  return {
    innings,
    battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: computeRunRate(runs, legalBalls),
    target,
    isComplete,
    striker,
    nonStriker,
    bowler: currentBowler,
    batters: Array.from(battersMap.values()),
    bowlers: Array.from(bowlersMap.values()),
  };
}

/** Pure function that computes the full match scorecard from a cycle's balls. */
export function computeScorecard(
  cycleBalls: BallData[],
  config: MatchTeamsConfig,
  cycle = 1,
): Scorecard {
  const inn1Balls = cycleBalls.filter((b) => b.innings === 1);
  const inn2Balls = cycleBalls.filter((b) => b.innings === 2);

  const inn1 = buildInningsState(1, inn1Balls, config, null);
  const target = inn1.isComplete ? inn1.runs + 1 : null;

  let inn2: InningsScorecard | undefined;
  if (inn1.isComplete || inn2Balls.length > 0) {
    inn2 = buildInningsState(2, inn2Balls, config, target ?? inn1.runs + 1);
  }

  const currentInnings: 1 | 2 = inn1.isComplete ? 2 : 1;
  const isMatchComplete = Boolean(inn2?.isComplete);

  let resultText: string | null = null;
  if (isMatchComplete && inn2) {
    if (inn2.runs >= (inn2.target ?? inn1.runs + 1)) {
      const wicketsLeft = 10 - inn2.wickets;
      resultText = `${inn2.battingTeam} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
    } else if (inn2.runs === inn1.runs) {
      resultText = 'Match tied';
    } else {
      const margin = inn1.runs - inn2.runs;
      resultText = `${inn1.battingTeam} won by ${margin} run${margin === 1 ? '' : 's'}`;
    }
  }

  return {
    matchId: config.matchId,
    cycle,
    currentInnings,
    isMatchComplete,
    resultText,
    innings: inn2 ? { 1: inn1, 2: inn2 } : { 1: inn1 },
  };
}

/** Determines the innings, 1-indexed over, batters, and bowler for the next ball. */
export function getNextDeliveryContext(
  cycleBalls: BallData[],
  config: MatchTeamsConfig,
  cycle = 1,
): NextDeliveryContext {
  const card = computeScorecard(cycleBalls, config, cycle);

  if (card.isMatchComplete) {
    const fresh = buildInningsState(1, [], config, null);
    return {
      innings: 1,
      over: 1,
      legalBallsInOver: 0,
      striker: fresh.striker,
      nonStriker: fresh.nonStriker,
      bowler: fresh.bowler,
      startsNewCycle: true,
    };
  }

  const active = card.currentInnings === 2 && card.innings[2]
    ? card.innings[2]
    : card.innings[1];

  return {
    innings: active.innings,
    over: Math.floor(active.legalBalls / 6) + 1,
    legalBallsInOver: active.legalBalls % 6,
    striker: active.striker,
    nonStriker: active.nonStriker,
    bowler: active.bowler,
    startsNewCycle: false,
  };
}

/** Helper to compute ball outcome fields from a delivery specification. */
export function buildBallFields(input: {
  extraType: ExtraType;
  runsBatter: number;
  extraRuns?: number;
  isWicket?: boolean;
  wicketKind?: string | null;
  dismissedPlayer?: string | null;
}): {
  runsBatter: number;
  runsExtras: number;
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketKind: string | null;
  dismissedPlayer: string | null;
} {
  const isLegal = input.extraType !== 'wide' && input.extraType !== 'noball';
  const runsExtras =
    input.extraType === 'wide' || input.extraType === 'noball'
      ? Math.max(1, input.extraRuns ?? 1)
      : input.extraType === 'bye' || input.extraType === 'legbye'
        ? Math.max(1, input.extraRuns ?? 1)
        : 0;
  const runsBatter =
    input.extraType === 'none' || input.extraType === 'noball' ? input.runsBatter : 0;

  return {
    runsBatter,
    runsExtras,
    totalRuns: runsBatter + runsExtras,
    isLegal,
    isWicket: Boolean(input.isWicket),
    wicketKind: input.isWicket ? (input.wicketKind ?? 'caught') : null,
    dismissedPlayer: input.isWicket ? (input.dismissedPlayer ?? null) : null,
  };
}
