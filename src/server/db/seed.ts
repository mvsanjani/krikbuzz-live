import bcrypt from "bcrypt";
import type { Pool } from "pg";

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function seedAdmin(
  pool: Pool,
  adminEmail: string,
  adminPassword: string
): Promise<void> {
  const email = normalizeEmail(adminEmail);
  const passwordHash = await bcrypt.hash(adminPassword, 12);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const existing = await client.query(
      "SELECT id FROM users WHERE LOWER(email) = $1 FOR UPDATE",
      [email]
    );

    if (existing.rowCount === 1) {
      await client.query(
        `UPDATE users
         SET password_hash = $1,
             name = 'Administrator',
             role = 'admin'
         WHERE id = $2`,
        [passwordHash, existing.rows[0].id]
      );
    } else {
      await client.query(
        `INSERT INTO users (email, password_hash, name, role)
         VALUES ($1, $2, 'Administrator', 'admin')`,
        [email, passwordHash]
      );
    }

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
