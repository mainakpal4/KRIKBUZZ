import http from 'node:http';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createApp } from '../server/src/app.js';
import { loadEnv, type Env } from '../server/src/config/env.js';
import { connectDb, disconnectDb } from '../server/src/db.js';
import { ChatMessageModel } from '../server/src/models/ChatMessage.js';
import { MatchModel } from '../server/src/models/Match.js';
import { UserModel } from '../server/src/models/User.js';
import type { LlmCaller } from '../server/src/services/moderation.js';
import { UserRateLimiter } from '../server/src/services/rateLimit.js';
import { DEMO_MATCH_CONFIG, MatchSimulator } from '../server/src/sim/simulator.js';
import { WsHub } from '../server/src/ws/hub.js';

describe('P5 Chat, Rate Limit & Moderation', () => {
  let mongod: MongoMemoryServer;
  let env: Env;
  let simulator: MatchSimulator;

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
    await Promise.all([
      UserModel.deleteMany({}),
      MatchModel.deleteMany({}),
      ChatMessageModel.deleteMany({}),
    ]);
    simulator = new MatchSimulator(DEMO_MATCH_CONFIG, 2000);
    await simulator.init();
  });

  it('enforces auth, rate limits (5 per 10s -> 429), and returns last 50 messages', async () => {
    const app = createApp(env, simulator, { rateLimiter: new UserRateLimiter(5, 10_000) });

    const unauth = await request(app)
      .post('/api/matches/demo/chat')
      .send({ text: 'Hello' });
    expect(unauth.status).toBe(401);

    const signup = await request(app).post('/api/auth/signup').send({
      email: 'chatter@example.com',
      password: 'password123',
      name: 'Chatter',
    });
    const token = signup.body.token as string;

    for (let i = 1; i <= 5; i += 1) {
      const res = await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${token}`)
        .send({ text: `Message ${i}` });
      expect(res.status).toBe(201);
    }

    const sixth = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'Message 6' });
    expect(sixth.status).toBe(429);

    const history = await request(app).get('/api/matches/demo/chat');
    expect(history.status).toBe(200);
    expect(history.body.messages).toHaveLength(5);
    expect(history.body.messages[0].text).toBe('Message 1');
    expect(history.body.messages[4].text).toBe('Message 5');
  });

  it('blocks abusive messages via word list and LLM (422), does not save/broadcast, and works if LLM is down', async () => {
    const server = http.createServer();
    const wsHub = new WsHub(server, { allowedMatchIds: ['demo'] });

    const mockLlm: LlmCaller = async (req) => {
      if (req.prompt.toLowerCase().includes('terrible person')) {
        return { text: 'BLOCK', provider: 'groq' };
      }
      if (req.prompt.toLowerCase().includes('llm-down')) {
        return null; // Simulate LLM outage/timeout
      }
      return { text: 'ALLOW', provider: 'groq' };
    };

    const app = createApp(env, simulator, {
      wsHub,
      rateLimiter: new UserRateLimiter(20, 10_000),
      llm: mockLlm,
    });
    server.on('request', app);

    await new Promise<void>((resolve) => server.listen(0, () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 3000;

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo`);
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));

    const receivedChat: string[] = [];
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as { type: string; message?: { text: string } };
      if (msg.type === 'chat' && msg.message) {
        receivedChat.push(msg.message.text);
      }
    });

    try {
      const signup = await request(app).post('/api/auth/signup').send({
        email: 'mod@example.com',
        password: 'password123',
        name: 'ModUser',
      });
      const token = signup.body.token as string;

      // 1. Word-list block -> 422
      const badWord = await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${token}`)
        .send({ text: 'You are an idiot!' });
      expect(badWord.status).toBe(422);

      // 2. LLM block -> 422
      const badLlm = await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${token}`)
        .send({ text: 'You are a terrible person' });
      expect(badLlm.status).toBe(422);

      // 3. LLM down + clean text -> 201
      const cleanDown = await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${token}`)
        .send({ text: 'Great shot! llm-down test' });
      expect(cleanDown.status).toBe(201);

      // Wait briefly for WS frame delivery
      await new Promise((r) => setTimeout(r, 80));

      expect(receivedChat).toEqual(['Great shot! llm-down test']);
      const savedCount = await ChatMessageModel.countDocuments({ matchId: 'demo' });
      expect(savedCount).toBe(1);
    } finally {
      ws.close();
      await wsHub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
