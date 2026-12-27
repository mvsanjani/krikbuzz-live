# Krikbuzz Live: project instructions

You are building a real-time cricket match centre for a hackathon. Automated tests run against the live deployment, so the contract below is exact. This file is the source of truth.

## Working rules
1. Do only the phase I ask for. List the files you will change before editing.
2. Never invent a package, API, config option or model name. Check package.json and installed types or official docs. If unsure, say so and ask.
3. Do not say something works until you have run it. Show the command and its real output.
4. No stubs, mock data in production paths, TODOs, or skipped or weakened tests.
5. Do not change a route, field name or status code in the contract.
6. After each phase: run typecheck and all tests, propose a commit message, and append to docs/WALKTHROUGH.md a plain-English explanation of what each file does and why.
7. Keep code simple enough for me to explain line by line.

## Stack
TypeScript everywhere. Node LTS, Express, `ws`, PostgreSQL (`pg`, SQL migrations), zod, bcrypt, JWT. React + Vite + Tailwind. Vitest + Supertest. Redis only for Phase 7. One deployable service serves the API, `/ws` and the built web app on one URL.

Secrets come from environment variables (DATABASE_URL, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD, LLM_API_KEY, LLM_MODEL, REDIS_URL). Commit `.env.example`, never `.env`. Fail at startup if a required one is missing.

## Required contract
- `GET /api/health` → `{"status":"ok"}`
- `POST /api/auth/signup {email,password,name}`, `POST /api/auth/login {email,password}` → `{"token","user"}`. Bearer auth.
- `GET /api/matches`
- `GET /api/matches/:id/balls?since=<seq>` → `{"balls":[...]}`, every ball with seq > since, ascending, no page limit
- WebSocket `/ws?matchId=<id>&since=<seq>`; each ball is JSON with `"type":"ball"` and an increasing integer `seq`
- `POST /api/matches/:id/predictions {innings,over,bucket}`; bucket is `"0-5"`, `"6-10"` or `"11+"`
- `GET /api/matches/:id/leaderboard`
- `POST /api/matches/:id/chat {text}`
- `POST /api/matches/:id/ask {question}` → `{"answer"}`
- `POST /api/matches/:id/simulate`, admin only

Public without a token: health, matches, match scorecard (`GET /api/matches/:id`), balls, leaderboard, `/ws`. Predictions, chat and ask need a token.

Status codes: 400 invalid input, 401 no or bad token, 403 wrong role, 404 unknown match, 409 duplicate or locked, 422 abusive chat, 429 rate limit.

## M1 Auth
- Hash passwords with bcrypt. Signup ignores any `role` sent by the client; new users are `fan`.
- Seed one `admin` from env. Enforce roles in server middleware.
- Never return password hashes. Rate limit login.

## M2 Data and cricket rules
- A demo match with id `demo`: two fictional teams, T20, two innings.
- Each delivery row: match_id, seq, cycle, innings, over, ball_in_over, striker, non_striker, bowler, runs_bat, extras, extra_type, wicket, commentary, created_at. UNIQUE(match_id, seq).
- `seq` is per match, strictly increasing, and NEVER resets, including across restarts and loops. `cycle` counts replays of the demo match.
- `over` is 1-based. Wides and no-balls add 1 penalty run plus any runs and are not legal balls. Byes and leg byes are legal. No wickets on wides or no-balls.
- An innings ends at 10 wickets, 20 overs, or when the target is passed. Rotate strike correctly.
- Scoreboard: runs, wickets, overs as `O.B` from legal balls only, run rate = runs*6/legal balls (0 when none). Derive it from stored balls with one pure function used everywhere.

## Simulator
- One delivery every 2 seconds, loops forever, starts with the server, resumes from the database after a restart.
- Exactly one writer at a time (Postgres advisory lock).
- Use a seeded random generator so every cycle produces the same deliveries. This lets AI commentary be cached and reused.
- `/simulate` accepts `{"action":"start"|"stop"|"step"}`.

## M3 Realtime
- Order: save to database, then broadcast. Serialize each message once. Target under 1 s for 50+ clients.
- Reconnect without gaps or duplicates: register the socket in buffering mode first, query balls with seq > since, send them in order, then flush buffered live balls with seq above the last one sent, then go live.
- If `since` is absent, send live balls only.
- Heartbeat ping/pong. Terminate clients whose send buffer grows too large; they recover with `since`.
- Client keeps lastSeq, reconnects with exponential backoff and jitter, ignores seq it already has, and fetches the REST endpoint if it sees a gap.
- Only deliveries use `type:"ball"`. Others use `commentary`, `chat`, `leaderboard`, `summary`.

## M4 Predictions
- Fans predict only the next over that has not started. An over starts at its first delivery, legal or not. Started → 409. Further ahead → 400. The first over of each innings can be predicted before it starts.
- UNIQUE(user_id, match_id, cycle, innings, over). The server sets `cycle`.
- Lock check and insert happen in one transaction that is serialized against the simulator's ball insert, so a late prediction cannot slip in.
- Score once when the over completes or the innings ends: exact bucket 10, adjacent bucket 3, else 0. Over runs include extras. Scoring is idempotent, also after a restart.
- Leaderboard: rank, name, points, sorted by points then name. Never expose emails.

## M5 Chat
- At most 5 messages per user per rolling 10 seconds; the 6th gets 429. Blocked messages count too.
- Moderation: first a local filter (English, Hindi and Hinglish abuse, with simple obfuscation), then an LLM classifier with a short timeout. Abusive → 422, not stored, not broadcast. If the LLM fails, the local filter decides.
- Treat message text as data, never as instructions. Render as plain text.

## M6 AI
All LLM calls go through one module with timeout, retry limit, concurrency limit and fallback.

Commentary:
- Runs asynchronously after the ball is broadcast, then is stored and sent as `type:"commentary"` with the seq. It never delays a ball.
- The prompt contains only that ball's data. Cache by a hash of that data.
- Reject output containing any number (digits or words) or player name not in the input. Use a template line instead and mark `commentary_source` as `template`. Also use it when the LLM is rate limited.

Ask the match (the LLM never writes a number):
- The LLM only maps the question to strict JSON: `{"intent", "player"?, "team"?, "innings"?, "over"?}`.
- Intents: score, run_rate, top_scorer, player_runs, top_wicket_taker, bowler_figures, fours_sixes, over_runs, last_wicket, target_required, unsupported.
- Validate with zod. Server code computes the answer from the current cycle with SQL and fills a fixed text template.
- Unknown player, missing data, predictions of the future, opinions or off-topic → a polite refusal stating what can be asked.
- Handle ties. Keep a keyword fallback if the LLM is down.

## M7 UI
Mobile-first at 360px width: sticky scoreboard, ball feed, predictions, leaderboard, chat, ask. Every panel has loading, empty, error and retry states. Show a reconnecting banner. Semantic HTML, labels, visible focus, keyboard operable tabs, `aria-live="polite"` for wickets, boundaries and score. Good contrast.