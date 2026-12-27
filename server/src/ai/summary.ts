import { z } from 'zod';
import type { Env } from '../config/env.js';
import type { LlmCaller } from '../services/moderation.js';
import type { InningsScorecard } from '../sim/scoring.js';
import { callLlm } from './llm.js';

export interface InningsSummary {
  cycle: number;
  innings: 1 | 2;
  battingTeam: string;
  score: string;
  overs: string;
  highlights: string[];
}

const highlightsSchema = z.array(z.string().trim().min(1)).length(3);

function buildTemplateHighlights(inn: InningsScorecard): string[] {
  const topBatter = [...inn.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const bestBowler = [...inn.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const boundaries = inn.batters.reduce((sum, b) => sum + b.fours + b.sixes, 0);

  return [
    `${inn.battingTeam} posted ${inn.runs}/${inn.wickets} in ${inn.overs} overs at ${inn.runRate.toFixed(2)} RPO.`,
    topBatter
      ? `${topBatter.name} led the batting with ${topBatter.runs} off ${topBatter.balls} balls.`
      : `${inn.battingTeam} rotated the strike across the innings.`,
    bestBowler
      ? `${bestBowler.name} stood out with ${bestBowler.wickets}/${bestBowler.runs} (${bestBowler.overs} ov), while ${boundaries} boundaries were struck.`
      : `${boundaries} boundaries were struck in the innings.`,
  ];
}

/**
 * Generates an innings summary with exactly 3 grounded highlights when an innings ends.
 */
export async function generateInningsSummary(
  inn: InningsScorecard,
  cycle: number,
  env: Pick<Env, 'GROQ_API_KEY' | 'GROQ_MODEL' | 'GEMINI_API_KEY' | 'GEMINI_MODEL'>,
  llm: LlmCaller = callLlm,
): Promise<InningsSummary> {
  const fallback = buildTemplateHighlights(inn);
  const topBatter = [...inn.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const bestBowler = [...inn.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];

  const reply = await llm(
    {
      system:
        'You are a T20 cricket analyst. Given completed innings stats ONLY, return a JSON array of exactly 3 short 1-sentence highlights. Use only numbers from the input. No markdown.',
      prompt: JSON.stringify({
        innings: inn.innings,
        battingTeam: inn.battingTeam,
        bowlingTeam: inn.bowlingTeam,
        runs: inn.runs,
        wickets: inn.wickets,
        overs: inn.overs,
        runRate: inn.runRate,
        topBatter: topBatter ?? null,
        bestBowler: bestBowler ?? null,
      }),
      maxTokens: 220,
      temperature: 0.3,
    },
    env,
  );

  let highlights = fallback;
  if (reply) {
    try {
      const cleaned = reply.text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      const parsed = highlightsSchema.safeParse(JSON.parse(cleaned));
      if (parsed.success) {
        highlights = parsed.data;
      }
    } catch {
      highlights = fallback;
    }
  }

  return {
    cycle,
    innings: inn.innings,
    battingTeam: inn.battingTeam,
    score: `${inn.runs}/${inn.wickets}`,
    overs: inn.overs,
    highlights,
  };
}
