import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";

export function createLeaderboardRouter(pool: Pool): Router {
  const router = Router();
  router.get("/:id/leaderboard", async (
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

    const result = await pool.query(
      `SELECT u.name, COALESCE(SUM(p.points), 0)::int AS points
       FROM users u
       LEFT JOIN predictions p
         ON p.user_id = u.id
        AND p.match_id = $1
       GROUP BY u.id, u.name
       HAVING COUNT(p.id) > 0
       ORDER BY points DESC, u.name ASC`,
      [request.params.id]
    );

    response.status(200).json({
      leaderboard: result.rows.map((row, index) => ({
        rank: index + 1,
        name: row.name,
        points: row.points
      }))
    });
  });
  return router;
}
