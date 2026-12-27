import { BallModel, type BallData, type ExtraType } from '../models/Ball.js';
import { MatchModel, type MatchDocument } from '../models/Match.js';
import {
  buildBallFields,
  computeScorecard,
  getNextDeliveryContext,
  type MatchTeamsConfig,
  type Scorecard,
} from './scoring.js';

export const DEMO_MATCH_CONFIG: MatchTeamsConfig = {
  matchId: 'demo',
  teamA: 'Mumbai Strikers',
  teamB: 'Bengaluru Royals',
  teamAPlayers: [
    'R. Sharma',
    'I. Kishan',
    'S. Yadav',
    'T. Varma',
    'H. Pandya',
    'T. David',
    'N. Wadhera',
    'P. Chawla',
    'J. Bumrah',
    'G. Coetzee',
    'A. Madhwal',
  ],
  teamBPlayers: [
    'V. Kohli',
    'F. du Plessis',
    'R. Patidar',
    'G. Maxwell',
    'C. Green',
    'D. Karthik',
    'M. Lomror',
    'K. Sharma',
    'M. Siraj',
    'Y. Dayal',
    'L. Ferguson',
  ],
  oversLimit: 20,
};

export interface DeliveryTemplate {
  extraType: ExtraType;
  runsBatter: number;
  extraRuns?: number;
  isWicket?: boolean;
  wicketKind?: string | null;
}

const OUTCOME_POOL: Array<{ weight: number; spec: DeliveryTemplate }> = [
  { weight: 28, spec: { extraType: 'none', runsBatter: 0 } },
  { weight: 30, spec: { extraType: 'none', runsBatter: 1 } },
  { weight: 10, spec: { extraType: 'none', runsBatter: 2 } },
  { weight: 2, spec: { extraType: 'none', runsBatter: 3 } },
  { weight: 12, spec: { extraType: 'none', runsBatter: 4 } },
  { weight: 6, spec: { extraType: 'none', runsBatter: 6 } },
  { weight: 4, spec: { extraType: 'wide', runsBatter: 0, extraRuns: 1 } },
  { weight: 2, spec: { extraType: 'noball', runsBatter: 1, extraRuns: 1 } },
  { weight: 2, spec: { extraType: 'legbye', runsBatter: 0, extraRuns: 1 } },
  { weight: 4, spec: { extraType: 'none', runsBatter: 0, isWicket: true, wicketKind: 'caught' } },
];

function pickRandomOutcome(): DeliveryTemplate {
  const totalWeight = OUTCOME_POOL.reduce((sum, item) => sum + item.weight, 0);
  let roll = Math.random() * totalWeight;
  for (const item of OUTCOME_POOL) {
    roll -= item.weight;
    if (roll <= 0) return item.spec;
  }
  return OUTCOME_POOL[0].spec;
}

/** Formats a deterministic template commentary line for a ball. */
export function formatTemplateCommentary(ball: {
  bowler: string;
  batter: string;
  extraType: ExtraType;
  runsBatter: number;
  totalRuns: number;
  isWicket: boolean;
  wicketKind: string | null;
}): string {
  const prefix = `${ball.bowler} to ${ball.batter}`;
  if (ball.isWicket) {
    return `${prefix}, OUT (${ball.wicketKind ?? 'wicket'})!`;
  }
  if (ball.extraType === 'wide') {
    return `${prefix}, wide ball, ${ball.totalRuns} extra${ball.totalRuns > 1 ? 's' : ''}.`;
  }
  if (ball.extraType === 'noball') {
    return `${prefix}, no-ball! ${ball.totalRuns} run${ball.totalRuns > 1 ? 's' : ''} added.`;
  }
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
    return `${prefix}, ${ball.totalRuns} ${ball.extraType}${ball.totalRuns > 1 ? 's' : ''}.`;
  }
  if (ball.runsBatter === 4) return `${prefix}, FOUR! Cracked away.`;
  if (ball.runsBatter === 6) return `${prefix}, SIX! Clean strike.`;
  if (ball.runsBatter === 0) return `${prefix}, no run.`;
  return `${prefix}, ${ball.runsBatter} run${ball.runsBatter > 1 ? 's' : ''}.`;
}

