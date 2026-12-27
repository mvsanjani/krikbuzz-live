import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import type { AuthenticatedRequest } from "../middleware/auth.js";

export function createPredictionsRouter(pool: Pool): Router {
  const router = Router();
  const schema = z.object({
    innings: z.number().int().min(1).max(2),
    over: z.number().int().min(1).max(20),
    bucket: z.enum(["0-5", "6-10", "11+"])
  });

  router.post("/:id/predictions", async (
    request: Request,
    response: Response
  ) => {
    const matchId = request.params.id;
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "Invalid prediction input" });
      return;
    }

    const user = (request as AuthenticatedRequest).user;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext($1))",
        [`match-write:${matchId}`]
      );

      const match = await client.query(
        "SELECT cycle, current_innings FROM matches WHERE id = $1",
        [matchId]
      );
      if (match.rowCount !== 1) {
        await client.query("ROLLBACK");
        response.status(404).json({ error: "Match not found" });
        return;
      }

      const { cycle, current_innings: currentInnings } = match.rows[0];
      if (parsed.data.innings !== currentInnings) {
        await client.query("ROLLBACK");
        response.status(400).json({ error: "Prediction is for a future innings" });
        return;
      }

      const started = await client.query(
        `SELECT 1
         FROM deliveries
         WHERE match_id = $1
           AND cycle = $2
           AND innings = $3
           AND over = $4
         LIMIT 1`,
        [matchId, cycle, parsed.data.innings, parsed.data.over]
      );
      if (started.rowCount === 1) {
        await client.query("ROLLBACK");
        response.status(409).json({ error: "Over already started" });
        return;
      }

      const existingOvers = await client.query(
        `SELECT COALESCE(MAX(over), 0)::int AS next_over
         FROM deliveries
         WHERE match_id = $1
           AND cycle = $2
           AND innings = $3`,
        [matchId, cycle, parsed.data.innings]
      );
      const highestStarted = existingOvers.rows[0].next_over as number;
      const nextOver = highestStarted === 0 ? 1 : highestStarted + 1;
      if (parsed.data.over > nextOver) {
        await client.query("ROLLBACK");
        response.status(400).json({ error: "Prediction is too far ahead" });
        return;
      }

      try {
        const inserted = await client.query(
          `INSERT INTO predictions (
             user_id, match_id, cycle, innings, over, bucket
           )
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id, cycle, innings, over, bucket, points, created_at`,
          [user.id, matchId, cycle, parsed.data.innings,
           parsed.data.over, parsed.data.bucket]
        );
        await client.query("COMMIT");
        response.status(201).json({ prediction: inserted.rows[0] });
      } catch (error: unknown) {
        await client.query("ROLLBACK");
        if (
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          error.code === "23505"
        ) {
          response.status(409).json({ error: "Prediction already exists" });
          return;
        }
        throw error;
      }
    } catch (error) {
      throw error;
    } finally {
      client.release();
    }
  });

  return router;
}
