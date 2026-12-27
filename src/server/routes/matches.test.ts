import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { createPool } from "../db/pool.js";
import { runMigrations } from "../db/migrate.js";
import { assertDestructiveTestDatabaseSafe } from "../db/testSafety.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) {
  throw new Error("TEST_DATABASE_URL is required");
}

const pool = createPool(databaseUrl);
const app = createApp({
  pool,
  jwtSecret: "12345678901234567890123456789012",
  clientDirectory: process.cwd() + "/dist/client"
});

beforeAll(async () => {
  await assertDestructiveTestDatabaseSafe(pool, databaseUrl, process.env);
  await pool.query(`
    DROP TABLE IF EXISTS
      deliveries,
      matches,
      login_attempts,
      users,
      schema_migrations
    CASCADE
  `);
  await runMigrations(pool);
});

beforeEach(async () => {
  await pool.query("DELETE FROM deliveries");
});

afterAll(async () => {
  await pool.end();
});

describe("public match routes", () => {
  it("lists the demo match", async () => {
    const response = await request(app).get("/api/matches");

    expect(response.status).toBe(200);
    expect(response.body.matches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "demo",
          teamA: "Northern Falcons",
          teamB: "Southern Tigers",
          format: "T20"
        })
      ])
    );
  });

  it("returns the demo scorecard", async () => {
    const response = await request(app).get("/api/matches/demo");

    expect(response.status).toBe(200);
    expect(response.body.match.id).toBe("demo");
    expect(response.body.score).toEqual({
      runs: 0,
      wickets: 0,
      overs: "0.0",
      runRate: 0
    });
  });

  it("returns ascending ball history", async () => {
    await pool.query(
      `INSERT INTO deliveries (
         match_id, seq, cycle, innings, over, ball_in_over,
         striker, non_striker, bowler, runs_bat, extras,
         extra_type, wicket
       )
       VALUES
         ('demo', 1, 1, 1, 1, 1, 'Arjun', 'Kabir', 'Ravi', 1, 0, NULL, FALSE),
         ('demo', 2, 1, 1, 1, 2, 'Kabir', 'Arjun', 'Ravi', 4, 0, NULL, FALSE)`,
      []
    );

    const response = await request(app)
      .get("/api/matches/demo/balls")
      .query({ since: 1 });

    expect(response.status).toBe(200);
    expect(response.body.balls).toHaveLength(1);
    expect(response.body.balls[0].seq).toBe(2);
  });

  it("returns 404 for an unknown match", async () => {
    const match = await request(app).get("/api/matches/unknown");
    const balls = await request(app).get("/api/matches/unknown/balls");

    expect(match.status).toBe(404);
    expect(balls.status).toBe(404);
  });

  it("rejects an invalid since sequence", async () => {
    const response = await request(app)
      .get("/api/matches/demo/balls")
      .query({ since: "-1" });

    expect(response.status).toBe(400);
  });

  it("rejects repeated since query parameters", async () => {
    const response = await request(app)
      .get("/api/matches/demo/balls?since=1&since=2");

    expect(response.status).toBe(400);
  });
});
