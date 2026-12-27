import { Router } from "express";
import type { Pool } from "pg";
import {
  authenticate,
  requireRole
} from "../middleware/auth.js";

export function createSimulateRouter(
  pool: Pool,
  jwtSecret: string
): Router {
  const router = Router();

  router.post(
    "/:id/simulate",
    authenticate(pool, jwtSecret),
    requireRole("admin"),
    (_request, response) => {
      // Phase 1 verifies authorization only.
      // The actual simulator belongs to a later phase.
      response.status(204).end();
    }
  );

  return router;
}
