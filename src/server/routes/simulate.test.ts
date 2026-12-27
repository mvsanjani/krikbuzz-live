import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { signAuthToken } from "../auth/jwt.js";
import { createApp } from "../app.js";
import { DemoSimulator } from "../cricket/simulator.js";
import { createPool } from "../db/pool.js";
import { runMigrations } from "../db/migrate.js";
import { seedAdmin } from "../db/seed.js";
import { assertDestructiveTestDatabaseSafe } from "../db/testSafety.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) {
  throw new Error("TEST_DATABASE_URL is required");
}

const jwtSecret = "12345678901234567890123456789012";
const pool = createPool(databaseUrl);
const simulator = new DemoSimulator(pool, "demo");
const app = createApp({
  pool,
  jwtSecret,
  simulator,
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
  await seedAdmin(pool, "admin@example.com", "AdminPassword123");
});

beforeEach(async () => {
  await simulator.stop();
  await pool.query("DELETE FROM deliveries");
  await pool.query(
    `UPDATE matches
     SET cycle = 1,
         current_innings = 1,
         target = NULL,
         innings1_complete = FALSE,
         innings2_complete = FALSE,
         status = 'live'
     WHERE id = 'demo'`
  );
  await pool.query("DELETE FROM users WHERE role = 'fan'");
});

afterAll(async () => {
  await simulator.stop();
  await pool.end();
});

describe("admin simulator controls", () => {
  it("starts and stops the simulator for an admin", async () => {
    const admin = await pool.query(
      "SELECT id::text AS id FROM users WHERE LOWER(email) = 'admin@example.com'"
    );
    const token = signAuthToken(jwtSecret, {
      id: admin.rows[0].id as string,
      role: "admin"
    });
    const headers = { Authorization: `Bearer ${token}` };

    const start = await request(app)
      .post("/api/matches/demo/simulate")
      .set(headers)
      .send({ action: "start" });
    expect(start.status).toBe(200);
    expect(start.body).toEqual({ status: "started" });

    const stop = await request(app)
      .post("/api/matches/demo/simulate")
      .set(headers)
      .send({ action: "stop" });
    expect(stop.status).toBe(200);
    expect(stop.body).toEqual({ status: "stopped" });
  });

  it("steps once and returns the inserted sequence", async () => {
    const admin = await pool.query(
      "SELECT id::text AS id FROM users WHERE LOWER(email) = 'admin@example.com'"
    );
    const token = signAuthToken(jwtSecret, {
      id: admin.rows[0].id as string,
      role: "admin"
    });

    const response = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${token}`)
      .send({ action: "step" });

    expect(response.status).toBe(200);
    expect(response.body.status).toBe("stepped");
    expect(response.body.seq).toBe(1);
  });

  it("rejects invalid actions and unknown matches", async () => {
    const admin = await pool.query(
      "SELECT id::text AS id FROM users WHERE LOWER(email) = 'admin@example.com'"
    );
    const token = signAuthToken(jwtSecret, {
      id: admin.rows[0].id as string,
      role: "admin"
    });
    const headers = { Authorization: `Bearer ${token}` };

    const invalid = await request(app)
      .post("/api/matches/demo/simulate")
      .set(headers)
      .send({ action: "invalid" });
    expect(invalid.status).toBe(400);

    const unknown = await request(app)
      .post("/api/matches/unknown/simulate")
      .set(headers)
      .send({ action: "step" });
    expect(unknown.status).toBe(404);
  });
});
