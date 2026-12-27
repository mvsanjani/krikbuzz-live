import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { signAuthToken } from "../auth/jwt.js";
import { createPool } from "../db/pool.js";
import { runMigrations } from "../db/migrate.js";
import { seedAdmin } from "../db/seed.js";
import { assertDestructiveTestDatabaseSafe } from "../db/testSafety.js";
import { RealtimeHub } from "../realtime/hub.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required");

const jwtSecret = "12345678901234567890123456789012";
const pool = createPool(databaseUrl);
const hub = new RealtimeHub();
const app = createApp({ pool, jwtSecret, hub });

beforeAll(async () => {
  await assertDestructiveTestDatabaseSafe(pool, databaseUrl, process.env);
  await pool.query(`
    DROP TABLE IF EXISTS
      commentary_cache,
      chat_messages,
      chat_attempts,
      predictions,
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
  await pool.query("DELETE FROM predictions");
  await pool.query("DELETE FROM chat_messages");
  await pool.query("DELETE FROM chat_attempts");
  await pool.query("DELETE FROM deliveries");
  await pool.query("DELETE FROM users WHERE role = 'fan'");
  await pool.query(
    `UPDATE matches
     SET cycle=1,current_innings=1,target=NULL,
         innings1_complete=FALSE,innings2_complete=FALSE,status='live'
     WHERE id='demo'`
  );
});

afterAll(async () => {
  await pool.end();
});

async function signupFan(email = "fan@example.com") {
  const response = await request(app).post("/api/auth/signup").send({
    email,
    password: "Password123",
    name: "Test Fan"
  });
  return response.body.token as string;
}

describe("predictions, chat and ask", () => {
  it("creates and rejects duplicate predictions", async () => {
    const token = await signupFan();
    const headers = { Authorization: `Bearer ${token}` };
    const first = await request(app)
      .post("/api/matches/demo/predictions")
      .set(headers)
      .send({ innings: 1, over: 1, bucket: "6-10" });
    const duplicate = await request(app)
      .post("/api/matches/demo/predictions")
      .set(headers)
      .send({ innings: 1, over: 1, bucket: "11+" });

    expect(first.status).toBe(201);
    expect(duplicate.status).toBe(409);
  });

  it("rejects late predictions after the first delivery", async () => {
    await pool.query(
      `INSERT INTO deliveries (
         match_id,seq,cycle,innings,over,ball_in_over,
         striker,non_striker,bowler,runs_bat,extras,extra_type,wicket
       ) VALUES ('demo',1,1,1,1,1,'Arjun','Kabir','Ravi',1,0,NULL,FALSE)`
    );
    const token = await signupFan();
    const response = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${token}`)
      .send({ innings: 1, over: 1, bucket: "0-5" });

    expect(response.status).toBe(409);
  });

  it("rejects abusive chat and counts the attempt", async () => {
    const token = await signupFan();
    const response = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ text: "you are a chutiya" });

    expect(response.status).toBe(422);
    const attempts = await pool.query(
      "SELECT COUNT(*)::int AS count FROM chat_attempts"
    );
    expect(attempts.rows[0].count).toBe(1);
  });

  it("returns 429 on the sixth chat attempt", async () => {
    const token = await signupFan();
    const headers = { Authorization: `Bearer ${token}` };
    for (let index = 0; index < 5; index += 1) {
      const accepted = await request(app)
        .post("/api/matches/demo/chat")
        .set(headers)
        .send({ text: `message ${index + 1}` });
      expect(accepted.status).toBe(201);
    }
    const sixth = await request(app)
      .post("/api/matches/demo/chat")
      .set(headers)
      .send({ text: "sixth message" });

    expect(sixth.status).toBe(429);
  });

  it("answers a score question from stored data", async () => {
    await pool.query(
      `INSERT INTO deliveries (
         match_id,seq,cycle,innings,over,ball_in_over,
         striker,non_striker,bowler,runs_bat,extras,extra_type,wicket
       ) VALUES ('demo',1,1,1,1,1,'Arjun','Kabir','Ravi',4,0,NULL,FALSE)`
    );
    const token = await signupFan();
    const response = await request(app)
      .post("/api/matches/demo/ask")
      .set("Authorization", `Bearer ${token}`)
      .send({ question: "what is the score" });

    expect(response.status).toBe(200);
    expect(response.body.answer).toContain("4");
  });

  it("refuses who-will-win questions", async () => {
    const token = await signupFan();
    const response = await request(app)
      .post("/api/matches/demo/ask")
      .set("Authorization", `Bearer ${token}`)
      .send({ question: "who will win" });

    expect(response.status).toBe(200);
    expect(response.body.answer).toContain("I can answer");
  });
});
