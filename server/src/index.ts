import http from 'node:http';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { connectDb } from './db.js';

async function main(): Promise<void> {
  const env = loadEnv();
  await connectDb(env.MONGODB_URI);

  const app = createApp(env);
  const server = http.createServer(app);

  server.listen(env.PORT, () => {
    console.log(`Krikbuzz server listening on port ${env.PORT}`);
  });
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
