# Krikbuzz Live Phase 1 Walkthrough

## Purpose

Phase 1 provides the deployable TypeScript application skeleton and M1 authentication foundation:

- Express serves API routes and the built Vite frontend.
- PostgreSQL migrations create and track the users schema.
- Signup and login use Zod, bcrypt, JWT and PostgreSQL login-attempt limits.
- Admin seeding and admin-only route authorization are implemented.
- Cricket, WebSockets, predictions, chat and AI integrations are not implemented.

## Root files

### `package.json`

This declares dependencies and commands.

Important scripts:

- `npm run dev` starts Vite for frontend development.
- `npm run dev:server` starts the Express source in watch mode.
- `npm run typecheck` checks server and client TypeScript.
- `npm test` runs Vitest and Supertest tests.
- `npm run build` creates `dist/client` and `dist/server`.
- `npm start` runs the built server.
- `npm run db:migrate` applies SQL migrations.
- `npm run db:seed` seeds or updates the configured admin account.

### `package-lock.json`

Records the exact npm dependency graph and installed versions.

### `tsconfig.json`

References the server and client TypeScript configurations.

### `tsconfig.server.json`

Typechecks and emits the server to `dist/server`.
It uses strict TypeScript and Node module resolution.

### `tsconfig.client.json`

Typechecks React and browser code.
It includes Vite browser typings so CSS imports are understood.

### `vite.config.ts`

Configures Vite with React and Tailwind.
The production frontend is written to `dist/client`.

### `vitest.config.ts`

Runs TypeScript tests in the Node environment.
Database test files run sequentially and receive a longer timeout because bcrypt hashing is intentionally CPU-intensive.

### `index.html`

Provides the HTML shell that loads the React entry module.

### `.env.example`

Documents startup and future environment variables.

Never create or commit `.env`.

## Environment variables

### Required at Phase 1 startup

- `DATABASE_URL`: PostgreSQL connection URL.
- `JWT_SECRET`: secret used to sign and verify JWTs.
- `ADMIN_EMAIL`: normalized email used for the admin account.
- `ADMIN_PASSWORD`: password used to seed the admin account.
- `PORT`: optional listening port. The local default is `3000`.
- `TEST_DATABASE_URL`: isolated PostgreSQL URL used only by tests.
- `ALLOW_DESTRUCTIVE_TEST_DB`: test-only opt-in; must be exactly `true`.

The application exits if `DATABASE_URL`, `JWT_SECRET`, `ADMIN_EMAIL`, or `ADMIN_PASSWORD` is missing.
It also rejects missing or invalid admin passwords and invalid ports.

`JWT_SECRET` must contain at least 32 UTF-8 bytes.
The startup code does not print or log the secret.

### Future phase variables

- `LLM_API_KEY`: required only when M6 AI is enabled.
- `LLM_MODEL`: required only when M6 AI is enabled.
- `REDIS_URL`: reserved for an explicitly enabled Redis phase.

LLM and Redis variables are not required during Phase 1.

## Server files

### `src/server/config.ts`

Reads and validates startup environment variables.
It converts `PORT` to a valid TCP port and returns the host `0.0.0.0`.

### `src/server/app.ts`

Creates the Express application.

API routes are registered before the frontend fallback:

- API routes handle `/api/*`.
- Unknown `/api/*` routes return JSON 404.
- Static files are served from `dist/client`.
- Frontend routes receive `dist/client/index.html`.

When a PostgreSQL pool is supplied, `GET /api/health` runs `SELECT 1`.
It returns `{"status":"ok"}` with status 200 only when the database is reachable.
Database failures return status 503.

### `src/server/index.ts`

The production entry flow is:

1. Validate required environment variables.
2. Create the PostgreSQL pool.
3. Confirm database connectivity.
4. Run migrations.
5. Seed or update the single admin account.
6. Create the Express app.
7. Listen on the host-provided or local default port.

The server does not begin listening when startup validation, migration or database readiness fails.

### `src/server/db/pool.ts`

Creates the PostgreSQL `pg` connection pool.
It limits pool size and sets connection and idle timeouts.

### `src/server/db/migrate.ts`

Runs SQL migrations transactionally.

Before applying migrations, it opens a PostgreSQL transaction and takes a
transaction-level advisory lock named `schema-migrations`. This means one
application instance executes migrations while other instances wait.
The lock is released automatically when the transaction succeeds or rolls back.
After acquiring the lock, it checks migration tracking again before executing,
so a concurrently waiting instance does not apply the same migration twice.

