import type http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { BallModel, type BallData } from '../models/Ball.js';

export type WsMessageType = 'ball' | 'commentary' | 'chat' | 'leaderboard' | 'summary';

interface ClientState {
  ws: WebSocket;
  matchId: string;
  isAlive: boolean;
  replaying: boolean;
  buffer: Array<{ seq: number; payload: string }>;
}

export interface WsHubOptions {
  allowedMatchIds?: string[];
  pingIntervalMs?: number;
}

/** Manages WebSocket connections, replay-on-reconnect, single-serialize broadcast, and ping/pong. */
export class WsHub {
  private readonly wss: WebSocketServer;
  private readonly clientsByMatch = new Map<string, Set<ClientState>>();
  private readonly allowedMatchIds: Set<string>;
  private readonly pingTimer: NodeJS.Timeout;

  constructor(server: http.Server, options: WsHubOptions = {}) {
    this.allowedMatchIds = new Set(options.allowedMatchIds ?? ['demo']);
    const pingIntervalMs = options.pingIntervalMs ?? 30_000;

    this.wss = new WebSocketServer({ server, path: '/ws' });
    this.wss.on('connection', (ws, req) => {
      void this.handleConnection(ws, req);
    });

    this.pingTimer = setInterval(() => {
      this.sweepDeadConnections();
    }, pingIntervalMs);
  }

  /** Returns the number of currently connected clients for a match. */
  getViewerCount(matchId: string): number {
    return this.clientsByMatch.get(matchId)?.size ?? 0;
  }

  /** Serializes a ball message once and broadcasts it (or buffers it for replaying clients). */
  broadcastBall(matchId: string, ball: BallData): void {
    const clients = this.clientsByMatch.get(matchId);
    if (!clients || clients.size === 0) return;

    const payload = JSON.stringify({
      type: 'ball' as const,
      seq: ball.seq,
      ball,
    });

    for (const client of clients) {
      if (client.replaying) {
        client.buffer.push({ seq: ball.seq, payload });
      } else if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(payload);
      }
    }
  }

  /** Serializes a non-ball event once and broadcasts it to open clients. */
  broadcastEvent(
    matchId: string,
    type: Exclude<WsMessageType, 'ball'>,
    data: Record<string, unknown>,
  ): void {
    const clients = this.clientsByMatch.get(matchId);
    if (!clients || clients.size === 0) return;

    const payload = JSON.stringify({ type, ...data });
    for (const client of clients) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(payload);
      }
    }
  }

  /** Closes the WebSocket server and stops the ping/pong heartbeat. */
  async close(): Promise<void> {
    clearInterval(this.pingTimer);
    for (const clients of this.clientsByMatch.values()) {
      for (const client of clients) {
        client.ws.terminate();
      }
      clients.clear();
    }
    this.clientsByMatch.clear();

    await new Promise<void>((resolve, reject) => {
      this.wss.close((err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  private async handleConnection(
    ws: WebSocket,
    req: http.IncomingMessage,
  ): Promise<void> {
    const url = new URL(req.url ?? '/ws', 'http://localhost');
    const matchId = url.searchParams.get('matchId') ?? 'demo';
    if (!this.allowedMatchIds.has(matchId)) {
      ws.close(1008, 'Unknown matchId');
      return;
    }

    const sinceParam = url.searchParams.get('since');
    let since: number | null = null;
    if (sinceParam !== null && sinceParam !== '') {
      const parsed = Number(sinceParam);
      if (!Number.isInteger(parsed) || parsed < 0) {
        ws.close(1008, 'Invalid since parameter');
        return;
      }
      since = parsed;
    }

    // (1) Add socket and buffer live balls while replay runs.
    const client: ClientState = {
      ws,
      matchId,
      isAlive: true,
      replaying: since !== null,
      buffer: [],
    };

    let set = this.clientsByMatch.get(matchId);
    if (!set) {
      set = new Set();
      this.clientsByMatch.set(matchId, set);
    }
    set.add(client);

    ws.on('pong', () => {
      client.isAlive = true;
    });
    ws.on('close', () => {
      this.clientsByMatch.get(matchId)?.delete(client);
    });
    ws.on('error', () => {
      this.clientsByMatch.get(matchId)?.delete(client);
    });

    if (since === null) {
      return;
    }

    try {
      // (2) Query balls with seq > since (including saved commentary).
      const missed = await BallModel.find({
        matchId,
        seq: { $gt: since },
      })
        .sort({ seq: 1 })
        .lean();

      if (ws.readyState !== WebSocket.OPEN) return;

      // (3) Send replayed balls.
      const sentSeqs = new Set<number>();
      for (const b of missed) {
        if (ws.readyState !== WebSocket.OPEN) return;
        const payload = JSON.stringify({
          type: 'ball' as const,
          seq: b.seq,
          ball: b,
        });
        ws.send(payload);
        sentSeqs.add(b.seq);
      }

      // (4) Flush buffer, skipping any seq already sent.
      for (const item of client.buffer) {
        if (!sentSeqs.has(item.seq) && ws.readyState === WebSocket.OPEN) {
          ws.send(item.payload);
          sentSeqs.add(item.seq);
        }
      }
    } catch (err) {
      console.error('WS replay failed:', err);
    } finally {
      client.buffer = [];
      client.replaying = false;
    }
  }

  private sweepDeadConnections(): void {
    for (const [matchId, clients] of this.clientsByMatch.entries()) {
      for (const client of clients) {
        if (!client.isAlive) {
          clients.delete(client);
          client.ws.terminate();
          continue;
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      }
      if (clients.size === 0) {
        this.clientsByMatch.delete(matchId);
      }
    }
  }
}
