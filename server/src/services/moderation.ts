import { callLlm } from '../ai/llm.js';
import type { Env } from '../config/env.js';

const BLOCKED_WORDS = [
  'fuck',
  'shit',
  'bitch',
  'asshole',
  'bastard',
  'dick',
  'cunt',
  'slut',
  'whore',
  'motherfucker',
  'idiot',
  'moron',
  'retard',
  'kill yourself',
  'kys',
];

const BLOCKED_PATTERNS = BLOCKED_WORDS.map(
  (word) => new RegExp(`\\b${word.replace(/\s+/g, '\\s+')}\\b`, 'i'),
);

export interface ModerationResult {
  allowed: boolean;
  reason?: 'wordlist' | 'llm';
}

export type LlmCaller = typeof callLlm;

/**
 * Two-stage chat moderation: fast word list first, then LLM check.
 * If the LLM is unconfigured or unavailable, the word list result stands.
 */
export async function moderateChatText(
  text: string,
  env: Pick<Env, 'GROQ_API_KEY' | 'GROQ_MODEL' | 'GEMINI_API_KEY' | 'GEMINI_MODEL'>,
  llm: LlmCaller = callLlm,
): Promise<ModerationResult> {
  const normalized = text.trim();
  for (const pattern of BLOCKED_PATTERNS) {
    if (pattern.test(normalized)) {
      return { allowed: false, reason: 'wordlist' };
    }
  }

  const reply = await llm(
    {
      system:
        'You are a strict live-sports chat moderator. Reply ONLY with ALLOW or BLOCK. Reply BLOCK for hate speech, slurs, harassment, threats, or severe profanity.',
      prompt: `Message: ${normalized}`,
      maxTokens: 120,
      temperature: 0,
    },
    env,
  );

  if (reply && /\bBLOCK\b/i.test(reply.text)) {
    return { allowed: false, reason: 'llm' };
  }

  return { allowed: true };
}
