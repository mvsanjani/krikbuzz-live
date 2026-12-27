import { z } from "zod";
import type { Pool } from "pg";
import { callLlm } from "./llm.js";
import { scoreDeliveries, type ScoredDelivery } from "../cricket/score.js";

export const askIntentSchema = z.object({
  intent: z.enum([
    "score",
    "run_rate",
    "top_scorer",
    "player_runs",
    "top_wicket_taker",
    "bowler_figures",
    "fours_sixes",
    "over_runs",
    "last_wicket",
    "target_required",
    "unsupported"
  ]),
  player: z.string().optional(),
  team: z.string().optional(),
  innings: z.number().int().min(1).max(2).optional(),
  over: z.number().int().min(1).max(20).optional()
});

export type AskIntent = z.infer<typeof askIntentSchema>;

export function keywordFallback(question: string): AskIntent {
  const text = question.toLowerCase();
  if (text.includes("run rate") || text.includes("run-rate")) {
    return { intent: "run_rate" };
  }
  if (text.includes("top scorer") || text.includes("highest run")) {
    return { intent: "top_scorer" };
  }
  if (text.includes("target")) return { intent: "target_required" };
  if (text.includes("score")) return { intent: "score" };
  return { intent: "unsupported" };
}

export async function mapQuestion(
  question: string,
  environment: NodeJS.ProcessEnv = process.env
): Promise<AskIntent> {
  const result = await callLlm(
    `Convert this cricket question to strict JSON only with this schema:
     {"intent":"score|run_rate|top_scorer|player_runs|top_wicket_taker|bowler_figures|fours_sixes|over_runs|last_wicket|target_required|unsupported","player?":"name","team?":"name","innings?":1,"over?":1}
     Question: ${question}
     Do not add commentary or numbers outside JSON.`,
    environment
  );
  if (!result.text) return keywordFallback(question);
  try {
    const parsed = JSON.parse(result.text);
    const safe = askIntentSchema.safeParse(parsed);
    if (!safe.success) return keywordFallback(question);
    return safe.data;
  } catch {
    return keywordFallback(question);
  }
}

