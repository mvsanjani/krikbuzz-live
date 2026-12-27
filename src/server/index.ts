import path from "node:path";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db/pool.js";
import { runMigrations } from "./db/migrate.js";
import { seedAdmin } from "./db/seed.js";
import { DemoSimulator } from "./cricket/simulator.js";
import { createServer } from "node:http";
import { RealtimeHub } from "./realtime/hub.js";
import { attachWebSocketServer } from "./realtime/websocket.js";

async function start() {
  const config = loadConfig();
  const pool = createPool(config.databaseUrl);

  try {
    await pool.query("SELECT 1");
    await runMigrations(pool);
    await seedAdmin(pool, config.adminEmail, config.adminPassword);
  } catch (error) {
    await pool.end();
    throw error;
  }

  const hub = new RealtimeHub();
  if (process.env.REDIS_URL?.trim()) {
    await hub.enableRedis(process.env.REDIS_URL.trim());
  }
  const simulator = new DemoSimulator(pool, "demo", hub);
  await simulator.start();

  const app = createApp({
    pool,
    jwtSecret: config.jwtSecret,
    simulator,
    hub,
    clientDirectory: path.resolve(process.cwd(), "dist/client")
  });

  const httpServer = createServer(app);
  attachWebSocketServer(httpServer, pool, hub);
  const server = httpServer.listen(config.port, config.host, () => {
    console.log(`Server listening on http://${config.host}:${config.port}`);
  });

  const shutdown = async () => {
    server.close(async () => {
      await simulator.stop();
      await hub.closeRedis();
      await pool.end();
      process.exit(0);
    });
  };

  process.once("SIGTERM", () => {
    void shutdown();
  });
  process.once("SIGINT", () => {
    void shutdown();
  });
}

start().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown startup error";
  console.error(`Startup failed: ${message}`);
  process.exit(1);
});
