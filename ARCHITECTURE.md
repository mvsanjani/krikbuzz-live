# Krikbuzz Live Architecture

## Deployment shape

One Node.js process serves the Express REST API, WebSocket `/ws` endpoint and
React application built into `dist/client`.

PostgreSQL is the persistent source of truth. Redis is optional pub/sub and
never replaces PostgreSQL.

```text
Browser
  | HTTP and WebSocket
  v
Express and ws on one Node process
  | SQL
  v
PostgreSQL

Optional Redis pub/sub
  ^ |
  + +
```

## Server entry

`src/server/index.ts`:

1. Loads and validates startup environment variables.
2. Creates the PostgreSQL pool.
3. Checks database connectivity.
4. Runs migrations.
5. Seeds or updates the admin account.
6. Starts the demo simulator.
7. Creates the Express HTTP server.
8. Attaches the WebSocket server to the same HTTP server.
9. Releases resources during graceful shutdown.

## Express application

`src/server/app.ts` creates the Express app:

1. API routes are registered before static and fallback routes.
2. Unknown `/api/*` routes return JSON 404.
3. `dist/client` serves the production frontend.
4. Unknown frontend routes receive `dist/client/index.html`.

## Database

SQL migrations live in `src/server/db/migrations`.

Migration runner behavior:

- `schema_migrations` records applied SQL files.
- Migrations execute in a transaction.
- A PostgreSQL transaction advisory lock serializes migration runners.
- Failed migrations roll back and remain unapplied.

The M1 migration creates users and login attempts.
The M2 migration creates matches and deliveries.
The M4 migration adds predictions, chat attempts, chat messages and the
commentary cache.

Every delivery stores:

- Per-match `seq`
- Cycle
- Innings
- Over
- Batting and bowling state
- Runs and extras
- Extra type
- Wicket
- Commentary

The `(match_id, seq)` primary key prevents duplicate sequences.

## Cricket flow

`src/server/cricket/score.ts` is the pure scoreboard function.
It derives runs, wickets, legal-ball count, O.B overs and run rate.

`src/server/cricket/rules.ts` handles cricket state and strike rotation.
Wides and no-balls are illegal deliveries. Byes and leg-byes are legal.

`src/server/cricket/seededRandom.ts` generates repeatable delivery outcomes
from a fixed seed, match ID and delivery index.

`src/server/cricket/simulator.ts`:

- Holds a PostgreSQL session advisory lock on a dedicated connection.
- Allocates sequences inside the match transaction lock.
- Inserts one delivery every two seconds while running.
- Advances innings and cycles atomically.
- Restores state from stored deliveries after restart.

## Real-time flow

`src/server/realtime/hub.ts` serializes and broadcasts live messages.

`src/server/realtime/websocket.ts`:

1. Validates match ID and `since`.
2. Registers the socket in buffering mode.
3. Replays persisted deliveries ascending.
4. Flushes buffered live deliveries after replay.
5. Moves the socket to live mode.
6. Pings clients and terminates stale or slow connections.

Only deliveries use `"type":"ball"`. Commentary, chat, leaderboard and summary
messages use separate types.

The browser tracks `lastSeq`, ignores duplicates and fetches REST history after
a sequence gap.

## Authentication

`src/server/routes/auth.ts`:

- Normalizes and validates signup/login email.
- Hashes passwords with bcrypt.
- Always creates signup users as fans.
- Signs and verifies JWT bearer tokens.
- Applies PostgreSQL rolling login limits.

`src/server/middleware/auth.ts` loads the database user and enforces roles.

The admin route at `POST /api/matches/:id/simulate` uses authentication and
the `admin` role middleware.

## Predictions

Predictions are stored with the server-controlled cycle and innings.
The simulator and prediction transaction share the match write lock.

An unstarted over can receive one prediction per user. Scoring uses:

- Exact bucket: 10 points
- Adjacent bucket: 3 points
- Otherwise: 0 points

Scoring is conditional on `scored_at IS NULL`.

## Chat

Chat attempts are inserted before counting.
A PostgreSQL advisory lock serializes the same match/user window.
The sixth attempt in ten seconds receives `429`.

Abusive attempts receive `422`, are not stored in chat messages and are not
broadcast.

## AI

`src/server/ai/llm.ts` is the centralized provider module.
It provides timeout, retry, concurrency control and template fallback.

Commentary is deterministic-hash cached and generated asynchronously.
It never delays delivery broadcast.

The Ask module maps questions to strict Zod JSON, then PostgreSQL data and fixed
templates compute the answer. It never lets the provider calculate a number.

## Frontend

`src/client/App.tsx` provides:

- Authentication
- Sticky score
- Ball feed
- Predictions
- Leaderboard
- Chat
- Ask assistant
- Reconnection status
- Loading and error presentation

`src/client/index.css` supplies consistent dark form-control colors and focus
styles. Tailwind utility classes provide the rest of the interface styling.

The PWA manifest and service worker provide an installable shell. API and
WebSocket traffic are not cached as private shell assets.

## Security boundaries

- Password hashes are never returned.
- JWT secrets stay in environment variables.
- `.env` is ignored and never committed.
- Public chat text is rendered as text.
- Unknown users and unknown matches are distinguished safely.
- Test-only destructive SQL requires an `_test` database and explicit opt-in.
