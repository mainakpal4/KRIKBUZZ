import type { Env } from '../config/env.js';

export interface LlmRequest {
  system: string;
  prompt: string;
  maxTokens?: number;
  temperature?: number;
}

export interface LlmResponse {
  text: string;
  provider: 'groq' | 'gemini';
}

const LLM_TIMEOUT_MS = 4000;

async function callGroq(req: LlmRequest, apiKey: string, model: string): Promise<string> {
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: req.system },
        { role: 'user', content: req.prompt },
      ],
      max_tokens: req.maxTokens ?? 160,
      temperature: req.temperature ?? 0.2,
    }),
    signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`Groq HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) {
    throw new Error('Groq returned empty content');
  }
  return content;
}

async function callGemini(req: LlmRequest, apiKey: string, model: string): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: req.system }] },
      contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
      generationConfig: {
        maxOutputTokens: req.maxTokens ?? 160,
        temperature: req.temperature ?? 0.2,
      },
    }),
    signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`Gemini HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const content = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
  if (!content) {
    throw new Error('Gemini returned empty content');
  }
  return content;
}

/**
 * Calls Groq, then falls back to Gemini, with a 4s timeout each.
 * Returns null if neither provider is configured or both fail.
 */
export async function callLlm(
  req: LlmRequest,
  env: Pick<Env, 'GROQ_API_KEY' | 'GROQ_MODEL' | 'GEMINI_API_KEY' | 'GEMINI_MODEL'>,
): Promise<LlmResponse | null> {
  if (env.GROQ_API_KEY) {
    try {
      const text = await callGroq(req, env.GROQ_API_KEY, env.GROQ_MODEL);
      return { text, provider: 'groq' };
    } catch {
      // Fall through to Gemini
    }
  }

  if (env.GEMINI_API_KEY) {
    try {
      const text = await callGemini(req, env.GEMINI_API_KEY, env.GEMINI_MODEL);
      return { text, provider: 'gemini' };
    } catch {
      // Fall through to template fallback
    }
  }

  return null;
}
