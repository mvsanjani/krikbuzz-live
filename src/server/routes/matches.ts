import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { scoreDeliveries, type ScoredDelivery } from "../cricket/score.js";

interface PublicBall {
  matchId: string;
  seq: number;
  cycle: number;
  innings: number;
  over: number;
  ballInOver: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  runsBat: number;
  extras: number;
  extraType: "wide" | "no_ball" | "bye" | "leg_bye" | null;
  wicket: boolean;
  commentary: string | null;
  createdAt: string;
}

function safeSeq(value: unknown): number {
  if (typeof value === "bigint") {
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error("Sequence exceeds JavaScript safe integer range");
    }
    return Number(value);
  }

  if (typeof value === "number") {
    return value;
  }

  if (typeof value === "string") {
    const parsed = BigInt(value);
    if (parsed > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error("Sequence exceeds JavaScript safe integer range");
    }
    return Number(parsed);
  }

  throw new Error("Invalid sequence value");
}

function publicBall(row: Record<string, unknown>): PublicBall {
  return {
    matchId: row.match_id as string,
    seq: safeSeq(row.seq),
    cycle: row.cycle as number,
    innings: row.innings as number,
    over: row.over as number,
    ballInOver: row.ball_in_over as number,
    striker: row.striker as string,
    nonStriker: row.non_striker as string,
    bowler: row.bowler as string,
    runsBat: row.runs_bat as number,
    extras: row.extras as number,
    extraType: row.extra_type as PublicBall["extraType"],
    wicket: row.wicket as boolean,
    commentary: row.commentary as string | null,
    createdAt: (row.created_at as Date).toISOString()
  };
}

export function createMatchesRouter(pool: Pool): Router {
  const router = Router();

  router.get("/", async (_request: Request, response: Response) => {
    const result = await pool.query(
      `SELECT id, name, team_a, team_b, format, status, cycle,
              current_innings, target, updated_at
       FROM matches
       ORDER BY id ASC`
    );
    response.status(200).json({
      matches: result.rows.map((row) => ({
        id: row.id,
        name: row.name,
        teamA: row.team_a,
        teamB: row.team_b,
        format: row.format,
        status: row.status,
        cycle: row.cycle,
        currentInnings: row.current_innings,
        target: row.target
      }))
    });
  });

  router.get("/:id", async (request: Request, response: Response) => {
    const matchResult = await pool.query(
      `SELECT id, name, team_a, team_b, format, status, cycle,
              current_innings, target, innings1_complete, innings2_complete
       FROM matches
       WHERE id = $1`,
      [request.params.id]
    );
    if (matchResult.rowCount !== 1) {
      response.status(404).json({ error: "Match not found" });
      return;
    }

    const match = matchResult.rows[0];
    const ballsResult = await pool.query(
      `SELECT runs_bat, extras, extra_type, wicket
       FROM deliveries
       WHERE match_id = $1
         AND cycle = $2
         AND innings = $3`,
      [match.id, match.cycle, match.current_innings]
    );
    const score = scoreDeliveries(
      ballsResult.rows as ScoredDelivery[]
    );

    response.status(200).json({
      match: {
        id: match.id,
        name: match.name,
        teamA: match.team_a,
        teamB: match.team_b,
        format: match.format,
        status: match.status,
        cycle: match.cycle,
        currentInnings: match.current_innings,
        target: match.target
      },
      score: {
        runs: score.runs,
        wickets: score.wickets,
        overs: score.overs,
        runRate: score.runRate
      }
    });
  });

  router.get("/:id/balls", async (request: Request, response: Response) => {
    const matchResult = await pool.query(
      "SELECT 1 FROM matches WHERE id = $1",
      [request.params.id]
    );
    if (matchResult.rowCount !== 1) {
      response.status(404).json({ error: "Match not found" });
      return;
    }

    if (request.query.since !== undefined &&
        typeof request.query.since !== "string") {
      response.status(400).json({ error: "Invalid since sequence" });
      return;
    }
    const sinceText =
      typeof request.query.since === "string"
        ? request.query.since
        : "0";
    let since: bigint;
    try {
      since = BigInt(sinceText);
      if (since < 0n) {
        throw new Error();
      }
    } catch {
      response.status(400).json({ error: "Invalid since sequence" });
      return;
    }
    if (since > BigInt(Number.MAX_SAFE_INTEGER)) {
      response.status(400).json({ error: "Invalid since sequence" });
      return;
    }

    const result = await pool.query(
      `SELECT *
       FROM deliveries
       WHERE match_id = $1
         AND seq > $2
       ORDER BY seq ASC`,
      [request.params.id, since.toString()]
    );

    response.status(200).json({
      balls: result.rows.map((row) => publicBall(row))
    });
  });

  return router;
}
