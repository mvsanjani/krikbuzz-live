import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { verifyAuthToken } from "./auth/jwt.js";
import { createPool } from "./db/pool.js";
import { runMigrations } from "./db/migrate.js";
import { seedAdmin } from "./db/seed.js";
import { assertDestructiveTestDatabaseSafe } from "./db/testSafety.js";
import {
  acquireLoginAttemptLocks,
  countRecentFailedLoginAttempts
} from "./auth/rateLimit.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) {
  throw new Error(
    "TEST_DATABASE_URL is required for isolated PostgreSQL tests"
  );
}

const jwtSecret = "test-jwt-secret-that-is-long-enough";
const pool = createPool(databaseUrl);
const app = createApp({
  pool,
  jwtSecret,
  clientDirectory: process.cwd() + "/dist/client"
});

beforeAll(async () => {
  await assertDestructiveTestDatabaseSafe(
    pool,
    databaseUrl,
    process.env
  );
  await pool.query(`
    DROP TABLE IF EXISTS
      login_attempts,
      users,
      schema_migrations
    CASCADE
  `);
  await runMigrations(pool);
  await seedAdmin(pool, "admin@example.com", "AdminPassword123");
});

beforeEach(async () => {
  await pool.query("DELETE FROM login_attempts");
  await pool.query("DELETE FROM users WHERE role = 'fan'");
});

afterAll(async () => {
  await pool.end();
});

describe("health and frontend routing", () => {
  it("returns healthy from the real database-backed app", async () => {
    const response = await request(app).get("/api/health");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
  });

  it("returns frontend HTML for a frontend route", async () => {
    const response = await request(app).get("/matches/demo");
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
  });

  it("returns JSON 404 for unknown API routes", async () => {
    const response = await request(app).get("/api/not-a-route");
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "API route not found" });
  });
});

describe("signup", () => {
  it("creates a normalized fan and hashes the password", async () => {
    const response = await request(app)
      .post("/api/auth/signup")
      .send({
        email: "  FAN@Example.COM ",
        password: "FanPassword123",
        name: "Fan One",
        role: "admin"
      });

    expect(response.status).toBe(201);
    expect(response.body.user.role).toBe("fan");
    expect(response.body.user.email).toBe("fan@example.com");
    expect(response.body).not.toHaveProperty("password_hash");

    const stored = await pool.query(
      "SELECT email, password_hash, role FROM users WHERE LOWER(email) = $1",
      ["fan@example.com"]
    );
    expect(stored.rows[0].email).toBe("fan@example.com");
    expect(stored.rows[0].role).toBe("fan");
    expect(stored.rows[0].password_hash).not.toBe("FanPassword123");
  });

  it("rejects duplicate emails case-insensitively", async () => {
    await request(app).post("/api/auth/signup").send({
      email: "duplicate@example.com",
      password: "Password123",
      name: "Duplicate"
    });

    const response = await request(app).post("/api/auth/signup").send({
      email: " DUPLICATE@EXAMPLE.COM ",
      password: "Password456",
      name: "Duplicate Two"
    });

    expect(response.status).toBe(409);
  });

  it("rejects invalid signup input", async () => {
    const response = await request(app).post("/api/auth/signup").send({
      email: "not-an-email",
      password: "short",
      name: ""
    });
    expect(response.status).toBe(400);
  });

  it("rejects signup with missing fields", async () => {
    const response = await request(app).post("/api/auth/signup").send({});

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("Invalid signup input");
    expect(response.body.fields).toHaveProperty("email");
    expect(response.body.fields).toHaveProperty("password");
    expect(response.body.fields).toHaveProperty("name");
  });

  it("returns an email-specific signup validation error", async () => {
    const response = await request(app).post("/api/auth/signup").send({
      email: "not-an-email",
      password: "ValidPassword123",
      name: "Valid Name"
    });

    expect(response.status).toBe(400);
    expect(response.body.fields.email).toBe("Enter a valid email address");
  });

  it("returns a password-specific signup validation error", async () => {
    const response = await request(app).post("/api/auth/signup").send({
      email: "valid@example.com",
      password: "short",
      name: "Valid Name"
    });

    expect(response.status).toBe(400);
    expect(response.body.fields.password).toBe(
      "Password must be between 8 and 128 characters"
    );
  });
});

