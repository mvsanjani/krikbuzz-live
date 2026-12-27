import type { Pool } from "pg";

export function validateDestructiveTestDatabase(
  databaseUrl: string,
  environment: NodeJS.ProcessEnv = process.env
): void {
  if (environment.ALLOW_DESTRUCTIVE_TEST_DB !== "true") {
    throw new Error(
      "Refusing destructive test database operation: set ALLOW_DESTRUCTIVE_TEST_DB=true"
    );
  }

  let databaseName: string;
  try {
    const parsed = new URL(databaseUrl);
    databaseName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
  } catch {
    throw new Error(
      "Refusing destructive test database operation: TEST_DATABASE_URL is not a valid PostgreSQL URL"
    );
  }

  if (!databaseName.endsWith("_test")) {
    throw new Error(
      "Refusing destructive test database operation: test database name must end in _test"
    );
  }
}

export async function assertDestructiveTestDatabaseSafe(
  pool: Pool,
  databaseUrl: string,
  environment: NodeJS.ProcessEnv = process.env
): Promise<void> {
  validateDestructiveTestDatabase(databaseUrl, environment);

  const result = await pool.query(
    "SELECT current_database()::text AS database_name"
  );
  const connectedName = result.rows[0]?.database_name as string | undefined;
  if (!connectedName || !connectedName.endsWith("_test")) {
    throw new Error(
      "Refusing destructive test database operation: connected database name must end in _test"
    );
  }

  const parsed = new URL(databaseUrl);
  const configuredName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
  if (connectedName !== configuredName) {
    throw new Error(
      "Refusing destructive test database operation: connected database differs from TEST_DATABASE_URL"
    );
  }
}
