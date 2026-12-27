import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { signAuthToken } from "../auth/jwt.js";
import {
  hashPassword,
  normalizeEmail,
  verifyPassword
} from "../auth/password.js";
import {
  acquireLoginAttemptLocks,
  countRecentFailedLoginAttempts
} from "../auth/rateLimit.js";

const signupSchema = z.object({
  email: z.string().trim().min(1).max(320).email(),
  password: z.string().min(8).max(128),
  name: z.string().trim().min(1).max(100)
});

export { signupSchema };

function signupFieldErrors(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = issue.path[0];
    if (typeof field !== "string" || fields[field]) continue;
    if (field === "email") {
      fields.email =
        issue.code === "invalid_format"
          ? "Enter a valid email address"
          : "Email is required";
    } else if (field === "password") {
      fields.password = "Password must be between 8 and 128 characters";
    } else if (field === "name") {
      fields.name = "Name is required";
    }
  }
  return fields;
}

const loginSchema = z.object({
  email: z.string().trim().min(1).max(320).email(),
  password: z.string().min(1).max(128)
});

function publicUser(row: {
  id: string;
  email: string;
  name: string;
  role: "fan" | "admin";
}) {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role
  };
}

export function createAuthRouter(pool: Pool, jwtSecret: string): Router {
  const router = Router();

  router.post("/signup", async (request: Request, response: Response) => {
    const parsed = signupSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({
        error: "Invalid signup input",
        fields: signupFieldErrors(parsed.error)
      });
      return;
    }

    const email = normalizeEmail(parsed.data.email);
    const passwordHash = await hashPassword(parsed.data.password);

    try {
      const result = await pool.query(
        `INSERT INTO users (email, password_hash, name, role)
         VALUES ($1, $2, $3, 'fan')
         RETURNING id::text AS id, email, name, role`,
        [email, passwordHash, parsed.data.name]
      );

      const user = result.rows[0] as {
        id: string;
        email: string;
        name: string;
        role: "fan" | "admin";
      };
      const token = signAuthToken(jwtSecret, {
        id: user.id,
        role: user.role
      });

      response.status(201).json({
        token,
        user: publicUser(user)
      });
    } catch (error: unknown) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "23505"
      ) {
        response.status(409).json({ error: "Email already registered" });
        return;
      }
      throw error;
    }
  });

  router.post("/login", async (request: Request, response: Response) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "Invalid login input" });
      return;
    }

    const email = normalizeEmail(parsed.data.email);
    const ip = request.ip || "unknown";
    const client = await pool.connect();

    try {
      await client.query("BEGIN");
      await acquireLoginAttemptLocks(client, email, ip);

      const recent = await countRecentFailedLoginAttempts(client, email, ip);

      if (recent >= 5) {
        await client.query(
          `INSERT INTO login_attempts (email, ip, succeeded)
           VALUES ($1, $2, FALSE)`,
          [email, ip]
        );
        await client.query("COMMIT");
        response.status(429).json({ error: "Too many login attempts" });
        return;
      }

      const result = await client.query(
        `SELECT id::text AS id, email, name, role, password_hash
         FROM users
         WHERE LOWER(email) = $1`,
        [email]
      );

      let succeeded = false;
      let user:
        | {
            id: string;
            email: string;
            name: string;
            role: "fan" | "admin";
          }
        | undefined;

      if (result.rowCount === 1) {
        const row = result.rows[0] as {
          id: string;
          email: string;
          name: string;
          role: "fan" | "admin";
          password_hash: string;
        };
        if (await verifyPassword(parsed.data.password, row.password_hash)) {
          succeeded = true;
          user = {
            id: row.id,
            email: row.email,
            name: row.name,
            role: row.role
          };
        }
      }

      await client.query(
        `INSERT INTO login_attempts (email, ip, succeeded)
         VALUES ($1, $2, $3)`,
        [email, ip, succeeded]
      );

      await client.query("COMMIT");

      if (!succeeded || !user) {
        response.status(401).json({ error: "Invalid email or password" });
        return;
      }

      const token = signAuthToken(jwtSecret, {
        id: user.id,
        role: user.role
      });

      response.status(200).json({
        token,
        user: publicUser(user)
      });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  });

  return router;
}
