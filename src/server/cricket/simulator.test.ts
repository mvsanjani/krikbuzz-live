import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPool } from "../db/pool.js";
import { runMigrations } from "../db/migrate.js";
import { assertDestructiveTestDatabaseSafe } from "../db/testSafety.js";
import { generateDelivery } from "./seededRandom.js";
import { DemoSimulator } from "./simulator.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) {
  throw new Error("TEST_DATABASE_URL is required");
}

const pool = createPool(databaseUrl);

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
});

afterAll(async () => {
  await pool.end();
});

describe("demo simulator", () => {
  it("persists sequences across restart", async () => {
    const first = new DemoSimulator(pool, "demo");
    await first.start();
    const firstBall = await first.step();
    await first.stop();

    const restarted = new DemoSimulator(pool, "demo");
    await restarted.start();
    const secondBall = await restarted.step();
    await restarted.stop();

    expect(BigInt(secondBall.seq)).toBe(BigInt(firstBall.seq) + 1n);
  });

  it("allows only one simulator writer for the demo match", async () => {
    const first = new DemoSimulator(pool, "demo");
    const second = new DemoSimulator(pool, "demo");

    expect(await first.start()).toBe(true);
    expect(await second.start()).toBe(false);

    await first.stop();
  });

  it("produces identical replay deliveries across cycles", () => {
    const cycleOne = Array.from({ length: 12 }, (_, index) =>
      generateDelivery("demo", 1, index, 0)
    );
    const replayCycle = Array.from({ length: 12 }, (_, index) =>
      generateDelivery("demo", 2, index, 0)
    );

    expect(replayCycle).toEqual(cycleOne);
  });

  it("uses a fixed seed, match ID and delivery index", () => {
    const first = generateDelivery("demo", 1, 7, 0);
    const replay = generateDelivery("demo", 1, 7, 0);
    const another = generateDelivery("demo", 1, 8, 0);

    expect(replay).toEqual(first);
    expect(another).not.toEqual(first);
  });

  it("keeps sequence values increasing across an actual cycle transition", async () => {
    const simulator = new DemoSimulator(pool, "demo");
    await simulator.start();

    let maxCycle = 1;
    let previousSeq = 0n;
    for (let attempt = 0; attempt < 500; attempt += 1) {
      const ball = await simulator.step();
      const seq = BigInt(ball.seq);
      expect(seq).toBeGreaterThan(previousSeq);
      previousSeq = seq;
      maxCycle = Math.max(maxCycle, ball.cycle);
      if (ball.cycle > 1) {
        break;
      }
    }

    await simulator.stop();
    expect(maxCycle).toBeGreaterThan(1);

    const result = await pool.query(
      `SELECT seq, cycle
       FROM deliveries
       WHERE match_id = 'demo'
       ORDER BY seq ASC`
    );
    const seqs = result.rows.map((row) => BigInt(row.seq));
    for (let index = 1; index < seqs.length; index += 1) {
      const current = seqs[index];
      const previous = seqs[index - 1];
      expect(current).toBeDefined();
      expect(previous).toBeDefined();
      if (current !== undefined && previous !== undefined) {
        expect(current).toBe(previous + 1n);
      }
    }
  });
});
