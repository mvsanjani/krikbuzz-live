import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { createPool } from "../db/pool.js";
import { runMigrations } from "../db/migrate.js";
import { assertDestructiveTestDatabaseSafe } from "../db/testSafety.js";
import { RealtimeHub } from "./hub.js";
import { attachWebSocketServer } from "./websocket.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required");

const pool = createPool(databaseUrl);
let server: Server;
let port: number;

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

  await pool.query(
    `INSERT INTO deliveries (
       match_id, seq, cycle, innings, over, ball_in_over,
       striker, non_striker, bowler, runs_bat, extras,
       extra_type, wicket
     )
     VALUES ('demo', 1, 1, 1, 1, 1, 'Arjun', 'Kabir', 'Ravi', 1, 0, NULL, FALSE),
            ('demo', 2, 1, 1, 1, 2, 'Kabir', 'Arjun', 'Ravi', 4, 0, NULL, FALSE)`
  );

  const hub = new RealtimeHub();
  server = createServer();
  attachWebSocketServer(server, pool, hub);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  port = (server.address() as { port: number }).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
});

describe("WebSocket replay and live delivery", () => {
  it("replays ordered deliveries and returns no duplicates", async () => {
    const messages: unknown[] = [];
    await new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(
        `ws://127.0.0.1:${port}/ws?matchId=demo&since=0`
      );
      socket.on("message", (data) => {
        messages.push(JSON.parse(data.toString()));
        if (messages.length === 2) {
          socket.close();
          resolve();
        }
      });
      socket.on("error", reject);
    });

    expect(messages).toHaveLength(2);
    expect((messages[0] as { seq: number }).seq).toBe(1);
    expect((messages[1] as { seq: number }).seq).toBe(2);
  });

  it("rejects unknown matches and invalid since", async () => {
    const unknown = await new Promise<number>((resolve) => {
      const socket = new WebSocket(
        `ws://127.0.0.1:${port}/ws?matchId=unknown&since=0`
      );
      socket.on("close", (code) => resolve(code));
    });
    const invalid = await new Promise<number>((resolve) => {
      const socket = new WebSocket(
        `ws://127.0.0.1:${port}/ws?matchId=demo&since=-1`
      );
      socket.on("close", (code) => resolve(code));
    });

    expect(unknown).toBe(1008);
    expect(invalid).toBe(1008);
  });

});