The `schema_migrations` table records already-applied migration names.
Every migration:

1. Reads a sorted `.sql` file.
2. Starts a transaction.
3. Executes the migration.
4. Records its migration name.
5. Commits.

If a migration fails, the transaction rolls back and the migration is not marked applied.

The runner first checks `dist/server/db/migrations` and then `src/server/db/migrations`.

### `src/server/db/migrate-cli.ts`

Provides `npm run db:migrate`.

It validates configuration, creates the pool, runs migrations and closes the pool.

### `src/server/db/migrations/001_initial.sql`

Creates:

- `pgcrypto`, used for UUID generation.
- `users`.
- A unique lowercase email index.
- `login_attempts`.

The users table stores normalized lowercase email addresses.
It has no separate case-sensitive email unique constraint.

The lowercase unique index is:

```sql
CREATE UNIQUE INDEX users_email_lookup_index
  ON users (LOWER(email));
```

`login_attempts` records failed and successful login attempts for the M1 rolling login limit.

### `src/server/db/seed.ts`

Normalizes the admin email and hashes the admin password with bcrypt.

The seed transaction:

1. Finds an existing user by lowercase email.
2. Updates that account to the admin role and replaces its password hash.
3. Inserts an administrator account if no matching account exists.

It is safe to run repeatedly.

### `src/server/db/seed-cli.ts`

Provides `npm run db:seed`.

It does not print the password or password hash.

## Authentication files

### `src/server/auth/password.ts`

Trims are not performed for passwords.

Email normalization:

```text
email.trim().toLowerCase()
```

Password hashes use bcrypt with 12 rounds.
Password verification uses bcrypt comparison.

### `src/server/auth/jwt.ts`

Signs JWTs with the configured secret.

A token contains:

- `sub`: user UUID.
- `role`: `fan` or `admin`.
- A 24-hour proposed expiry.

JWT verification rejects invalid signatures and malformed payload identities.

### `src/server/middleware/auth.ts`

Reads the `Authorization: Bearer <token>` header.

Missing or malformed bearer tokens return 401.
Invalid signatures and unknown users also return 401.

The middleware:

1. Verifies the JWT.
2. Loads the current user from PostgreSQL.
3. Uses the database role, not a client-supplied role.

`requireRole("admin")` returns 403 for an authenticated user with a different role.

### `src/server/routes/auth.ts`

Defines:

- `POST /api/auth/signup`
- `POST /api/auth/login`

Signup:

1. Validates email, password and name with Zod.
2. Trims and lowercases the email.
3. Requires a password from 8 through 128 characters.
4. Ignores a client-provided role.
5. Hashes the password with bcrypt.
6. Inserts the user as `fan`.
7. Returns 201 with a JWT and public user fields.

Duplicate lowercase emails return 409.

Login:

1. Validates and normalizes input.
2. Acquires both email and IP transaction advisory locks in sorted key order.
3. Counts failed attempts sharing the normalized email or IP in the rolling 60-second window.
4. Records the current attempt.
5. Returns 429 when five or more failed attempts are already present.
6. Verifies the bcrypt hash.
7. Returns a generic 401 for unknown email or incorrect password.
8. Returns 200 with a JWT and public user fields for valid credentials.

Using two locks prevents concurrent requests from different IP addresses from
bypassing a limit on the same email, while also preventing different email
addresses from bypassing a limit on the same IP.

No password hash is returned.

### `src/server/routes/simulate.ts`

Registers the contract route:

```text
POST /api/matches/:id/simulate
```

It applies authentication and admin role middleware.
The actual cricket simulator is intentionally not implemented.
This route verifies only the Phase 1 admin authorization boundary.
An authenticated admin passes the boundary and receives 204.
This does not start, stop or complete a simulation and does not contain
production cricket or simulator behavior. Actual simulation implementation
belongs to Phase 2.

## Frontend files

### `src/client/main.tsx`

Mounts the React application into the `#root` element.

### `src/client/App.tsx`

Provides the minimum React screen required to verify setup.

### `src/client/index.css`

Imports Tailwind CSS.

## Test files

### `src/server/app.test.ts`

Tests the basic Express app health response.

### `src/server/db.test.ts`

Uses an isolated PostgreSQL database.

Tests:

