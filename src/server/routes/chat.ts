import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import type { AuthenticatedRequest } from "../middleware/auth.js";
import { isLocallyAbusive } from "../ai/moderation.js";
import type { RealtimeHub } from "../realtime/hub.js";

export function createChatRouter(
  pool: Pool,
  hub?: RealtimeHub
): Router {
  const router = Router();
  const schema = z.object({
    text: z.string().trim().min(1).max(500)
  });

  router.post("/:id/chat", async (
    request: Request,
    response: Response
  ) => {
    const matchId = request.params.id;
    const match = await pool.query(
      "SELECT 1 FROM matches WHERE id = $1",
      [matchId]
    );
    if (match.rowCount !== 1) {
      response.status(404).json({ error: "Match not found" });
      return;
    }

    const parsed = schema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "Invalid chat input" });
      return;
    }

    const user = (request as AuthenticatedRequest).user;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext($1))",
        [`chat:${matchId}:${user.id}`]
      );

      await client.query(
        `INSERT INTO chat_attempts (match_id, user_id, attempted_at)
         VALUES ($1, $2, now())`,
        [matchId, user.id]
      );

      const count = await client.query(
        `SELECT COUNT(*)::int AS count
         FROM chat_attempts
         WHERE match_id = $1
           AND user_id = $2
           AND attempted_at >= now() - interval '10 seconds'`,
        [matchId, user.id]
      );
      if ((count.rows[0].count as number) > 5) {
        await client.query("COMMIT");
        response.status(429).json({ error: "Too many chat attempts" });
        return;
      }

      if (isLocallyAbusive(parsed.data.text)) {
        await client.query("COMMIT");
        response.status(422).json({ error: "Abusive message" });
        return;
      }

      const inserted = await client.query(
        `INSERT INTO chat_messages (match_id, user_id, text)
         VALUES ($1, $2, $3)
         RETURNING id, created_at`,
        [matchId, user.id, parsed.data.text]
      );
      await client.query("COMMIT");

      const message = {
        type: "chat" as const,
        matchId: String(matchId),
        id: inserted.rows[0].id as string,
        user: { id: user.id, name: user.name },
        text: parsed.data.text,
        createdAt: inserted.rows[0].created_at.toISOString()
      };
      hub?.broadcast(message);
      response.status(201).json({ message });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  });

  return router;
}
