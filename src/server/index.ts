import path from "node:path";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db/pool.js";
import { runMigrations } from "./db/migrate.js";
import { seedAdmin } from "./db/seed.js";
import { DemoSimulator } from "./cricket/simulator.js";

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

  const simulator = new DemoSimulator(pool, "demo");
  await simulator.start();

  const app = createApp({
    pool,
    jwtSecret: config.jwtSecret,
    simulator,
    clientDirectory: path.resolve(process.cwd(), "dist/client")
  });

  const server = app.listen(config.port, config.host, () => {
    console.log(`Server listening on http://${config.host}:${config.port}`);
  });

  const shutdown = async () => {
    server.close(async () => {
      await simulator.stop();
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