- Migration execution.
- Migration tracking.
- Re-running migrations.
- Idempotent admin seeding.
- Password updates during admin reseeding.
- Concurrent migration attempts.
- Same-email/different-IP login locking.
- Same-IP/different-email login locking.
- Requests sharing neither email nor IP.

The test database is never the production database.

Before any destructive test SQL, the test setup verifies:

- `TEST_DATABASE_URL` is set.
- `ALLOW_DESTRUCTIVE_TEST_DB=true` is set.
- The configured database name ends in `_test`.
- PostgreSQL reports that the connected database has the same `_test` name.

`scripts/run-tests.mjs` sets the explicit opt-in automatically and refuses
database URLs whose database name does not end in `_test`. It never falls back
to `DATABASE_URL`.

### `src/server/auth.test.ts`

Uses the real Express app and PostgreSQL database.

Tests health, frontend fallback, API 404, signup, duplicate email, normalized email, password hashing, login, JWT, login limits and role authorization.

## Production build and startup

Build:

```text
npm run build
```

The build:

1. Typechecks server and client.
2. Builds the frontend into `dist/client`.
3. Compiles server TypeScript into `dist/server`.
4. Copies SQL migrations into `dist/server/db/migrations`.

Start:

```text
npm start
```

Set `PORT`, `DATABASE_URL`, `JWT_SECRET`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` before startup.

## Hosting recommendation

For this project, Render is the recommended initial host because it supports an Express web service and fully managed PostgreSQL on one platform, and it explicitly supports inbound WebSockets.

Official documentation:

- Render Web Services: https://render.com/docs/web-services
- Render PostgreSQL: https://render.com/docs/postgresql-creating-connecting
- Render WebSockets: https://render.com/docs/websocket
- Render health checks: https://render.com/docs/health-checks
- Render environment variables: https://render.com/docs/environment-variables
- Render pricing: https://render.com/pricing
- Render free-plan limits: https://render.com/docs/free

Current verified limitations:

- The Render free web service spins down after 15 minutes of inactivity and can take about one minute to restart.
- Free web services and free PostgreSQL databases are not appropriate for production.
- Render currently publishes a $7/month web-service compute plan with 512 MB RAM and a $25/month 1 CPU/2 GB plan.
- Render currently publishes PostgreSQL plans beginning with a $6/month 256 MB instance.
- Free PostgreSQL databases expire after 30 days.
- The application needs a paid always-on web-service plan and a paid PostgreSQL plan for reliable final deployment.
- Paid service and database prices can change; confirm the dashboard before purchasing.

### Repository setup on Render

Create a Render Web Service linked to this repository.

Use:

```text
Build command: npm ci && npm run build
Start command: npm start
Health check path: /api/health
```

Set the application to bind to Render's `PORT` value.
The server listens on `0.0.0.0`.

Configure environment variables:

```text
DATABASE_URL=<Render PostgreSQL internal connection URL>
JWT_SECRET=<generated secret>
ADMIN_EMAIL=<normalized admin email>
ADMIN_PASSWORD=<strong admin password>
PORT=<Render-provided port>
```

Do not configure `LLM_API_KEY`, `LLM_MODEL`, or `REDIS_URL` during Phase 1.

### PostgreSQL provisioning

1. Create a Render PostgreSQL database in the same region as the web service.
2. Prefer the internal connection URL for service-to-database traffic.
3. Set it as `DATABASE_URL`.
4. Deploy the web service.

Startup runs migrations and admin seeding automatically.

Migrations can also be run manually:

```text
npm run db:migrate
```

The admin account can be seeded manually:

```text
npm run db:seed
```

### Deployment verification

After Render reports a successful deploy:

```text
curl https://YOUR-ACTUAL-DOMAIN/api/health
curl https://YOUR-ACTUAL-DOMAIN/matches/demo
curl https://YOUR-ACTUAL-DOMAIN/api/not-a-route
```

Expected results:

- Health: HTTP 200 and `{"status":"ok"}`
- Frontend route: HTTP 200 HTML
- Unknown API route: HTTP 404 JSON

Deployment has not been performed unless a real URL and live response are verified.

## Test commands

Run typechecking:

```text
npm run typecheck
```

Run the PostgreSQL-backed test suite:

```text
TEST_DATABASE_URL="postgresql://postgres:testpass@127.0.0.1:54329/krikbuzz_test" npm test
```

Run a production build:

```text
npm run build
```

Run the built server:

```text
npm start
```
