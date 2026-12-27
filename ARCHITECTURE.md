# Krikbuzz Live — Architecture

## System Overview

```mermaid
flowchart LR
  Client["React + Vite SPA (web/dist)"]
  Express["Express REST API"]
  WsHub["WsHub (/ws)"]
  Sim["MatchSimulator (2s loop, serialized queue)"]
  Scoring["Pure T20 Scoring Engine"]
  AI["CommentaryService & askMatch (Groq -> Gemini -> Fallback)"]
  DB[("MongoDB Atlas")]

  Client -- "HTTP /api/*" --> Express
  Client <-- "WS /ws?matchId=demo&since=N" --> WsHub
  Express --> Sim
  Express --> DB
  Sim --> Scoring
  Sim -- "1. Save Ball" --> DB
  Sim -- "2. Broadcast (serialize once)" --> WsHub
  Sim -- "3. Async post-ball" --> AI
  AI --> DB
  AI -- "commentary (ballSeq)" --> WsHub
```

### Real-Time Ball Pipeline
1. **Save:** `MatchSimulator.executeBowl()` computes the next delivery context via `getNextDeliveryContext()`, persists the `Ball` document with monotonic `seq`, and updates `Match.lastSeq`.
2. **Broadcast:** `WsHub.broadcastBall()` serializes the `{ type: 'ball', seq, ball }` JSON payload **once** and sends it to all open sockets for `demo` (or buffers it for sockets currently replaying `since=N`).
3. **Async Post-Ball Work:** Prediction scoring (`scoreOverPredictions`) and AI commentary (`CommentaryService.enqueueBall`) run asynchronously after broadcast so AI latency never delays live ball delivery.

### Reconnect Replay Protocol
1. Client connects to `/ws?matchId=demo&since=N`.
2. `WsHub` adds the socket with `replaying = true` and buffers any live balls bowled while replay is in flight.
3. `WsHub` queries `BallModel` for `seq > N` (including saved AI `commentary`) sorted ascending and sends them.
4. `WsHub` flushes the buffer, skipping any `seq` already sent during step 3, then marks `replaying = false`.
5. If `since` is omitted, no history is sent on WS connect. Dead connections are terminated via WebSocket `ping`/`pong` heartbeats.

---

## Data Model (MongoDB / Mongoose)

- **`users` (`UserModel`):** `email` (unique, lowercase), `passwordHash`, `name`, `role` (`'fan' | 'admin'`, signup always sets `'fan'`), `createdAt`.
- **`matches` (`MatchModel`):** `matchId` (unique, `'demo'`), `title`, `teamA`, `teamB`, `teamAPlayers`, `teamBPlayers`, `status`, `currentCycle`, `lastSeq`, `oversLimit`, `updatedAt`.
- **`balls` (`BallModel`):** `matchId`, `cycle`, `seq`, `innings` (`1 | 2`), `over` (1-indexed `1..20`), `ballInOver`, `batter`, `nonStriker`, `bowler`, `runsBatter`, `runsExtras`, `totalRuns`, `extraType`, `isLegal`, `isWicket`, `wicketKind`, `dismissedPlayer`, `commentary`, `createdAt`.
  - Indexes: `{ matchId: 1, seq: 1 }` (unique), `{ matchId: 1, cycle: 1, innings: 1, over: 1 }`.
- **`predictions` (`PredictionModel`):** `userId`, `userName`, `matchId`, `cycle`, `innings`, `over` (1–20), `bucket` (`'0-5' | '6-10' | '11+'`), `pointsAwarded`, `scoredAt`, `createdAt`.
  - Indexes: `{ userId: 1, matchId: 1, cycle: 1, innings: 1, over: 1 }` (unique), `{ matchId: 1, cycle: 1, innings: 1, over: 1, scoredAt: 1 }`.
- **`chatmessages` (`ChatMessageModel`):** `matchId`, `userId`, `userName`, `text` (max 300 chars), `createdAt`.
  - Index: `{ matchId: 1, createdAt: -1 }`.
- **`commentarycaches` (`CommentaryCacheModel`):** `key` (`batter|bowler|totalRuns|extraType|wicketKind`, unique), `line`, `createdAt`.

---

## Key Design Trade-offs

- **Pure-function scorecard (`computeScorecard`):** Deriving runs, wickets, overs, strike rotation, and player stats from `cycleBalls` guarantees consistency across restarts and eliminates partial-update drift, at the cost of replaying up to ~240 balls per cycle (sub-millisecond in memory).
- **3-cycle ball pruning vs. permanent predictions:** Deleting `Ball` documents older than 3 cycles keeps MongoDB Atlas M0 storage bounded while `Match.lastSeq` preserves monotonic `seq` and `Prediction` documents remain intact for cumulative leaderboards.
- **Single-process simulator + `WsHub`:** Running one `MatchSimulator` inside the Express process keeps deployment simple ("one repo, one deploy") and avoids distributed locking, while limiting horizontal scaling to 1 instance.
- **Whitelisted `askMatch` queries:** Restricting the LLM to choosing a query enum + optional player/innings prevents hallucinated or prompt-injected numbers, at the cost of only answering supported stat categories.

---

## What Breaks at 100,000 Fans

1. **Single Node.js Process & WebSocket Fanout:** One Render instance cannot hold 100,000 concurrent TCP/WebSocket connections (file descriptors, memory per socket, and event-loop time to write 100,000 frames every 2 seconds). Fix: horizontally scale stateless WS gateway nodes behind a load balancer and fan out balls via **Redis Pub/Sub**.
2. **Reconnect Replay Storm on MongoDB Atlas M0:** If 20,000+ fans reconnect simultaneously after a network blip, 20,000 `BallModel.find({ seq: { $gt: since } })` queries would overwhelm the free-tier Atlas cluster. Fix: cache recent balls (last ~50–100 `seq`s) in Redis or shared process memory so reconnects rarely hit MongoDB.
3. **In-Memory Rate Limiter (`UserRateLimiter`):** Per-process `Map<userId, number[]>` won't enforce the 5-msgs/10s limit across multiple server instances. Fix: move rate-limit counters to **Redis** (`INCR` + `EXPIRE` or sliding-window sorted sets).
4. **Single-Instance `MatchSimulator`:** Multiple instances would each run their own 2s timer and collide on `seq`. Fix: run the simulator as a single dedicated worker (or use a distributed leader lock) publishing balls to Redis Pub/Sub.
5. **Chat & Leaderboard Aggregation:** Broadcasting every chat message to 100,000 sockets and running full `$group` aggregations on `predictions` on every over end would bottleneck CPU and DB. Fix: shard/room-partition chat, batch chat broadcasts, and maintain incremental leaderboard scores in Redis `ZSET`s.
