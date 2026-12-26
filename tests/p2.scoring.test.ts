import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/src/app.js';
import { loadEnv, type Env } from '../server/src/config/env.js';
import { connectDb, disconnectDb } from '../server/src/db.js';
import { BallModel, type BallData } from '../server/src/models/Ball.js';
import { MatchModel } from '../server/src/models/Match.js';
import { UserModel } from '../server/src/models/User.js';
import { seedAdmin } from '../server/src/seed.js';
import {
  buildBallFields,
  computeRunRate,
  computeScorecard,
  getNextDeliveryContext,
  type MatchTeamsConfig,
} from '../server/src/sim/scoring.js';
import { DEMO_MATCH_CONFIG, MatchSimulator } from '../server/src/sim/simulator.js';

function makeConfig(oversLimit = 20): MatchTeamsConfig {
  return { ...DEMO_MATCH_CONFIG, oversLimit };
}

function makeBall(
  seq: number,
  overrides: Partial<BallData> & {
    extraType?: BallData['extraType'];
    runsBatter?: number;
    extraRuns?: number;
    isWicket?: boolean;
    wicketKind?: string | null;
  },
): BallData {
  const extraType = overrides.extraType ?? 'none';
  const fields = buildBallFields({
    extraType,
    runsBatter: overrides.runsBatter ?? 0,
    extraRuns: overrides.extraRuns,
    isWicket: overrides.isWicket,
    wicketKind: overrides.wicketKind,
    dismissedPlayer: overrides.dismissedPlayer ?? null,
  });

  return {
    matchId: 'demo',
    cycle: overrides.cycle ?? 1,
    seq,
    innings: overrides.innings ?? 1,
    over: overrides.over ?? 1,
    ballInOver: overrides.ballInOver ?? 1,
    batter: overrides.batter ?? 'R. Sharma',
    nonStriker: overrides.nonStriker ?? 'I. Kishan',
    bowler: overrides.bowler ?? 'M. Lomror',
    runsBatter: fields.runsBatter,
    runsExtras: fields.runsExtras,
    totalRuns: fields.totalRuns,
    extraType,
    isLegal: fields.isLegal,
    isWicket: fields.isWicket,
    wicketKind: fields.wicketKind,
    dismissedPlayer: fields.dismissedPlayer,
    commentary: '',
  };
}

