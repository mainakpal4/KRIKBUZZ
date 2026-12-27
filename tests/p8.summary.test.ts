import { describe, expect, it } from 'vitest';
import { generateInningsSummary } from '../server/src/ai/summary.js';
import { loadEnv } from '../server/src/config/env.js';
import type { InningsScorecard } from '../server/src/sim/scoring.js';

const sampleInnings: InningsScorecard = {
  innings: 1,
  battingTeam: 'Mumbai Strikers',
  bowlingTeam: 'Bengaluru Royals',
  runs: 184,
  wickets: 5,
  legalBalls: 120,
  overs: '20.0',
  runRate: 9.2,
  target: null,
  isComplete: true,
  striker: 'T. David',
  nonStriker: 'H. Pandya',
  bowler: 'M. Siraj',
  batters: [
    { name: 'R. Sharma', runs: 72, balls: 44, fours: 8, sixes: 3, out: true, wicketKind: 'caught' },
    { name: 'S. Yadav', runs: 54, balls: 31, fours: 5, sixes: 3, out: false, wicketKind: null },
  ],
  bowlers: [
    { name: 'M. Siraj', legalBalls: 24, overs: '4.0', runs: 32, wickets: 2, economy: 8 },
  ],
};

describe('P8 G2 AI Innings Summary', () => {
  const env = loadEnv({
    PORT: '3000',
    NODE_ENV: 'test',
    MONGODB_URI: 'mongodb://localhost:27017/test',
    JWT_SECRET: 'test-jwt-secret-at-least-16-chars',
  });

  it('returns 3 highlights from LLM when valid', async () => {
    const summary = await generateInningsSummary(sampleInnings, 1, env, async () => ({
      text: JSON.stringify([
        'Mumbai Strikers posted 184/5 in 20 overs.',
        'R. Sharma anchored the innings with 72 off 44 balls.',
        'M. Siraj picked up 2/32 in his 4 overs.',
      ]),
      provider: 'groq',
    }));

    expect(summary.innings).toBe(1);
    expect(summary.score).toBe('184/5');
    expect(summary.highlights).toHaveLength(3);
  });

  it('falls back to 3 grounded template highlights when LLM is unavailable', async () => {
    const summary = await generateInningsSummary(sampleInnings, 1, env, async () => null);

    expect(summary.highlights).toHaveLength(3);
    expect(summary.highlights[0]).toContain('184/5');
    expect(summary.highlights[1]).toContain('R. Sharma');
    expect(summary.highlights[2]).toContain('M. Siraj');
  });
});
