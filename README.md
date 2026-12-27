# Krikbuzz Live

Krikbuzz Live is a real-time cricket match centre built as one deployable
TypeScript service. Express serves the REST API, WebSocket endpoint and React
frontend. PostgreSQL stores users, match progress, deliveries, predictions,
chat and AI caches.

## Features

- User signup, login, bcrypt passwords and JWT authentication
- Fan and administrator roles
- Demo T20 match with deterministic two-innings simulation
- Live delivery feed, scorecard, overs and run rate
- WebSocket replay and reconnect recovery
- Match predictions and points leaderboard
- Moderated rolling-window chat
- Server-computed Ask-the-match answers
- AI commentary templates and optional provider integration
- Responsive dark-theme React interface
- Optional Redis pub/sub and PWA shell

## Technology

- Node.js and Express
- TypeScript
- React and Vite
- Tailwind CSS
- PostgreSQL with `pg`
- WebSockets with `ws`
- Zod
- bcrypt
- JSON Web Tokens
- Vitest and Supertest
- Optional ioredis

## Local setup

Requirements:

- Node.js 24 or a compatible Node LTS
- PostgreSQL
- npm

Install dependencies:

```bash
npm install
```

Copy the environment template:

```bash
cp .env.example .env
```

On Windows, create `.env` manually. Never commit `.env`.

Required startup values:

```text
DATABASE_URL=
JWT_SECRET=
ADMIN_EMAIL=
ADMIN_PASSWORD=
PORT=3000
```

Optional AI values:

```text
LLM_API_KEY=
LLM_MODEL=
```

Optional Redis value:

```text
REDIS_URL=
```

Run migrations and start the server:

```bash
npm run db:migrate
npm run db:seed
npm run dev:server
```

Start Vite separately:

```bash
npm run dev
```

Production build:

```bash
npm run build
npm start
```

## Tests

The test database name must end in `_test`.

```bash
TEST_DATABASE_URL="postgresql://postgres:password@127.0.0.1:54329/krikbuzz_test" npm test
```

The test wrapper refuses missing URLs and databases not ending in `_test`.

Other checks:

```bash
npm run typecheck
npm run build
```

## Main API routes

| Method | Route | Authentication |
|---|---|---|
| GET | `/api/health` | Public |
| POST | `/api/auth/signup` | Public |
| POST | `/api/auth/login` | Public |
| GET | `/api/matches` | Public |
| GET | `/api/matches/:id` | Public |
| GET | `/api/matches/:id/balls?since=<seq>` | Public |
| GET | `/api/matches/:id/leaderboard` | Public |
| POST | `/api/matches/:id/predictions` | Bearer token |
| POST | `/api/matches/:id/chat` | Bearer token |
| POST | `/api/matches/:id/ask` | Bearer token |
| POST | `/api/matches/:id/simulate` | Admin bearer token |

WebSocket:

```text
/ws?matchId=demo&since=<seq>
```

## Documentation

- [Architecture](./ARCHITECTURE.md)
- [Walkthrough](./docs/WALKTHROUGH.md)
- [Render Blueprint](./render.yaml)

## Deployment

Render configuration is prepared in `render.yaml`. Deployment requires Render
account access and database provisioning. AI and Redis environment values are
optional. The application uses template fallbacks or PostgreSQL when absent.