describe('P2 Scoring Unit Tests', () => {
  it('handles wides: adds runs, not a legal ball, not charged to batter balls, charged to bowler', () => {
    const cfg = makeConfig();
    const balls = [makeBall(1, { extraType: 'wide', extraRuns: 1 })];
    const card = computeScorecard(balls, cfg);
    const inn = card.innings[1];

    expect(inn.runs).toBe(1);
    expect(inn.legalBalls).toBe(0);
    expect(inn.overs).toBe('0.0');
    expect(inn.batters[0].balls).toBe(0);
    expect(inn.bowlers[0].runs).toBe(1);
    expect(inn.bowlers[0].legalBalls).toBe(0);
  });

  it('handles no-balls: adds extra + bat runs, not a legal ball, credits batter, charges bowler', () => {
    const cfg = makeConfig();
    const balls = [makeBall(1, { extraType: 'noball', runsBatter: 4, extraRuns: 1 })];
    const card = computeScorecard(balls, cfg);
    const inn = card.innings[1];

    expect(inn.runs).toBe(5);
    expect(inn.legalBalls).toBe(0);
    expect(inn.batters[0].runs).toBe(4);
    expect(inn.batters[0].fours).toBe(1);
    expect(inn.batters[0].balls).toBe(1);
    expect(inn.bowlers[0].runs).toBe(5);
  });

  it('handles byes and leg-byes: legal ball, adds team runs, not credited to batter or bowler', () => {
    const cfg = makeConfig();
    const balls = [
      makeBall(1, { extraType: 'bye', extraRuns: 2 }),
      makeBall(2, { extraType: 'legbye', extraRuns: 1 }),
    ];
    const card = computeScorecard(balls, cfg);
    const inn = card.innings[1];

    expect(inn.runs).toBe(3);
    expect(inn.legalBalls).toBe(2);
    expect(inn.batters[0].runs).toBe(0);
    expect(inn.batters[0].balls).toBe(2);
    expect(inn.bowlers[0].runs).toBe(0);
    expect(inn.bowlers[0].legalBalls).toBe(2);
    expect(inn.runRate).toBe(computeRunRate(3, 2));
  });

  it('handles wickets, batter replacement, and all-out at 10 wickets', () => {
    const cfg = makeConfig();
    const balls: BallData[] = [];
    for (let i = 1; i <= 10; i += 1) {
      const ctx = getNextDeliveryContext(balls, cfg);
      balls.push(
        makeBall(i, {
          over: ctx.over,
          ballInOver: ctx.legalBallsInOver + 1,
          batter: ctx.striker,
          nonStriker: ctx.nonStriker,
          bowler: ctx.bowler,
          isWicket: true,
          wicketKind: 'bowled',
          dismissedPlayer: ctx.striker,
        }),
      );
    }

    const card = computeScorecard(balls, cfg);
    expect(card.innings[1].wickets).toBe(10);
    expect(card.innings[1].isComplete).toBe(true);
    expect(card.currentInnings).toBe(2);
    expect(card.innings[2]?.target).toBe(1);
  });

  it('handles strike rotation and over change (1-indexed over 1 -> 2)', () => {
    const cfg = makeConfig();
    const balls: BallData[] = [];
    // Bowl 5 dot balls and a 1 on the 6th ball: odd run swaps, then over-end swaps back.
    for (let i = 1; i <= 6; i += 1) {
      const ctx = getNextDeliveryContext(balls, cfg);
      balls.push(
        makeBall(i, {
          over: ctx.over,
          ballInOver: ctx.legalBallsInOver + 1,
          batter: ctx.striker,
          nonStriker: ctx.nonStriker,
          bowler: ctx.bowler,
          runsBatter: i === 6 ? 1 : 0,
        }),
      );
    }

    const next = getNextDeliveryContext(balls, cfg);
    expect(next.innings).toBe(1);
    expect(next.over).toBe(2);
    expect(next.legalBallsInOver).toBe(0);
    // Ball 6 had 1 run (swap R. Sharma <-> I. Kishan), then over change swapped back.
    expect(next.striker).toBe('R. Sharma');
    expect(next.nonStriker).toBe('I. Kishan');
    expect(next.bowler).not.toBe(balls[0].bowler);
  });

  it('handles innings change and finished chase', () => {
    const cfg = makeConfig(1); // 1-over match for fast innings/chase test
    const balls: BallData[] = [];

    // Innings 1: 6 balls, total 6 runs (target = 7)
    for (let i = 1; i <= 6; i += 1) {
      const ctx = getNextDeliveryContext(balls, cfg);
      balls.push(
        makeBall(i, {
          innings: ctx.innings,
          over: ctx.over,
          ballInOver: ctx.legalBallsInOver + 1,
          batter: ctx.striker,
          nonStriker: ctx.nonStriker,
          bowler: ctx.bowler,
          runsBatter: 1,
        }),
      );
    }

    const inn2Start = getNextDeliveryContext(balls, cfg);
    expect(inn2Start.innings).toBe(2);
    expect(inn2Start.over).toBe(1);

    // Innings 2: 4 + 4 = 8 runs >= target 7 -> chase finished in 2 balls
    for (let i = 7; i <= 8; i += 1) {
      const ctx = getNextDeliveryContext(balls, cfg);
      balls.push(
        makeBall(i, {
          innings: ctx.innings,
          over: ctx.over,
          ballInOver: ctx.legalBallsInOver + 1,
          batter: ctx.striker,
          nonStriker: ctx.nonStriker,
          bowler: ctx.bowler,
          runsBatter: 4,
        }),
      );
    }

    const finalCard = computeScorecard(balls, cfg);
    expect(finalCard.isMatchComplete).toBe(true);
    expect(finalCard.innings[2]?.runs).toBe(8);
    expect(finalCard.resultText).toContain('won by 10 wickets');

    const newCycleCtx = getNextDeliveryContext(balls, cfg);
    expect(newCycleCtx.startsNewCycle).toBe(true);
    expect(newCycleCtx.innings).toBe(1);
    expect(newCycleCtx.over).toBe(1);
  });
});

