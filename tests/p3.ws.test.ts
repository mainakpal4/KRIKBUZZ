import http from 'node:http';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createApp } from '../server/src/app.js';
import { loadEnv, type Env } from '../server/src/config/env.js';
import { connectDb, disconnectDb } from '../server/src/db.js';
import { BallModel } from '../server/src/models/Ball.js';
import { MatchModel } from '../server/src/models/Match.js';
import { DEMO_MATCH_CONFIG, MatchSimulator } from '../server/src/sim/simulator.js';
import { WsHub } from '../server/src/ws/hub.js';

function connectWs(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function collectMessages(ws: WebSocket, count: number, timeoutMs = 5000): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const items: unknown[] = [];
    const timer = setTimeout(() => {
      reject(new Error(`Timed out collecting ${count} messages; got ${items.length}`));
    }, timeoutMs);

    const onMessage = (raw: WebSocket.RawData) => {
      items.push(JSON.parse(raw.toString()));
      if (items.length >= count) {
        clearTimeout(timer);
        ws.off('message', onMessage);
        resolve(items);
      }
    };
    ws.on('message', onMessage);
  });
}

describe('P3 WebSocket Hub & Replay Tests', () => {
  let mongod: MongoMemoryServer;
  let env: Env;
  let simulator: MatchSimulator;
  let server: http.Server;
  let wsHub: WsHub;
  let wsUrl: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    env = loadEnv({
      PORT: '3000',
      NODE_ENV: 'test',
      MONGODB_URI: mongod.getUri(),
      JWT_SECRET: 'test-jwt-secret-at-least-16-chars',
    });
    await connectDb(env.MONGODB_URI);
  });

  afterAll(async () => {
    await disconnectDb();
    await mongod.stop();
  });

  beforeEach(async () => {
    await Promise.all([MatchModel.deleteMany({}), BallModel.deleteMany({})]);
    simulator = new MatchSimulator(DEMO_MATCH_CONFIG, 2000);
    await simulator.init();

    const app = createApp(env, simulator);
    server = http.createServer(app);
    wsHub = new WsHub(server, {
      allowedMatchIds: ['demo'],
      pingIntervalMs: 80,
    });
    simulator.onBall((ball) => {
      wsHub.broadcastBall(ball.matchId, ball);
    });

    await new Promise<void>((resolve) => {
      server.listen(0, () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind ephemeral port');
    }
    wsUrl = `ws://127.0.0.1:${addr.port}/ws`;
  });

  async function teardownServer(): Promise<void> {
    await wsHub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  it('sends no history when since is omitted and delivers only live balls', async () => {
    try {
      await simulator.bowlNextBall({ extraType: 'none', runsBatter: 1 });
      await simulator.bowlNextBall({ extraType: 'none', runsBatter: 2 });

      const ws = await connectWs(`${wsUrl}?matchId=demo`);
      const nextPromise = collectMessages(ws, 1);

      await simulator.bowlNextBall({ extraType: 'none', runsBatter: 4 });
      const msgs = (await nextPromise) as Array<{ type: string; seq: number }>;

      expect(msgs).toHaveLength(1);
      expect(msgs[0].type).toBe('ball');
      expect(msgs[0].seq).toBe(3);

      ws.close();
    } finally {
      await teardownServer();
    }
  });

  it('replays seq > since including saved commentary without gaps or duplicates', async () => {
    try {
      await simulator.bowlNextBall({ extraType: 'none', runsBatter: 1 });
      await simulator.bowlNextBall({ extraType: 'none', runsBatter: 6 });
      await simulator.bowlNextBall({ extraType: 'wide', runsBatter: 0, extraRuns: 1 });

      const ws = await connectWs(`${wsUrl}?matchId=demo&since=1`);
      const msgPromise = collectMessages(ws, 3);

      // Bowl seq 4 immediately while replay may still be running/flushing.
      await simulator.bowlNextBall({ extraType: 'none', runsBatter: 4 });

      const msgs = (await msgPromise) as Array<{
        type: string;
        seq: number;
        ball: { seq: number; commentary: string };
      }>;

      expect(msgs.map((m) => m.seq)).toEqual([2, 3, 4]);
      expect(msgs[0].ball.commentary.length).toBeGreaterThan(0);

      ws.close();
    } finally {
      await teardownServer();
    }
  });

  it('only includes seq on ball messages and uses ballSeq on commentary messages', async () => {
    try {
      const ws = await connectWs(`${wsUrl}?matchId=demo`);
      const msgPromise = collectMessages(ws, 2);

      await simulator.bowlNextBall({ extraType: 'none', runsBatter: 1 });
      wsHub.broadcastEvent('demo', 'commentary', {
        ballSeq: 1,
        commentary: 'Crisp drive for a single.',
      });

      const msgs = (await msgPromise) as Array<Record<string, unknown>>;
      expect(msgs[0].type).toBe('ball');
      expect(msgs[0].seq).toBe(1);

      expect(msgs[1].type).toBe('commentary');
      expect(msgs[1].ballSeq).toBe(1);
      expect(msgs[1].seq).toBeUndefined();

      ws.close();
    } finally {
      await teardownServer();
    }
  });

  it('drops dead connections via ping/pong heartbeat', async () => {
    try {
      const ws = await connectWs(`${wsUrl}?matchId=demo`);
      // Disable auto-pong on the client so the server's ping/pong sweep terminates it.
      const sender = (ws as unknown as { _sender?: { pong: () => void } })._sender;
      if (sender) {
        sender.pong = () => {};
      }

      const closed = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), 1500);
        ws.once('close', () => {
          clearTimeout(timer);
          resolve(true);
        });
      });

      expect(closed).toBe(true);
    } finally {
      await teardownServer();
    }
  });

  it('closes with 1008 on unknown matchId or invalid since', async () => {
    try {
      const code1 = await new Promise<number>((resolve) => {
        const ws = new WebSocket(`${wsUrl}?matchId=unknown`);
        ws.once('close', (code) => resolve(code));
      });
      expect(code1).toBe(1008);

      const code2 = await new Promise<number>((resolve) => {
        const ws = new WebSocket(`${wsUrl}?matchId=demo&since=-5`);
        ws.once('close', (code) => resolve(code));
      });
      expect(code2).toBe(1008);
    } finally {
      await teardownServer();
    }
  });
});
