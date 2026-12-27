import type { PoolClient } from "pg";

export function loginLockKeys(email: string, ip: string): string[] {
  return [
    `login:email:${email}`,
    `login:ip:${ip}`
  ].sort();
}

export async function acquireLoginAttemptLocks(
  client: PoolClient,
  email: string,
  ip: string
): Promise<void> {
  for (const key of loginLockKeys(email, ip)) {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext($1))",
      [key]
    );
  }
}

export async function countRecentFailedLoginAttempts(
  client: PoolClient,
  email: string,
  ip: string
): Promise<number> {
  const result = await client.query(
    `SELECT count(*)::int AS count
     FROM login_attempts
     WHERE succeeded = FALSE
       AND attempted_at >= now() - interval '60 seconds'
       AND (email = $1 OR ip = $2)`,
    [email, ip]
  );
  return result.rows[0].count as number;
}
