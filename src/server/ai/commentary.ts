import { createHash } from "node:crypto";
import type { Pool } from "pg";
import type { RealtimeHub } from "../realtime/hub.js";
import { callLlm } from "./llm.js";

export interface CommentaryBall {
  match_id: string;
  seq: number | string;
  striker: string;
  non_striker: string;
  bowler: string;
  runs_bat: number;
  extras: number;
  extra_type: "wide" | "no_ball" | "bye" | "leg_bye" | null;
  wicket: boolean;
}

const numberWord = /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|thousand)\b/i;

export function commentaryHash(ball: CommentaryBall): string {
  return createHash("sha256")
    .update(JSON.stringify(ball))
    .digest("hex");
}

export async function generateCommentary(
  pool: Pool,
  hub: RealtimeHub,
  ball: CommentaryBall
): Promise<void> {
  const hash = commentaryHash(ball);
  const cached = await pool.query(
    "SELECT commentary, commentary_source FROM commentary_cache WHERE ball_hash = $1",
    [hash]
  );

  let commentary: string;
  let source: "llm" | "template";
  if (cached.rowCount === 1) {
    commentary = cached.rows[0].commentary;
    source = cached.rows[0].commentary_source;
  } else {
    const prompt =
      `Write one short cricket commentary line for this delivery only. ` +
      `Striker: ${ball.striker}. Non-striker: ${ball.non_striker}. ` +
      `Bowler: ${ball.bowler}. Runs from bat: ${ball.runs_bat}. ` +
      `Extras: ${ball.extras}. Extra type: ${ball.extra_type ?? "none"}. ` +
      `Wicket: ${ball.wicket}. Do not include any number or any player name.`;
    const result = await callLlm(prompt);
    const forbiddenPlayer = [ball.striker, ball.non_striker, ball.bowler]
      .some((name) => result.text?.toLowerCase().includes(name.toLowerCase()));
    if (
      result.source !== "llm" ||
      !result.text ||
      /[0-9]/.test(result.text) ||
      numberWord.test(result.text) ||
      forbiddenPlayer
    ) {
      commentary = ball.wicket
        ? "A wicket falls and the bowler is rewarded."
        : "The bowler delivers and the field is in action.";
      source = "template";
    } else {
      commentary = result.text;
      source = "llm";
    }
    await pool.query(
      `INSERT INTO commentary_cache (ball_hash, commentary, commentary_source)
       VALUES ($1, $2, $3)
       ON CONFLICT (ball_hash) DO NOTHING`,
      [hash, commentary, source]
    );
  }

  await pool.query(
    `UPDATE deliveries
     SET commentary = $1, commentary_source = $2
     WHERE match_id = $3 AND seq = $4`,
    [commentary, source, ball.match_id, ball.seq]
  );

  hub.broadcast({
    type: "commentary",
    matchId: ball.match_id,
    seq: typeof ball.seq === "string" ? Number(ball.seq) : ball.seq,
    commentary,
    commentarySource: source
  });
}
