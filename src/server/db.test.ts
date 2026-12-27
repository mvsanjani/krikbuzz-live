import bcrypt from "bcrypt";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool } from "./db/pool.js";
import { runMigrations } from "./db/migrate.js";
import { normalizeEmail, seedAdmin } from "./db/seed.js";
import {
  assertDestructiveTestDatabaseSafe
} from "./db/testSafety.js";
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

const pool = createPool(databaseUrl);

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
});

afterAll(async () => {
  await pool.end();
});

describe("database migrations and admin seed", () => {
  it("runs migrations and tracks them", async () => {
    const firstRun = await runMigrations(pool);
    const secondRun = await runMigrations(pool);

    expect(firstRun).toContain(1);
    expect(secondRun).toEqual([]);

    const users = await pool.query(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'users'"
    );
    expect(
      users.rows.map((row: { column_name: string }) => row.column_name)
    ).toEqual(
      expect.arrayContaining([
        "id",
        "email",
        "password_hash",
        "name",
        "role",
        "created_at"
      ])
    );
  });

  it("seeds the admin safely and repeatedly", async () => {
    await seedAdmin(pool, "  ADMIN@Example.COM ", "AdminPassword123");
    await seedAdmin(pool, "admin@example.com", "AdminPassword456");

    const result = await pool.query(
      `SELECT email, password_hash, role
       FROM users
       WHERE LOWER(email) = $1`,
      [normalizeEmail("ADMIN@Example.COM")]
    );

    expect(result.rowCount).toBe(1);
    expect(result.rows[0].email).toBe("admin@example.com");
    expect(result.rows[0].role).toBe("admin");
    expect(
      await bcrypt.compare("AdminPassword456", result.rows[0].password_hash)
    ).toBe(true);
  });

  it("allows only one concurrent migration attempt to apply a migration", async () => {
    await pool.query(`
      DROP TABLE IF EXISTS
        login_attempts,
        users,
        schema_migrations
      CASCADE
    `);

    const secondPool = createPool(databaseUrl);
    try {
      const results = await Promise.all([
        runMigrations(pool),
        runMigrations(secondPool)
      ]);

      expect(results.flat().filter((value) => value === 1)).toHaveLength(1);

      const rows = await pool.query(
        "SELECT name FROM schema_migrations"
      );
      expect(rows.rows).toEqual(
        expect.arrayContaining([{ name: "001_initial.sql" }])
      );
    } finally {
      await secondPool.end();
    }
  });
});
