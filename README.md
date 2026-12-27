# Krikbuzz Live

Real-time T20 cricket match companion with a 2-second ball-by-ball simulator, WebSocket live updates with gap-free reconnect replay, over-run predictions, cumulative leaderboard, moderated fan chat, AI commentary, and match Q&A.

- **Live App:** https://krikbuzz-34q2.onrender.com
- **Health Check:** https://krikbuzz-34q2.onrender.com/api/health (monitored every 5 minutes via UptimeRobot)
- **Live Load Test:** Verified 50 concurrent WebSocket clients + reconnect replay (`0` gaps, `0` duplicates, `160 ms` max delivery spread)

## Stack

- **Server:** Node 22+, TypeScript, Express, `ws`, Mongoose, `zod`, `bcryptjs`, `jsonwebtoken`
- **Web:** React 19, Vite, Tailwind CSS v4 (built into `web/dist` and served by Express in production)
- **Database:** MongoDB (Mongoose)
- **LLM Wrapper:** Groq → Gemini → deterministic template fallback (`server/src/ai/llm.ts`, 4s timeout)
- **Tests:** Vitest, Supertest, `mongodb-memory-server`, and a 50-client WebSocket load script (`scripts/load.ts`)

## Architecture

```mermaid
flowchart LR
  Client["React + Vite PWA (web/dist)"]
  Express["Express REST API"]
  WsHub["WsHub (/ws)"]
  Sim["MatchSimulator (2s loop)"]
  Scoring["Pure T20 Scoring Engine"]
  AI["Groq -> Gemini -> Template Fallback"]
  DB[("MongoDB Atlas")]

  Client -- "HTTP /api/*" --> Express
  Client <-- "WS /ws?matchId=demo&since=N" --> WsHub
  Express --> Sim
  Express --> DB
  Sim --> Scoring
  Sim -- "1. Save Ball" --> DB
  Sim -- "2. Broadcast (serialize once)" --> WsHub
  Sim -- "3. Async AI / Scoring" --> AI
  AI --> DB
  AI -- "commentary / summary" --> WsHub
```

---

## Local Setup

1. **Install dependencies:**
   ```bash
   npm install
   npm --prefix web install
   ```

2. **Configure environment:**
   Copy `.env.example` to `.env` and fill in your values:
   ```bash
   cp .env.example .env
   ```
   See `.env.example`:
   ```env
   PORT=3000
   NODE_ENV=development
   MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/krikbuzz?retryWrites=true&w=majority
   JWT_SECRET=change-me-to-a-long-random-string
   ADMIN_EMAIL=admin@krikbuzz.local
   ADMIN_PASSWORD=change-me-admin-password
   ADMIN_NAME=Admin
   GROQ_API_KEY=
   GROQ_MODEL=llama-3.1-8b-instant
   GEMINI_API_KEY=
   GEMINI_MODEL=gemini-2.0-flash
   ```

3. **Seed the admin user:**
   ```bash
   npm run seed
   ```

4. **Run in development or production:**
   - **Dev (server + Vite):** run `npm run dev` in one terminal and `npm --prefix web run dev` in another.
   - **Production build:**
     ```bash
     npm run build
     npm start
     ```

5. **Run tests & load script:**
   ```bash
   npm test
   npx tsx scripts/load.ts http://localhost:3000
   ```

---

## Test Logins

