import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  console.error(
    "TEST_DATABASE_URL is required. Set it to an isolated PostgreSQL database whose name ends in _test."
  );
  process.exit(1);
}

let testDatabaseName;
try {
  testDatabaseName = decodeURIComponent(
    new URL(testDatabaseUrl).pathname.replace(/^\/+/, "")
  );
} catch {
  console.error(
    "TEST_DATABASE_URL must be a valid PostgreSQL URL for an isolated database."
  );
  process.exit(1);
}

if (!testDatabaseName.endsWith("_test")) {
  console.error(
    "Refusing tests: TEST_DATABASE_URL database name must end in _test."
  );
  process.exit(1);
}

process.env.ALLOW_DESTRUCTIVE_TEST_DB = "true";

const vitestPath = fileURLToPath(
  new URL("../node_modules/vitest/vitest.mjs", import.meta.url)
);
const args = [vitestPath, "run"];
if (process.argv.includes("--watch")) {
  args[1] = "watch";
}

const result = spawnSync(process.execPath, args, {
  stdio: "inherit",
  env: process.env
});

process.exit(result.status ?? 1);
