import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { Pool } from "pg";
import { verifyAuthToken } from "../auth/jwt.js";

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: "fan" | "admin";
}

export interface AuthenticatedRequest extends Request {
  user: AuthenticatedUser;
}

export function authenticate(pool: Pool, jwtSecret: string): RequestHandler {
  return async (
    request: Request,
    response: Response,
    next: NextFunction
  ): Promise<void> => {
    const authorization = request.header("authorization");
    if (!authorization) {
      response.status(401).json({ error: "Unauthorized" });
      return;
    }

    const [scheme, token] = authorization.split(" ");
    if (scheme?.toLowerCase() !== "bearer" || !token) {
      response.status(401).json({ error: "Unauthorized" });
      return;
    }

    try {
      const identity = verifyAuthToken(jwtSecret, token);
      const result = await pool.query(
        `SELECT id::text AS id, email, name, role
         FROM users
         WHERE id = $1::uuid`,
        [identity.id]
      );

      if (result.rowCount !== 1) {
        response.status(401).json({ error: "Unauthorized" });
        return;
      }

      const user = result.rows[0] as AuthenticatedUser;
      (request as AuthenticatedRequest).user = user;
      next();
    } catch {
      response.status(401).json({ error: "Unauthorized" });
    }
  };
}

export function requireRole(role: "fan" | "admin"): RequestHandler {
  return (
    request: Request,
    response: Response,
    next: NextFunction
  ): void => {
    const user = (request as AuthenticatedRequest).user;
    if (!user || user.role !== role) {
      response.status(403).json({ error: "Forbidden" });
      return;
    }
    next();
  };
}
