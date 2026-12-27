import { useState, type FormEvent } from 'react';
import { ApiError, postChat } from '../api.js';
import type { ChatMessage } from '../types.js';

interface ChatPanelProps {
  matchId: string;
  token: string | null;
  messages: ChatMessage[];
  loading: boolean;
  onRequireAuth: () => void;
  onSent: (msg: ChatMessage) => void;
}

export function ChatPanel({
  matchId,
  token,
  messages,
  loading,
  onRequireAuth,
  onSent,
}: ChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!token) {
      onRequireAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;

    setSending(true);
    setError(null);
    try {
      const res = await postChat(matchId, token, trimmed);
      onSent(res.message);
      setText('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to send message');
    } finally {
      setSending(false);
    }
  }

  return (
    <section
      aria-label="Live fan chat"
      className="flex flex-col rounded-2xl border border-slate-800 bg-slate-900 p-4"
    >
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-white">Fan Chat</h3>
        <span className="text-xs text-slate-400">5 msgs / 10s</span>
      </div>

      {loading && messages.length === 0 ? (
        <div className="mb-3 h-40 animate-pulse rounded-xl bg-slate-800" />
      ) : messages.length === 0 ? (
        <p className="mb-3 rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-400">
          No messages yet. Start the conversation!
        </p>
      ) : (
        <ul className="mb-3 max-h-64 space-y-2 overflow-y-auto pr-1">
          {messages.map((msg) => (
            <li key={msg.id} className="rounded-xl bg-slate-950/70 px-3 py-2 text-sm">
              <span className="font-semibold text-emerald-300">{msg.userName}: </span>
              <span className="break-words text-slate-100">{msg.text}</span>
            </li>
          ))}
        </ul>
      )}

      {error && (
        <p role="alert" className="mb-2 rounded-lg bg-rose-950/70 px-3 py-1.5 text-xs text-rose-200">
          {error}
        </p>
      )}

      <form onSubmit={handleSubmit} className="flex gap-2">
        <label htmlFor="chat-input" className="sr-only">
          Chat message
        </label>
        <input
          id="chat-input"
          type="text"
          maxLength={300}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={token ? 'Say something nice...' : 'Log in to chat'}
          className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500"
        />
        <button
          type="submit"
          disabled={sending}
          className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          {sending ? '...' : 'Send'}
        </button>
      </form>
    </section>
  );
}
