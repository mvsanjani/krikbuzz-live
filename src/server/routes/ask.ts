import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { answerAsk } from "../ai/ask.js";

export function createAskRouter(pool: Pool): Router {
  const router = Router();
  const schema = z.object({
    question: z.string().trim().min(1).max(500)
  });

  router.post("/:id/ask", async (
    request: Request,
    response: Response
  ) => {
    const match = await pool.query(
      "SELECT 1 FROM matches WHERE id = $1",
      [request.params.id]
    );
    if (match.rowCount !== 1) {
      response.status(404).json({ error: "Match not found" });
      return;
    }

    const parsed = schema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "Invalid question" });
      return;
    }

    const answer = await answerAsk(
      pool,
      String(request.params.id),
      parsed.data.question
    );
    response.status(200).json({ answer });
  });

  return router;
}
