import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/src/app.js';
import { loadEnv, type Env } from '../server/src/config/env.js';
import { connectDb, disconnectDb } from '../server/src/db.js';
import { BallModel } from '../server/src/models/Ball.js';
import { MatchModel } from '../server/src/models/Match.js';
import { PredictionModel } from '../server/src/models/Prediction.js';
import { UserModel } from '../server/src/models/User.js';
import { getLeaderboard, scoreOverPredictions } from '../server/src/services/predictions.js';
import { DEMO_MATCH_CONFIG, MatchSimulator } from '../server/src/sim/simulator.js';

async function signupFan(
  app: ReturnType<typeof createApp>,
  email: string,
  name: string,
): Promise<{ token: string; userId: string }> {
  const res = await request(app).post('/api/auth/signup').send({
    email,
    password: 'password123',
    name,
  });
  return { token: res.body.token as string, userId: res.body.user.id as string };
}

describe('P4 Predictions, Locking, Scoring & Leaderboard', () => {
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
    });
    await connectDb(env.MONGODB_URI);
    await PredictionModel.syncIndexes();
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
      PredictionModel.deleteMany({}),
    ]);
    simulator = new MatchSimulator(DEMO_MATCH_CONFIG, 2000);
    await simulator.init();
    app = createApp(env, simulator);
  });

  it('requires auth to predict, allows only next unstarted over, and rejects others with 400 or 409', async () => {
    const unauth = await request(app)
      .post('/api/matches/demo/predictions')
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(unauth.status).toBe(401);

    const fan = await signupFan(app, 'p1@example.com', 'Fan 1');

    // Over 2 is not the next unstarted over yet -> 400
    const tooFar = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });
    expect(tooFar.status).toBe(400);

    // Over 1 is valid -> 201
    const ok = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(ok.status).toBe(201);
    expect(ok.body.prediction.cycle).toBe(1);

    // Bowl a wide (illegal delivery) in over 1 -> over 1 is now started -> 409
    await simulator.bowlNextBall({ extraType: 'wide', runsBatter: 0, extraRuns: 1 });

    const fan2 = await signupFan(app, 'p2@example.com', 'Fan 2');
    const late = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan2.token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(late.status).toBe(409);

    // Now over 2 is the next unstarted over -> 201
    const nextOver = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan2.token}`)
      .send({ innings: 1, over: 2, bucket: '11+' });
    expect(nextOver.status).toBe(201);
  });

  it('rejects duplicate and concurrent submissions for the same over with 409', async () => {
    const fan = await signupFan(app, 'conc@example.com', 'Concurrent Fan');

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post('/api/matches/demo/predictions')
          .set('Authorization', `Bearer ${fan.token}`)
          .send({ innings: 1, over: 1, bucket: '0-5' }),
      ),
    );

    const statuses = responses.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409, 409, 409]);

    const count = await PredictionModel.countDocuments({ matchId: 'demo', userId: fan.userId });
    expect(count).toBe(1);
  });

  it('allows predicting over 1 of the next innings once innings 1 last over starts', async () => {
    const shortSim = new MatchSimulator({ ...DEMO_MATCH_CONFIG, oversLimit: 1 }, 2000);
    await shortSim.init();
    const shortApp = createApp(env, shortSim);

    const fan = await signupFan(shortApp, 'inn2@example.com', 'Innings2 Fan');

    // Start over 1 of innings 1 (the final over of 1-over innings)
    await shortSim.bowlNextBall({ extraType: 'none', runsBatter: 1 });

    // Next unstarted over is innings 2, over 1
    const res = await request(shortApp)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 2, over: 1, bucket: '6-10' });
    expect(res.status).toBe(201);
    expect(res.body.prediction.innings).toBe(2);
    expect(res.body.prediction.over).toBe(1);
  });

  it('scores predictions idempotently (including extras and short innings) and ranks leaderboard cumulatively', async () => {
    const fanA = await signupFan(app, 'a@example.com', 'Alice');
    const fanB = await signupFan(app, 'b@example.com', 'Bob');
    const fanC = await signupFan(app, 'c@example.com', 'Charlie');

    // Alice -> 0-5, Bob -> 6-10, Charlie -> 11+ for over 1
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanA.token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanB.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanC.token}`)
      .send({ innings: 1, over: 1, bucket: '11+' });

    // Bowl over 1 with 1 wide + 6 legal singles = 7 runs total ('6-10' bucket)
    await simulator.bowlNextBall({ extraType: 'wide', runsBatter: 0, extraRuns: 1 });
    for (let i = 0; i < 6; i += 1) {
      await simulator.bowlNextBall({ extraType: 'none', runsBatter: 1 });
    }

    const over1Balls = simulator.getCycleBalls().filter((b) => b.innings === 1 && b.over === 1);
    const firstScore = await scoreOverPredictions('demo', 1, 1, 1, over1Balls);
    expect(firstScore).toBe(3);

    // Re-scoring must be idempotent (0 newly scored)
    const secondScore = await scoreOverPredictions('demo', 1, 1, 1, over1Balls);
    expect(secondScore).toBe(0);

    // Bob exact ('6-10') = 10, Alice & Charlie adjacent = 3 each
    const lbRes = await request(app).get('/api/matches/demo/leaderboard');
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.leaderboard).toEqual([
      { rank: 1, userId: fanB.userId, name: 'Bob', points: 10 },
      { rank: 2, userId: fanA.userId, name: 'Alice', points: 3 },
      { rank: 3, userId: fanC.userId, name: 'Charlie', points: 3 },
    ]);

    // Simulate a cycle-2 prediction directly to verify cumulative aggregation across cycles
    await PredictionModel.create({
      userId: fanA.userId,
      userName: 'Alice',
      matchId: 'demo',
      cycle: 2,
      innings: 1,
      over: 1,
      bucket: '0-5',
      pointsAwarded: 10,
      scoredAt: new Date(),
    });

    const cumulative = await getLeaderboard('demo');
    expect(cumulative[0]).toEqual({
      rank: 1,
      userId: fanA.userId,
      name: 'Alice',
      points: 13,
    });
  });
});
