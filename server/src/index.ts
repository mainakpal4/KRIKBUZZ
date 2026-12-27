import http from 'node:http';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { connectDb } from './db.js';
import { seedAdmin } from './seed.js';
import { CommentaryService } from './ai/commentary.js';
import { generateInningsSummary } from './ai/summary.js';
import { getLeaderboard, scoreOverPredictions } from './services/predictions.js';
import { MatchSimulator } from './sim/simulator.js';
import { WsHub } from './ws/hub.js';

async function main(): Promise<void> {
  const env = loadEnv();
  await connectDb(env.MONGODB_URI);
  await seedAdmin({
    email: env.ADMIN_EMAIL,
    password: env.ADMIN_PASSWORD,
    name: env.ADMIN_NAME,
  });

  const simulator = new MatchSimulator();
  await simulator.init();

  const app = createApp(env, simulator);
  const server = http.createServer(app);
  const wsHub = new WsHub(server, { allowedMatchIds: [simulator.matchId] });

  // Re-create app with wsHub attached so chat broadcasts go through the hub.
  const appWithHub = createApp(env, simulator, { wsHub });
  server.removeAllListeners('request');
  server.on('request', appWithHub);

  const commentaryService = new CommentaryService({
    env,
    getViewerCount: (matchId) => wsHub.getViewerCount(matchId),
    onCommentary: (matchId, ballSeq, commentary) => {
      wsHub.broadcastEvent(matchId, 'commentary', { ballSeq, commentary });
    },
  });

  const summarizedInnings = new Set<string>();

  // Order per ball: save (inside simulator), then broadcast (serialized once), then async AI/scoring work.
  simulator.onBall((ball) => {
    wsHub.broadcastBall(ball.matchId, ball);

    void commentaryService.enqueueBall(ball).catch((err) => {
      console.error('Commentary enrichment failed:', err);
    });

    const card = simulator.getScorecard();
    const completedInn = card.innings[ball.innings];
    const innComplete = Boolean(completedInn?.isComplete);
    const overComplete = ball.isLegal && ball.ballInOver === 6;
    if (overComplete || innComplete) {
      const overBalls = simulator
        .getCycleBalls()
        .filter((b) => b.innings === ball.innings && b.over === ball.over);
      void scoreOverPredictions(ball.matchId, ball.cycle, ball.innings, ball.over, overBalls)
        .then(async (scored) => {
          if (scored > 0) {
            const leaderboard = await getLeaderboard(ball.matchId);
            wsHub.broadcastEvent(ball.matchId, 'leaderboard', { leaderboard });
          }
        })
        .catch((err) => console.error('Prediction scoring failed:', err));
    }

    const summaryKey = `${ball.cycle}:${ball.innings}`;
    if (innComplete && completedInn && !summarizedInnings.has(summaryKey)) {
      summarizedInnings.add(summaryKey);
      if (wsHub.getViewerCount(ball.matchId) > 0) {
        void generateInningsSummary(completedInn, ball.cycle, env)
          .then((summary) => {
            wsHub.broadcastEvent(ball.matchId, 'summary', { summary });
          })
          .catch((err) => console.error('Innings summary failed:', err));
      }
    }
  });
  simulator.start();

  void app;

  server.listen(env.PORT, () => {
    console.log(`Krikbuzz server listening on port ${env.PORT}`);
  });
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
