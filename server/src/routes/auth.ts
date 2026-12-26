import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { signToken, type AuthUser } from '../middleware/auth.js';
import { UserModel } from '../models/User.js';

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().trim().min(1).max(80),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

function toPublicUser(doc: { _id: unknown; email: string; name: string; role: 'fan' | 'admin' }): AuthUser {
  return {
    id: String(doc._id),
    email: doc.email,
    name: doc.name,
    role: doc.role,
  };
}

/** Creates the /api/auth router for signup and login. */
export function createAuthRouter(jwtSecret: string): Router {
  const router = Router();

  router.post('/signup', async (req, res) => {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid signup payload' });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    const existing = await UserModel.findOne({ email }).lean();
    if (existing) {
      res.status(409).json({ error: 'Email already registered' });
      return;
    }

    const passwordHash = await bcrypt.hash(parsed.data.password, 10);
    // Always force role to 'fan' regardless of any role field sent by client.
    const created = await UserModel.create({
      email,
      passwordHash,
      name: parsed.data.name,
      role: 'fan',
    });

    const user = toPublicUser(created);
    const token = signToken(user, jwtSecret);
    res.status(201).json({ token, user });
  });

  router.post('/login', async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid login payload' });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    const existing = await UserModel.findOne({ email });
    if (!existing) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    const valid = await bcrypt.compare(parsed.data.password, existing.passwordHash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    const user = toPublicUser(existing);
    const token = signToken(user, jwtSecret);
    res.json({ token, user });
  });

  return router;
}
