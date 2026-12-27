import { loadConfig } from "../config.js";
import { createPool } from "./pool.js";
import { runMigrations } from "./migrate.js";

async function main() {
  const config = loadConfig();
  const pool = createPool(config.databaseUrl);
  try {
    await runMigrations(pool);
    console.log("Migrations completed");
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown migration error";
  console.error(`Migration failed: ${message}`);
  process.exit(1);
});
