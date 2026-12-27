import { loadConfig } from "../config.js";
import { createPool } from "./pool.js";
import { seedAdmin } from "./seed.js";

async function main() {
  const config = loadConfig();
  const pool = createPool(config.databaseUrl);
  try {
    await seedAdmin(pool, config.adminEmail, config.adminPassword);
    console.log("Admin seed completed");
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown seed error";
  console.error(`Admin seed failed: ${message}`);
  process.exit(1);
});
