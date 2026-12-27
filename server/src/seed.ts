import { pathToFileURL } from 'node:url';
import bcrypt from 'bcryptjs';
import { loadEnv } from './config/env.js';
import { connectDb, disconnectDb } from './db.js';
import { UserModel } from './models/User.js';

/** Ensures an admin user exists in the database using configured credentials. */
export async function seedAdmin(options: {
  email: string;
  password: string;
  name: string;
}): Promise<{ email: string; created: boolean }> {
  const email = options.email.toLowerCase();
  const passwordHash = await bcrypt.hash(options.password, 10);

  const existing = await UserModel.findOne({ email });
  if (existing) {
    existing.role = 'admin';
    existing.name = options.name;
    existing.passwordHash = passwordHash;
    await existing.save();
    return { email, created: false };
  }

  await UserModel.create({
    email,
    passwordHash,
    name: options.name,
    role: 'admin',
  });
  return { email, created: true };
}

async function main(): Promise<void> {
  const env = loadEnv();
  await connectDb(env.MONGODB_URI);
  try {
    const result = await seedAdmin({
      email: env.ADMIN_EMAIL,
      password: env.ADMIN_PASSWORD,
      name: env.ADMIN_NAME,
    });
    console.log(`Admin seed complete (${result.email}, created=${result.created})`);
  } finally {
    await disconnectDb();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
}