export async function answerAsk(
  pool: Pool,
  matchId: string,
  question: string
): Promise<string> {
  const normalizedQuestion = question.toLowerCase();
  if (
    normalizedQuestion.includes("who will win") ||
    normalizedQuestion.includes("predict") ||
    normalizedQuestion.includes("future") ||
    normalizedQuestion.includes("will win")
  ) {
    return "I can answer score, run rate, top scorer, player runs, wickets, over runs or the target.";
  }
  const match = await pool.query(
    "SELECT cycle, current_innings, target FROM matches WHERE id = $1",
    [matchId]
  );
  if (match.rowCount !== 1) {
    return "This match is not available.";
  }

  const cycle = match.rows[0].cycle as number;
  const deliveries = await pool.query(
    `SELECT runs_bat, extras, extra_type, wicket, striker, bowler,
            innings, over
     FROM deliveries
     WHERE match_id = $1 AND cycle = $2
     ORDER BY seq ASC`,
    [matchId, cycle]
  );
  const rows = deliveries.rows as Array<{
    runs_bat: number;
    extras: number;
    extra_type: "wide" | "no_ball" | "bye" | "leg_bye" | null;
    wicket: boolean;
    striker: string;
    bowler: string;
    innings: number;
    over: number;
  }>;

  const mapped = await mapQuestion(question);
  if (mapped.intent === "unsupported") {
    return "I can answer score, run rate, top scorer, player runs, wickets, over runs or the target.";
  }

  if (mapped.intent === "score") {
    const currentInnings = match.rows[0].current_innings as number;
    const current = rows.filter((row) => row.innings === currentInnings);
    const score = scoreDeliveries(current as ScoredDelivery[]);
    return `The score is ${score.runs} for ${score.wickets} wickets after ${score.overs} overs.`;
  }

  if (mapped.intent === "run_rate") {
    const currentInnings = match.rows[0].current_innings as number;
    const current = rows.filter((row) => row.innings === currentInnings);
    const score = scoreDeliveries(current as ScoredDelivery[]);
    return `The run rate is ${score.runRate.toFixed(2)}.`;
  }

  if (mapped.intent === "top_scorer") {
    const totals = new Map<string, number>();
    for (const row of rows) {
      totals.set(row.striker, (totals.get(row.striker) ?? 0) + row.runs_bat);
    }
    if (totals.size === 0) return "There are no batting statistics yet.";
    const maximum = Math.max(...totals.values());
    const names = [...totals.entries()]
      .filter(([, runs]) => runs === maximum)
      .map(([name]) => name)
      .sort();
    return `The top scorer is ${names.join(" and ")}, with ${maximum} runs.`;
  }

  if (mapped.intent === "player_runs") {
    if (!mapped.player) {
      return "Please name the player for a player-runs question.";
    }
    const player = mapped.player.toLowerCase();
    const matching = rows.filter(
      (row) => row.striker.toLowerCase() === player
    );
    if (matching.length === 0) {
      return "I do not know that player. Ask for a listed batter or the available match statistics.";
    }
    const runs = matching.reduce(
      (sum, row) => sum + row.runs_bat,
      0
    );
    return `${mapped.player} has ${runs} runs.`;
  }

  if (mapped.intent === "target_required") {
    const target = match.rows[0].target as number | null;
    if (target === null) return "The target is not available yet.";
    const currentInnings = match.rows[0].current_innings as number;
    const current = rows.filter((row) => row.innings === currentInnings);
    const score = scoreDeliveries(current as ScoredDelivery[]);
    const required = Math.max(target - score.runs, 0);
    return `The target is ${target}. ${required} runs are required.`;
  }

  if (mapped.intent === "top_wicket_taker") {
    const totals = new Map<string, number>();
    for (const row of rows) {
      if (row.wicket) {
        totals.set(row.bowler, (totals.get(row.bowler) ?? 0) + 1);
      }
    }
    if (totals.size === 0) return "There are no wickets yet.";
    const maximum = Math.max(...totals.values());
    const names = [...totals.entries()]
      .filter(([, wickets]) => wickets === maximum)
      .map(([name]) => name)
      .sort();
    return `The top wicket taker is ${names.join(" and ")}, with ${maximum} wickets.`;
  }

  if (mapped.intent === "over_runs") {
    if (mapped.over === undefined) {
      return "Please specify an over number.";
    }
    const overRows = rows.filter((row) => row.over === mapped.over);
    const runs = overRows.reduce(
      (sum, row) => sum + row.runs_bat + row.extras,
      0
    );
    return `The over has ${runs} runs.`;
  }

  if (mapped.intent === "fours_sixes") {
    const fours = rows.filter((row) => row.runs_bat === 4).length;
    const sixes = rows.filter((row) => row.runs_bat === 6).length;
    return `The match has ${fours} fours and ${sixes} sixes.`;
  }

  if (mapped.intent === "bowler_figures") {
    if (!mapped.player) return "Please name the bowler.";
    const bowler = mapped.player.toLowerCase();
    const matching = rows.filter((row) => row.bowler.toLowerCase() === bowler);
    if (matching.length === 0) {
      return "I do not know that bowler.";
    }
    const wickets = matching.filter((row) => row.wicket).length;
    const runs = matching.reduce(
      (sum, row) => sum + row.runs_bat + row.extras,
      0
    );
    return `${mapped.player} has ${wickets} wickets and conceded ${runs} runs.`;
  }

  if (mapped.intent === "last_wicket") {
    const last = [...rows].reverse().find((row) => row.wicket);
    if (!last) return "There are no wickets yet.";
    return `The last wicket was taken by ${last.bowler}.`;
  }

  return "I can answer score, run rate, top scorer, player runs, wickets, over runs or the target.";
}