export type BallListener = (ball: BallData) => void;

/** Single-instance T20 match simulator backed by MongoDB. */
export class MatchSimulator {
  private readonly config: MatchTeamsConfig;
  private readonly intervalMs: number;
  private currentCycle = 1;
  private lastSeq = 0;
  private cycleBalls: BallData[] = [];
  private timer: NodeJS.Timeout | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private initialized = false;
  private listeners: Set<BallListener> = new Set();

  constructor(config: MatchTeamsConfig = DEMO_MATCH_CONFIG, intervalMs = 2000) {
    this.config = config;
    this.intervalMs = intervalMs;
  }

  get matchId(): string {
    return this.config.matchId;
  }

  /** Returns the match teams/overs configuration. */
  getConfig(): MatchTeamsConfig {
    return this.config;
  }

  /** Returns a shallow copy of the current cycle's balls in sequence order. */
  getCycleBalls(): BallData[] {
    return [...this.cycleBalls];
  }

  /** Registers a callback invoked immediately after each ball is saved. */
  onBall(listener: BallListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Ensures match document exists and rebuilds state from MongoDB. */
  async init(): Promise<void> {
    if (this.initialized) return;

    let match = await MatchModel.findOne({ matchId: this.config.matchId });
    if (!match) {
      match = await MatchModel.create({
        matchId: this.config.matchId,
        title: `${this.config.teamA} vs ${this.config.teamB}`,
        teamA: this.config.teamA,
        teamB: this.config.teamB,
        teamAPlayers: this.config.teamAPlayers,
        teamBPlayers: this.config.teamBPlayers,
        status: 'live',
        currentCycle: 1,
        lastSeq: 0,
        oversLimit: this.config.oversLimit,
      });
    }

    this.currentCycle = match.currentCycle;
    this.lastSeq = match.lastSeq;

    const savedBalls = await BallModel.find({
      matchId: this.config.matchId,
      cycle: this.currentCycle,
    })
      .sort({ seq: 1 })
      .lean();

    this.cycleBalls = savedBalls.map((b) => ({
      matchId: b.matchId,
      cycle: b.cycle,
      seq: b.seq,
      innings: b.innings as 1 | 2,
      over: b.over,
      ballInOver: b.ballInOver,
      batter: b.batter,
      nonStriker: b.nonStriker,
      bowler: b.bowler,
      runsBatter: b.runsBatter,
      runsExtras: b.runsExtras,
      totalRuns: b.totalRuns,
      extraType: b.extraType,
      isLegal: b.isLegal,
      isWicket: b.isWicket,
      wicketKind: b.wicketKind,
      dismissedPlayer: b.dismissedPlayer,
      commentary: b.commentary,
      createdAt: b.createdAt,
    }));

    if (this.cycleBalls.length > 0) {
      const maxBallSeq = this.cycleBalls[this.cycleBalls.length - 1].seq;
      if (maxBallSeq > this.lastSeq) {
        this.lastSeq = maxBallSeq;
      }
    }

    this.initialized = true;
  }

  /** Starts the 2-second delivery loop (idempotent). */
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.bowlNextBall().catch((err) => {
        console.error('Simulator tick failed:', err);
      });
    }, this.intervalMs);
  }

  /** Stops the delivery loop. */
  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Bowls one delivery through the serialized pipeline and persists it. */
  bowlNextBall(override?: DeliveryTemplate): Promise<BallData> {
    const task = this.queue.then(() => this.executeBowl(override));
    // Keep queue alive even if one delivery throws.
    this.queue = task.catch(() => undefined);
    return task;
  }

  private async executeBowl(override?: DeliveryTemplate): Promise<BallData> {
    if (!this.initialized) {
      await this.init();
    }

    const context = getNextDeliveryContext(this.cycleBalls, this.config, this.currentCycle);

    if (context.startsNewCycle) {
      this.currentCycle += 1;
      this.cycleBalls = [];
      // Keep only the last 3 cycles of balls so the free DB does not fill.
      const pruneUpTo = this.currentCycle - 3;
      if (pruneUpTo >= 1) {
        await BallModel.deleteMany({
          matchId: this.config.matchId,
          cycle: { $lte: pruneUpTo },
        });
      }
    }

    const spec = override ?? pickRandomOutcome();
    const fields = buildBallFields({
      extraType: spec.extraType,
      runsBatter: spec.runsBatter,
      extraRuns: spec.extraRuns,
      isWicket: spec.isWicket,
      wicketKind: spec.wicketKind,
      dismissedPlayer: spec.isWicket ? context.striker : null,
    });

    const nextSeq = this.lastSeq + 1;
    const ballInOver = fields.isLegal
      ? context.legalBallsInOver + 1
      : context.legalBallsInOver;

    const commentary = formatTemplateCommentary({
      bowler: context.bowler,
      batter: context.striker,
      extraType: spec.extraType,
      runsBatter: fields.runsBatter,
      totalRuns: fields.totalRuns,
      isWicket: fields.isWicket,
      wicketKind: fields.wicketKind,
    });

    const created = await BallModel.create({
      matchId: this.config.matchId,
      cycle: this.currentCycle,
      seq: nextSeq,
      innings: context.innings,
      over: context.over,
      ballInOver,
      batter: context.striker,
      nonStriker: context.nonStriker,
      bowler: context.bowler,
      runsBatter: fields.runsBatter,
      runsExtras: fields.runsExtras,
      totalRuns: fields.totalRuns,
      extraType: spec.extraType,
      isLegal: fields.isLegal,
      isWicket: fields.isWicket,
      wicketKind: fields.wicketKind,
      dismissedPlayer: fields.dismissedPlayer,
      commentary,
    });

    this.lastSeq = nextSeq;
    await MatchModel.updateOne(
      { matchId: this.config.matchId },
      { $set: { currentCycle: this.currentCycle, lastSeq: this.lastSeq, status: 'live' } },
    );

    const ballData: BallData = {
      matchId: created.matchId,
      cycle: created.cycle,
      seq: created.seq,
      innings: created.innings as 1 | 2,
      over: created.over,
      ballInOver: created.ballInOver,
      batter: created.batter,
      nonStriker: created.nonStriker,
      bowler: created.bowler,
      runsBatter: created.runsBatter,
      runsExtras: created.runsExtras,
      totalRuns: created.totalRuns,
      extraType: created.extraType,
      isLegal: created.isLegal,
      isWicket: created.isWicket,
      wicketKind: created.wicketKind,
      dismissedPlayer: created.dismissedPlayer,
      commentary: created.commentary,
      createdAt: created.createdAt,
    };

    this.cycleBalls.push(ballData);

    for (const listener of this.listeners) {
      listener(ballData);
    }

    return ballData;
  }

  /** Returns the current scorecard computed from this cycle's balls. */
  getScorecard(): Scorecard {
    return computeScorecard(this.cycleBalls, this.config, this.currentCycle);
  }

  /** Returns summary info for the match list endpoint. */
  async getMatchSummary(): Promise<{
    matchId: string;
    title: string;
    teamA: string;
    teamB: string;
    status: MatchDocument['status'];
    currentCycle: number;
    lastSeq: number;
    scorecard: Scorecard;
  }> {
    if (!this.initialized) {
      await this.init();
    }
    const doc = await MatchModel.findOne({ matchId: this.config.matchId }).lean();
    return {
      matchId: this.config.matchId,
      title: doc?.title ?? `${this.config.teamA} vs ${this.config.teamB}`,
      teamA: this.config.teamA,
      teamB: this.config.teamB,
      status: doc?.status ?? 'live',
      currentCycle: this.currentCycle,
      lastSeq: this.lastSeq,
      scorecard: this.getScorecard(),
    };
  }
}
