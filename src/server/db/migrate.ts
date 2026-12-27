import fs from "node:fs/promises";
import path from "node:path";
import type { Pool } from "pg";

export async function runMigrations(pool: Pool): Promise<number[]> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const candidates = [
    path.resolve(process.cwd(), "dist/server/db/migrations"),
    path.resolve(process.cwd(), "src/server/db/migrations")
  ];
  let migrationDirectory: string | undefined;
  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      migrationDirectory = candidate;
      break;
    } catch {
      // Try the next migration location.
    }
  }
  if (!migrationDirectory) {
    throw new Error("Migration directory was not found");
  }

  const entries = await fs.readdir(migrationDirectory, { withFileTypes: true });
  const migrationNames = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name)
    .sort();

  const applied: number[] = [];

  for (const name of migrationNames) {
    const alreadyApplied = await pool.query(
      "SELECT 1 FROM schema_migrations WHERE name = $1",
      [name]
    );
    if (alreadyApplied.rowCount === 1) {
      continue;
    }

    const sql = await fs.readFile(path.join(migrationDirectory, name), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext('schema-migrations'))"
      );
      const afterLock = await client.query(
        "SELECT 1 FROM schema_migrations WHERE name = $1",
        [name]
      );
      if (afterLock.rowCount === 1) {
        await client.query("COMMIT");
        continue;
      }
      await client.query(sql);
      await client.query(
        "INSERT INTO schema_migrations (name) VALUES ($1)",
        [name]
      );
      await client.query("COMMIT");
      applied.push(Number(name.split("_")[0] ?? 0));
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  return applied;
}