- **Admin:** Configured via `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `.env` and created idempotently by `npm run seed`. Admins see the **Bowl Ball** button in the header and can call `POST /api/matches/:id/simulate`.
- **Fan:** Sign up via the UI (**Log in → Sign up**) or `POST /api/auth/signup`. Signup always assigns `role: "fan"` and ignores any client-supplied `role`.

---

## Implemented Endpoints & WebSocket Contract

| Method / Path | Auth | Description |
|---|---|---|
| `GET /api/health` | Public | Returns `{"status":"ok"}` |
| `POST /api/auth/signup` | Public | Creates fan account, returns `{token, user}` |
| `POST /api/auth/login` | Public | Authenticates user, returns `{token, user}` |
| `GET /api/matches` | Public | Returns `{matches: [...]}` |
| `GET /api/matches/:id/balls?since=<seq>` | Public | Returns `{balls: [...]}` with `seq > since` ascending |
| `GET /api/matches/:id/scorecard` | Public | Returns current innings/match scorecard |
| `POST /api/matches/:id/simulate` | Admin | Bowls one delivery immediately and returns `{ball}` |
| `POST /api/matches/:id/predictions` | Fan/Admin | Predicts next unstarted over (`"0-5" \| "6-10" \| "11+"`) |
| `GET /api/matches/:id/leaderboard` | Public | Returns `{leaderboard: [{rank, userId, name, points}]}` |
| `GET /api/matches/:id/chat` | Public | Returns last 50 chat messages (`{messages: [...]}`) |
| `POST /api/matches/:id/chat` | Fan/Admin | Rate-limited (5/10s) & moderated chat post (`{message}`) |
| `POST /api/matches/:id/ask` | Fan/Admin | Answers match questions via whitelisted queries (`{answer}`) |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Streams `ball` (`seq`), `commentary` (`ballSeq`), `chat`, `leaderboard` |

---

## Feature Status

- **Implemented & Tested:**
  - Auth & role enforcement (signup forced to `fan`, seeded `admin`, JWT middleware)
  - T20 scoring engine (wides, no-balls, byes, leg-byes, wickets, strike rotation, over/innings/chase transitions)
  - Continuous `demo` match simulator (2s cadence, DB state rebuild on restart, 3-cycle ball pruning, admin `/simulate`)
  - WebSocket hub with 4-step reconnect replay (`since=N`), single-serialize broadcast, and ping/pong heartbeat
  - Over predictions (next-unstarted-over locking, `409` on started/duplicate/concurrent, idempotent scoring, cumulative leaderboard)
  - Moderated fan chat (sliding-window 5 msgs / 10s rate limit → `429`, word-list + LLM moderation → `422`)
  - AI commentary (MongoDB cache by `batter|bowler|outcome`, batched generation only when viewers > 0, template fallback)
  - AI innings summary (3 grounded highlights broadcast via WS `summary` event when an innings ends)
  - Ask the match (LLM selects whitelisted query plan only; server computes all numbers; prompt-injection safe)
  - Mobile-first React + Tailwind UI (scoreboard with `aria-live`, ball feed, predictions, leaderboard, chat, ask box, auth with password visibility toggle, loading/empty/error/reconnecting states)
  - PWA offline scorecard (`web/public/manifest.webmanifest`, `web/public/sw.js`, and `localStorage` scorecard fallback)
- **Not Implemented:**
  - Multi-instance Redis pub/sub WebSocket fanout (`G1`)
  - Push notifications for wickets / voice "Ask the match"

---

## AI Usage Log

- **Runtime AI (`server/src/ai/llm.ts`):**
  - **Chat Moderation (`server/src/services/moderation.ts`):** Deterministic word-list check runs first; if passed and an API key is configured, `callLlm()` classifies `ALLOW` vs `BLOCK` with a 4s timeout. Falls back to word-list-only if the LLM is unavailable.
  - **Ball Commentary (`server/src/ai/commentary.ts`):** Prompts contain ball data only. Cache misses are batched and stored in MongoDB (`CommentaryCache`); template commentary is shown immediately until the `commentary` WS message arrives. Skips LLM calls when 0 viewers are connected.
  - **Innings Summary (`server/src/ai/summary.ts`):** Generates 3 grounded highlights from completed innings stats when an innings finishes, with deterministic template fallback.
  - **Ask the Match (`server/src/ai/ask.ts`):** The LLM only maps the question to a whitelisted query enum and optional player/innings arguments. All numbers are computed server-side from match state.
- **Development Assistance:** AI coding assistance was used to scaffold modules, write unit/contract tests, and review edge cases; all 30 automated tests (7 test files) and the 50-client load script (`scripts/load.ts`) were run and verified locally.
