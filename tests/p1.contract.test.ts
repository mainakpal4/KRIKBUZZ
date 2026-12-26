import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/src/app.js';
import { loadEnv, type Env } from '../server/src/config/env.js';
import { connectDb, disconnectDb } from '../server/src/db.js';
import { UserModel } from '../server/src/models/User.js';
import { seedAdmin } from '../server/src/seed.js';

let mongod: MongoMemoryServer;
let env: Env;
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
  app = createApp(env);
});

afterAll(async () => {
  await disconnectDb();
  await mongod.stop();
});

beforeEach(async () => {
  await UserModel.deleteMany({});
});

describe('P1 Contract Tests', () => {
  it('validates environment variables', () => {
    expect(() => loadEnv({ MONGODB_URI: '', JWT_SECRET: 'short' })).toThrow(
      /Invalid environment configuration/,
    );
    expect(env.PORT).toBe(3000);
    expect(env.NODE_ENV).toBe('test');
  });

  it('GET /api/health returns {"status":"ok"}', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('POST /api/auth/signup creates a fan and ignores any role field', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: 'fan@example.com',
      password: 'password123',
      name: 'Fan One',
      role: 'admin',
    });

    expect(res.status).toBe(201);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.user).toMatchObject({
      email: 'fan@example.com',
      name: 'Fan One',
      role: 'fan',
    });
  });

  it('POST /api/auth/signup rejects duplicate email and invalid payloads', async () => {
    await request(app).post('/api/auth/signup').send({
      email: 'dup@example.com',
      password: 'password123',
      name: 'First',
    });

    const dup = await request(app).post('/api/auth/signup').send({
      email: 'dup@example.com',
      password: 'password123',
      name: 'Second',
    });
    expect(dup.status).toBe(409);

    const bad = await request(app).post('/api/auth/signup').send({
      email: 'not-an-email',
      password: '123',
      name: '',
    });
    expect(bad.status).toBe(400);
  });

  it('POST /api/auth/login returns token and user for valid credentials and 401 otherwise', async () => {
    await request(app).post('/api/auth/signup').send({
      email: 'login@example.com',
      password: 'password123',
      name: 'Login User',
    });

    const ok = await request(app).post('/api/auth/login').send({
      email: 'login@example.com',
      password: 'password123',
    });
    expect(ok.status).toBe(200);
    expect(ok.body.token).toEqual(expect.any(String));
    expect(ok.body.user.email).toBe('login@example.com');

    const badPass = await request(app).post('/api/auth/login').send({
      email: 'login@example.com',
      password: 'wrong',
    });
    expect(badPass.status).toBe(401);

    const missing = await request(app).post('/api/auth/login').send({
      email: 'nobody@example.com',
      password: 'password123',
    });
    expect(missing.status).toBe(401);
  });

  it('seeds admin idempotently and enforces admin vs fan roles', async () => {
    const first = await seedAdmin({
      email: env.ADMIN_EMAIL,
      password: env.ADMIN_PASSWORD,
      name: env.ADMIN_NAME,
    });
    expect(first.created).toBe(true);

    const second = await seedAdmin({
      email: env.ADMIN_EMAIL,
      password: env.ADMIN_PASSWORD,
      name: env.ADMIN_NAME,
    });
    expect(second.created).toBe(false);

    const unauth = await request(app).get('/api/admin/ping');
    expect(unauth.status).toBe(401);

    const fanRes = await request(app).post('/api/auth/signup').send({
      email: 'fan2@example.com',
      password: 'password123',
      name: 'Fan Two',
    });
    const fanPing = await request(app)
      .get('/api/admin/ping')
      .set('Authorization', `Bearer ${fanRes.body.token}`);
    expect(fanPing.status).toBe(403);

    const adminLogin = await request(app).post('/api/auth/login').send({
      email: env.ADMIN_EMAIL,
      password: env.ADMIN_PASSWORD,
    });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.body.user.role).toBe('admin');

    const adminPing = await request(app)
      .get('/api/admin/ping')
      .set('Authorization', `Bearer ${adminLogin.body.token}`);
    expect(adminPing.status).toBe(200);
    expect(adminPing.body).toEqual({ status: 'ok', role: 'admin' });
  });
});
