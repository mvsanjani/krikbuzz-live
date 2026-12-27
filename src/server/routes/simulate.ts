import { Router } from "express";
import type { Pool } from "pg";
import {
  authenticate,
  requireRole
} from "../middleware/auth.js";
import type { DemoSimulator } from "../cricket/simulator.js";
import { z } from "zod";

export function createSimulateRouter(
  pool: Pool,
  jwtSecret: string,
  simulator?: DemoSimulator
): Router {
  const router = Router();
  const actionSchema = z.object({
    action: z.enum(["start", "stop", "step"])
  });

  router.post(
    "/:id/simulate",
    authenticate(pool, jwtSecret),
    requireRole("admin"),
    async (request, response) => {
      if (request.params.id !== "demo") {
        response.status(404).json({ error: "Match not found" });
        return;
      }

      if (!simulator) {
        // Phase 1 compatibility: authorization is verified, but no
        // cricket simulator is attached in a test-only app.
        response.status(204).end();
        return;
      }

      const parsed = actionSchema.safeParse(request.body);
      if (!parsed.success) {
        response.status(400).json({ error: "Invalid simulator action" });
        return;
      }

      try {
        if (parsed.data.action === "start") {
          const acquired = await simulator.start();
          if (!acquired) {
            response.status(409).json({ error: "Simulator is locked" });
            return;
          }
          response.status(200).json({ status: "started" });
          return;
        }

        if (parsed.data.action === "stop") {
          await simulator.stop();
          response.status(200).json({ status: "stopped" });
          return;
        }

        const ball = await simulator.step();
        response.status(200).json({
          status: "stepped",
          seq: safePublicSequence(ball.seq)
        });
      } catch (error) {
        if (error instanceof Error && error.message.includes("owned")) {
          response.status(409).json({ error: "Simulator is locked" });
          return;
        }
        response.status(500).json({ error: "Simulator operation failed" });
      }
    }
  );

  return router;
}

function safePublicSequence(value: string): number {
  const seq = BigInt(value);
  if (seq > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Sequence exceeds JavaScript safe integer range");
  }
  return Number(seq);
}