describe('P2 Simulator & Matches Endpoints', () => {
  let mongod: MongoMemoryServer;
  let env: Env;
  let simulator: MatchSimulator;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    env = loadEnv({
      PORT: '3000',
      NODE_ENV: 'test',
      MONGODB_URI: mongod.getUri(),
      JWT_SECRET: 'test-jwt-secret-at-least-16-chars',
      ADMIN_EMAIL: 'admin@krikbuzz.local',
      ADMIN_PASSWORD: 'admin-password-123',
      ADMIN_NAME: 'Test Admin',
    });
    await connectDb(env.MONGODB_URI);
  });

  afterAll(async () => {
    simulator?.stop();
    await disconnectDb();
    await mongod.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      UserModel.deleteMany({}),
      MatchModel.deleteMany({}),
      BallModel.deleteMany({}),
    ]);
    simulator = new MatchSimulator(DEMO_MATCH_CONFIG, 2000);
    await simulator.init();
    app = createApp(env, simulator);
  });

  it('serves public matches, balls?since=<seq>, and scorecard endpoints', async () => {
    await simulator.bowlNextBall({ extraType: 'none', runsBatter: 4 });
    await simulator.bowlNextBall({ extraType: 'wide', runsBatter: 0, extraRuns: 1 });

    const matchesRes = await request(app).get('/api/matches');
    expect(matchesRes.status).toBe(200);
    expect(matchesRes.body.matches).toHaveLength(1);
    expect(matchesRes.body.matches[0].matchId).toBe('demo');

    const ballsAll = await request(app).get('/api/matches/demo/balls?since=0');
    expect(ballsAll.status).toBe(200);
    expect(ballsAll.body.balls.map((b: BallData) => b.seq)).toEqual([1, 2]);

    const ballsSince1 = await request(app).get('/api/matches/demo/balls?since=1');
    expect(ballsSince1.status).toBe(200);
    expect(ballsSince1.body.balls.map((b: BallData) => b.seq)).toEqual([2]);

    const scorecardRes = await request(app).get('/api/matches/demo/scorecard');
    expect(scorecardRes.status).toBe(200);
    expect(scorecardRes.body.innings[1].runs).toBe(5);
    expect(scorecardRes.body.innings[1].legalBalls).toBe(1);
  });

  it('enforces admin-only on POST /api/matches/:id/simulate and returns {ball}', async () => {
    await seedAdmin({
      email: env.ADMIN_EMAIL,
      password: env.ADMIN_PASSWORD,
      name: env.ADMIN_NAME,
    });

    const fanRes = await request(app).post('/api/auth/signup').send({
      email: 'fan@example.com',
      password: 'password123',
      name: 'Fan',
    });

    const unauth = await request(app).post('/api/matches/demo/simulate');
    expect(unauth.status).toBe(401);

    const fanAttempt = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${fanRes.body.token}`);
    expect(fanAttempt.status).toBe(403);

    const adminLogin = await request(app).post('/api/auth/login').send({
      email: env.ADMIN_EMAIL,
      password: env.ADMIN_PASSWORD,
    });

    const simRes = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminLogin.body.token}`);
    expect(simRes.status).toBe(201);
    expect(simRes.body.ball.seq).toBe(1);
    expect(simRes.body.ball.matchId).toBe('demo');
  });

  it('rebuilds state from DB after restart and prunes balls older than 3 cycles', async () => {
    const shortSim = new MatchSimulator(makeConfig(1), 2000);
    await shortSim.init();

    // Bowl enough 6-run balls to roll through 4 cycles (6 balls inn1 + 7 balls inn2? 6+6=12 balls/cycle max).
    // With 6 runs every ball: inn1 = 6 balls (36 runs), inn2 = 7 balls (42 runs) = 13 balls per cycle.
    for (let i = 0; i < 40; i += 1) {
      await shortSim.bowlNextBall({ extraType: 'none', runsBatter: 6 });
    }

    const summary = await shortSim.getMatchSummary();
    expect(summary.currentCycle).toBeGreaterThanOrEqual(4);

    // Cycle 1 must have been pruned when cycle 4 began.
    const cycle1Count = await BallModel.countDocuments({ matchId: 'demo', cycle: 1 });
    expect(cycle1Count).toBe(0);

    // Restart simulator from DB and verify seq continues monotonically.
    const restarted = new MatchSimulator(makeConfig(1), 2000);
    await restarted.init();
    const nextBall = await restarted.bowlNextBall({ extraType: 'none', runsBatter: 1 });
    expect(nextBall.seq).toBe(41);
  });
});
