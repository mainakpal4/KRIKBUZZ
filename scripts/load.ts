import { WebSocket } from 'ws';

interface BallWsMessage {
  type: 'ball';
  seq: number;
  ball?: {
    seq: number;
    createdAt?: string;
  };
}

function buildWsBaseUrl(rawInput?: string): string {
  const raw = (rawInput ?? process.env.WS_URL ?? 'http://localhost:3000').trim();
  const normalized = raw.replace(/\/+$/, '');
  if (normalized.startsWith('ws://') || normalized.startsWith('wss://')) {
    return normalized.endsWith('/ws') ? normalized : `${normalized}/ws`;
  }
  if (normalized.startsWith('https://')) {
    return `wss://${normalized.slice('https://'.length)}/ws`;
  }
  if (normalized.startsWith('http://')) {
    return `ws://${normalized.slice('http://'.length)}/ws`;
  }
  return `ws://${normalized}/ws`;
}

function checkContiguous(seqs: number[], label: string): void {
  if (seqs.length === 0) {
    throw new Error(`${label}: received 0 balls`);
  }
  const seen = new Set<number>();
  for (let i = 0; i < seqs.length; i += 1) {
    const seq = seqs[i];
    if (!Number.isInteger(seq)) {
      throw new Error(`${label}: non-integer seq ${String(seq)}`);
    }
    if (seen.has(seq)) {
      throw new Error(`${label}: duplicate seq ${seq}`);
    }
    seen.add(seq);
    if (i > 0 && seq !== seqs[i - 1] + 1) {
      throw new Error(`${label}: gap between ${seqs[i - 1]} and ${seq}`);
    }
  }
}

async function runLoadTest(): Promise<void> {
  const wsBase = buildWsBaseUrl(process.argv[2]);
  const clientCount = Number(process.env.CLIENTS ?? 50);
  const targetBalls = Number(process.env.BALLS ?? 5);
  const matchId = process.env.MATCH_ID ?? 'demo';

  console.log(`Connecting ${clientCount} clients to ${wsBase}?matchId=${matchId} ...`);

  const clientSeqs: number[][] = Array.from({ length: clientCount }, () => []);
  const arrivalBySeq = new Map<number, number[]>();
  const sockets: WebSocket[] = [];

  await new Promise<void>((resolve, reject) => {
    let opened = 0;
    let settled = false;
    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`Timed out waiting for ${clientCount} clients to receive ${targetBalls} balls`));
      }
    }, Math.max(30_000, targetBalls * 5000));

    for (let idx = 0; idx < clientCount; idx += 1) {
      const ws = new WebSocket(`${wsBase}?matchId=${encodeURIComponent(matchId)}`);
      sockets.push(ws);

      ws.on('open', () => {
        opened += 1;
        if (opened === clientCount) {
          console.log(`All ${clientCount} clients connected. Waiting for ${targetBalls} balls...`);
        }
      });

      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as BallWsMessage | { type: string };
        if (msg.type !== 'ball') return;

        const ballMsg = msg as BallWsMessage;
        const now = Date.now();
        clientSeqs[idx].push(ballMsg.seq);

        const times = arrivalBySeq.get(ballMsg.seq) ?? [];
        times.push(now);
        arrivalBySeq.set(ballMsg.seq, times);

        const allDone = clientSeqs.every((list) => list.length >= targetBalls);
        if (allDone && !settled) {
          settled = true;
          clearTimeout(timeout);
          resolve();
        }
      });

      ws.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(err);
        }
      });
    }
  });

  for (let idx = 0; idx < clientCount; idx += 1) {
    checkContiguous(clientSeqs[idx], `Client ${idx}`);
  }

  let maxSpreadMs = 0;
  for (const [seq, times] of arrivalBySeq.entries()) {
    if (times.length < clientCount) continue;
    const spread = Math.max(...times) - Math.min(...times);
    if (spread > maxSpreadMs) {
      maxSpreadMs = spread;
    }
    void seq;
  }

  console.log(
    `50-client check PASSED: ${clientCount} clients, >=${targetBalls} balls each, 0 gaps, 0 duplicates.`,
  );
  console.log(`Max delivery time spread across ${clientCount} clients: ${maxSpreadMs} ms`);

  // Close all 50 sockets cleanly before running the reconnect test.
  for (const ws of sockets) {
    ws.close();
  }

  // Reconnect test: record lastSeq, disconnect for ~4.5s, reconnect with since=lastSeq.
  const lastSeq = clientSeqs[0][clientSeqs[0].length - 1];
  console.log(`Running reconnect test from lastSeq=${lastSeq} (sleeping 4.5s)...`);
  await new Promise((r) => setTimeout(r, 4500));

  const replayedAndLive: number[] = [];
  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(
      `${wsBase}?matchId=${encodeURIComponent(matchId)}&since=${lastSeq}`,
    );
    const timeout = setTimeout(() => {
      ws.close();
      reject(new Error('Timed out waiting for reconnected client to receive missed + live balls'));
    }, 15_000);

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as BallWsMessage | { type: string };
      if (msg.type !== 'ball') return;
      const ballMsg = msg as BallWsMessage;
      replayedAndLive.push(ballMsg.seq);

      if (replayedAndLive.length >= 3) {
        clearTimeout(timeout);
        ws.close();
        resolve();
      }
    });

    ws.on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });

  if (replayedAndLive[0] !== lastSeq + 1) {
    throw new Error(
      `Reconnect test failed: expected first replayed seq ${lastSeq + 1}, got ${replayedAndLive[0]}`,
    );
  }
  checkContiguous(replayedAndLive, 'Reconnect client');
  console.log(
    `Reconnect test PASSED: received seqs [${replayedAndLive.join(', ')}] with 0 gaps and 0 duplicates.`,
  );
}

runLoadTest().catch((err) => {
  console.error('Load test failed:', err);
  process.exit(1);
});