describe("login", () => {
  it("logs in with normalized credentials and returns a valid JWT", async () => {
    await request(app).post("/api/auth/signup").send({
      email: "login@example.com",
      password: "LoginPassword123",
      name: "Login Fan"
    });

    const response = await request(app).post("/api/auth/login").send({
      email: "  LOGIN@EXAMPLE.COM ",
      password: "LoginPassword123"
    });

    expect(response.status).toBe(200);
    expect(response.body.user.role).toBe("fan");
    expect(typeof response.body.token).toBe("string");

    const identity = verifyAuthToken(jwtSecret, response.body.token);
    expect(identity.role).toBe("fan");
  });

  it("fails unknown email and incorrect password safely", async () => {
    const unknown = await request(app).post("/api/auth/login").send({
      email: "unknown@example.com",
      password: "Password123"
    });
    expect(unknown.status).toBe(401);
    expect(unknown.body).toEqual({ error: "Invalid email or password" });

    await request(app).post("/api/auth/signup").send({
      email: "wrong@example.com",
      password: "CorrectPassword123",
      name: "Wrong Password"
    });

    const incorrect = await request(app).post("/api/auth/login").send({
      email: "wrong@example.com",
      password: "IncorrectPassword123"
    });
    expect(incorrect.status).toBe(401);
    expect(incorrect.body).toEqual({ error: "Invalid email or password" });
  });

  it("rate limits repeated failed logins", async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await request(app).post("/api/auth/login").send({
        email: "limited@example.com",
        password: "WrongPassword123"
      });
      expect(response.status).toBe(401);
    }

    const sixth = await request(app).post("/api/auth/login").send({
      email: "limited@example.com",
      password: "WrongPassword123"
    });
    expect(sixth.status).toBe(429);
  });

  it("serializes same-email requests from different IP addresses", async () => {
    await pool.query("DELETE FROM login_attempts");

    const runAttempt = async (ip: string) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await acquireLoginAttemptLocks(
          client,
          "shared-email@example.com",
          ip
        );
        await client.query(
          `INSERT INTO login_attempts (email, ip, succeeded)
           VALUES ($1, $2, FALSE)`,
          ["shared-email@example.com", ip]
        );
        const count = await countRecentFailedLoginAttempts(
          client,
          "shared-email@example.com",
          ip
        );
        await client.query("COMMIT");
        return count > 5 ? "429" : "401";
      } finally {
        client.release();
      }
    };

    const results = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        runAttempt(`10.0.0.${index + 1}`)
      )
    );

    expect(results.filter((result) => result === "401")).toHaveLength(5);
    expect(results.filter((result) => result === "429")).toHaveLength(1);
  });

  it("serializes different-email requests from the same IP address", async () => {
    await pool.query("DELETE FROM login_attempts");

    const runAttempt = async (email: string) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await acquireLoginAttemptLocks(
          client,
          email,
          "192.0.2.10"
        );
        await client.query(
          `INSERT INTO login_attempts (email, ip, succeeded)
           VALUES ($1, $2, FALSE)`,
          [email, "192.0.2.10"]
        );
        const count = await countRecentFailedLoginAttempts(
          client,
          email,
          "192.0.2.10"
        );
        await client.query("COMMIT");
        return count > 5 ? "429" : "401";
      } finally {
        client.release();
      }
    };

    const results = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        runAttempt(`different-${index + 1}@example.com`)
      )
    );

    expect(results.filter((result) => result === "401")).toHaveLength(5);
    expect(results.filter((result) => result === "429")).toHaveLength(1);
  });

  it("allows requests that share neither email nor IP", async () => {
    await pool.query("DELETE FROM login_attempts");

    const runAttempt = async (email: string, ip: string) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await acquireLoginAttemptLocks(client, email, ip);
        await client.query(
          `INSERT INTO login_attempts (email, ip, succeeded)
           VALUES ($1, $2, FALSE)`,
          [email, ip]
        );
        const count = await countRecentFailedLoginAttempts(
          client,
          email,
          ip
        );
        await client.query("COMMIT");
        return count;
      } finally {
        client.release();
      }
    };

    const results = await Promise.all([
      runAttempt("one@example.com", "198.51.100.1"),
      runAttempt("two@example.com", "198.51.100.2")
    ]);

    expect(results).toEqual([1, 1]);
  });
});

describe("admin and role authorization", () => {
  it("requires a bearer token", async () => {
    const response = await request(app).post("/api/matches/demo/simulate");
    expect(response.status).toBe(401);
  });

  it("rejects invalid bearer tokens", async () => {
    const response = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", "Bearer invalid-token");
    expect(response.status).toBe(401);
  });

  it("rejects fan tokens and accepts admin tokens", async () => {
    await request(app).post("/api/auth/signup").send({
      email: "fan-role@example.com",
      password: "FanPassword123",
      name: "Role Fan"
    });
    const fanLogin = await request(app).post("/api/auth/login").send({
      email: "fan-role@example.com",
      password: "FanPassword123"
    });

    const fanResponse = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${fanLogin.body.token}`);
    expect(fanResponse.status).toBe(403);

    const adminLogin = await request(app).post("/api/auth/login").send({
      email: "admin@example.com",
      password: "AdminPassword123"
    });
    const adminResponse = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${adminLogin.body.token}`);
    expect(adminResponse.status).toBe(204);
  });
});
