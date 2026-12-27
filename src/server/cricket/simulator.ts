import type { Pool, PoolClient } from "pg";
import {
  inningsCompleted,
  replayInnings,
  TEAM_A_PLAYERS,
  TEAM_B_PLAYERS,
  type ReplayDelivery
} from "./rules.js";
import { generateDelivery } from "./seededRandom.js";
import { scoreDeliveries } from "./score.js";
import type { RealtimeHub } from "../realtime/hub.js";
import { generateCommentary } from "../ai/commentary.js";

export interface DeliveryRow extends ReplayDelivery {
  match_id: string;
  seq: string;
  cycle: number;
  commentary: string | null;
  created_at: Date;
}

export interface MatchRow {
  id: string;
  name: string;
  team_a: string;
  team_b: string;
  format: string;
  status: "live" | "stopped" | "completed";
  cycle: number;
  current_innings: 1 | 2;
  target: number | null;
  innings1_complete: boolean;
  innings2_complete: boolean;
}

export type SimulatorStatus =
  | "started"
  | "stopped"
  | "stepped";

export class DemoSimulator {
  private interval: NodeJS.Timeout | null = null;
  private activeStep: Promise<DeliveryRow> | null = null;
  private sessionClient: PoolClient | null = null;
  private holdingWriterLock = false;
  private stopped = true;

  constructor(
    private readonly pool: Pool,
    private readonly matchId = "demo",
    private readonly hub?: RealtimeHub
  ) {}

  async start(): Promise<boolean> {
    if (this.interval) {
      return true;
    }

    if (!this.sessionClient) {
      this.sessionClient = await this.pool.connect();
    }

    this.sessionClient.once("error", () => {
      if (this.interval) {
        clearInterval(this.interval);
        this.interval = null;
      }
      void this.releaseSessionLock();
    });

    if (!this.holdingWriterLock) {
      const result = await this.sessionClient.query(
        "SELECT pg_try_advisory_lock(hashtext($1)) AS acquired",
        [`simulator:${this.matchId}`]
      );
      this.holdingWriterLock = result.rows[0]?.acquired === true;
    }

    if (!this.holdingWriterLock) {
      this.sessionClient?.release();
      this.sessionClient = null;
      return false;
    }

    this.stopped = false;
    await this.pool.query(
      `UPDATE matches
       SET status = 'live', updated_at = now()
       WHERE id = $1
         AND status <> 'completed'`,
      [this.matchId]
    );
    this.interval = setInterval(() => {
      void this.step().catch(() => {
        // A failed ball insert is left for the next interval and restart recovery.
      });
    }, 2_000);
    return true;
  }

  async stop(): Promise<void> {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
    this.stopped = true;
    const inFlightStep = this.activeStep;
    if (inFlightStep) {
      try {
        await inFlightStep;
      } catch {
        // A failed in-flight step is already rolled back.
      }
    }
    try {
      await this.pool.query(
        `UPDATE matches
         SET status = 'stopped', updated_at = now()
         WHERE id = $1
           AND status <> 'completed'`,
        [this.matchId]
      );
    } finally {
      await this.releaseSessionLock();
    }
  }

  async step(): Promise<DeliveryRow> {
    if (this.activeStep) {
      await this.activeStep;
    }

    if (!this.holdingWriterLock && !this.sessionClient) {
      const acquired = await this.trySessionLockForStep();
      if (!acquired) {
        throw new SimulatorLockedError();
      }
    } else if (!this.holdingWriterLock) {
      throw new SimulatorLockedError();
    }

    const operation = this.insertNextDelivery();
    this.activeStep = operation;
    try {
      return await operation;
    } finally {
      if (this.activeStep === operation) {
        this.activeStep = null;
      }
      if (!this.interval) {
        await this.releaseSessionLock();
      }
    }
  }

  isStopped(): boolean {
    return this.stopped;
  }

  private async trySessionLockForStep(): Promise<boolean> {
    this.sessionClient = await this.pool.connect();
    const result = await this.sessionClient.query(
      "SELECT pg_try_advisory_lock(hashtext($1)) AS acquired",
      [`simulator:${this.matchId}`]
    );
    this.holdingWriterLock = result.rows[0]?.acquired === true;
    if (!this.holdingWriterLock) {
      this.sessionClient.release();
      this.sessionClient = null;
    }
    return this.holdingWriterLock;
  }

  private async releaseSessionLock(): Promise<void> {
    if (this.sessionClient && this.holdingWriterLock) {
      try {
        await this.sessionClient.query(
          "SELECT pg_advisory_unlock(hashtext($1))",
          [`simulator:${this.matchId}`]
        );
      } catch {
        // A lost connection releases session advisory locks automatically.
      }
    }
    this.holdingWriterLock = false;
    this.sessionClient?.release();
    this.sessionClient = null;
  }

  private async insertNextDelivery(): Promise<DeliveryRow> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext($1))",
        [`match-write:${this.matchId}`]
      );

      const matchResult = await client.query(
        "SELECT * FROM matches WHERE id = $1 FOR UPDATE",
        [this.matchId]
      );
      if (matchResult.rowCount !== 1) {
        throw new MatchNotFoundError();
      }
      const match = matchResult.rows[0] as MatchRow;

      let cycle = match.cycle;
      let innings: 1 | 2 = match.current_innings;

      const currentDeliveries = await this.loadDeliveries(client, cycle);
      const inningsOne = currentDeliveries.filter((item) => item.innings === 1);
      const inningsOneScore = scoreDeliveries(inningsOne);
      const inningsOneComplete =
        inningsCompleted(inningsOne) && inningsOne.length > 0;

      let target = inningsOneComplete
        ? inningsOneScore.runs + 1
        : null;

      if (inningsOneComplete) {
        const inningsTwo = currentDeliveries.filter((item) => item.innings === 2);
        const inningsTwoComplete =
          inningsTwo.length > 0 &&
          inningsCompleted(inningsTwo, target);

        if (inningsTwoComplete) {
          cycle += 1;
          innings = 1;
          target = null;
          await client.query(
            `UPDATE matches
             SET cycle = $1,
                 current_innings = 1,
                 target = NULL,
                 innings1_complete = FALSE,
                 innings2_complete = FALSE,
                 status = 'live',
                 updated_at = now()
             WHERE id = $2`,
            [cycle, this.matchId]
          );
        } else {
          innings = 2;
          await client.query(
            `UPDATE matches
             SET current_innings = 2,
                 target = $1,
                 innings1_complete = TRUE,
                 innings2_complete = FALSE,
                 updated_at = now()
             WHERE id = $2`,
            [target, this.matchId]
          );
        }
      }

      const cycleDeliveries =
        cycle === match.cycle
          ? currentDeliveries
          : await this.loadDeliveries(client, cycle);

      if (innings === 2 && target === null) {
        const inningsOneForTarget = cycleDeliveries
          .filter((item) => item.innings === 1);
        target = scoreDeliveries(inningsOneForTarget).runs + 1;
      }

      const inningsDeliveries = cycleDeliveries.filter(
        (item) => item.innings === innings
      );
      const replay = replayInnings(
        inningsDeliveries,
        innings,
        innings === 2 ? target : null
      );

      if (
        innings === 1 &&
        inningsCompleted(
          cycleDeliveries.filter((item) => item.innings === 1)
        )
      ) {
        throw new MatchNotFoundError();
      }

      if (
        innings === 2 &&
        inningsCompleted(
          cycleDeliveries.filter((item) => item.innings === 2),
          target
        )
      ) {
        throw new MatchNotFoundError();
      }

      const deliveryIndex =
        cycleDeliveries.filter((item) => item.cycle === cycle).length;
      const generated = generateDelivery(
        this.matchId,
        cycle,
        deliveryIndex,
        replay.wickets
      );

      const seqResult = await client.query(
        `SELECT seq
         FROM deliveries
         WHERE match_id = $1
         ORDER BY seq DESC
         LIMIT 1`,
        [this.matchId]
      );
      const currentMax =
        seqResult.rowCount === 1
          ? BigInt(seqResult.rows[0].seq as string)
          : 0n;
      const nextSeq = (currentMax + 1n).toString();

      const inserted = await client.query(
        `INSERT INTO deliveries (
           match_id,
           seq,
           cycle,
           innings,
           over,
           ball_in_over,
           striker,
           non_striker,
           bowler,
           runs_bat,
           extras,
           extra_type,
           wicket,
           commentary,
           created_at
         )
         VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9,
           $10, $11, $12, $13, NULL, now()
         )
         RETURNING *`,
        [
          this.matchId,
          nextSeq,
          cycle,
          innings,
          replay.over,
          replay.ballInOver,
          replay.striker,
          replay.nonStriker,
          replay.bowler,
          generated.runs_bat,
          generated.extras,
          generated.extra_type,
          generated.wicket
        ]
      );

      const ball = inserted.rows[0] as DeliveryRow;
      await this.updateProgressAfterDelivery(client, cycle);
      await client.query("COMMIT");
      if (this.hub) {
        const seq = BigInt(ball.seq);
        if (seq > BigInt(Number.MAX_SAFE_INTEGER)) {
          throw new Error("Sequence exceeds JavaScript safe integer range");
        }
        this.hub.broadcast({
          type: "ball",
          matchId: ball.match_id,
          seq: Number(seq),
          cycle: ball.cycle,
          innings: ball.innings,
          over: ball.over,
          ballInOver: ball.ball_in_over,
          striker: ball.striker,
          nonStriker: ball.non_striker,
          bowler: ball.bowler,
          runsBat: ball.runs_bat,
          extras: ball.extras,
          extraType: ball.extra_type,
          wicket: ball.wicket,
          commentary: null,
          commentarySource: null,
          createdAt: ball.created_at.toISOString()
        });
        void generateCommentary(this.pool, this.hub, {
          match_id: ball.match_id,
          seq: ball.seq,
          striker: ball.striker,
          non_striker: ball.non_striker,
          bowler: ball.bowler,
          runs_bat: ball.runs_bat,
          extras: ball.extras,
          extra_type: ball.extra_type,
          wicket: ball.wicket
        }).catch(() => {
          // Commentary failure never delays or replaces the persisted ball.
        });
      }
      return ball;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async loadDeliveries(
    client: PoolClient,
    cycle: number
  ): Promise<DeliveryRow[]> {
    const result = await client.query(
      `SELECT *
       FROM deliveries
       WHERE match_id = $1
         AND cycle = $2
       ORDER BY seq ASC`,
      [this.matchId, cycle]
    );
    return result.rows as DeliveryRow[];
  }

  private async updateProgressAfterDelivery(
    client: PoolClient,
    cycle: number
  ): Promise<void> {
    const deliveries = await this.loadDeliveries(client, cycle);
    const inningsOne = deliveries.filter((item) => item.innings === 1);
    const inningsOneScore = scoreDeliveries(inningsOne);
    const inningsOneComplete =
      inningsOne.length > 0 && inningsCompleted(inningsOne);

    if (inningsOneComplete) {
      const target = inningsOneScore.runs + 1;
      const inningsTwo = deliveries.filter((item) => item.innings === 2);
      const inningsTwoComplete =
        inningsTwo.length > 0 &&
        inningsCompleted(inningsTwo, target);

      if (inningsTwoComplete) {
        await client.query(
          `UPDATE matches
           SET cycle = cycle + 1,
               current_innings = 1,
               target = NULL,
               innings1_complete = FALSE,
               innings2_complete = FALSE,
               status = 'live',
               updated_at = now()
           WHERE id = $1`,
          [this.matchId]
        );
      } else {
        await client.query(
          `UPDATE matches
           SET current_innings = 2,
               target = $1,
               innings1_complete = TRUE,
               innings2_complete = FALSE,
               updated_at = now()
           WHERE id = $2`,
          [target, this.matchId]
        );
      }
    }

    await this.scorePredictions(client, cycle);
  }

  private async scorePredictions(
    client: PoolClient,
    cycle: number
  ): Promise<void> {
    const pending = await client.query(
      `SELECT id, innings, over, bucket
       FROM predictions
       WHERE match_id = $1
         AND cycle = $2
         AND scored_at IS NULL
       ORDER BY innings, over`,
      [this.matchId, cycle]
    );

    for (const prediction of pending.rows) {
      const deliveries = await client.query(
        `SELECT runs_bat, extras
         FROM deliveries
         WHERE match_id = $1
           AND cycle = $2
           AND innings = $3
           AND over = $4`,
        [this.matchId, cycle, prediction.innings, prediction.over]
      );

      if (deliveries.rowCount === 0) continue;

      const overRuns = deliveries.rows.reduce(
        (sum: number, row) =>
          sum + (row.runs_bat as number) + (row.extras as number),
        0
      );
      const buckets = ["0-5", "6-10", "11+"] as const;
      const actualBucket =
        overRuns <= 5 ? "0-5" : overRuns <= 10 ? "6-10" : "11+";
      const predicted = prediction.bucket as (typeof buckets)[number];
      const predictedIndex = buckets.indexOf(predicted);
      const actualIndex = buckets.indexOf(actualBucket);
      const points =
        predictedIndex === actualIndex
          ? 10
          : Math.abs(predictedIndex - actualIndex) === 1
            ? 3
            : 0;

      const legalBalls = await client.query(
        `SELECT COUNT(*)::int AS count
         FROM deliveries
         WHERE match_id = $1
           AND cycle = $2
           AND innings = $3
           AND over = $4
           AND (
             extra_type IS NULL
             OR extra_type IN ('bye', 'leg_bye')
           )`,
        [this.matchId, cycle, prediction.innings, prediction.over]
      );

      const inningsResult = await client.query(
        `SELECT *
         FROM deliveries
         WHERE match_id = $1
           AND cycle = $2
           AND innings = $3`,
        [this.matchId, cycle, prediction.innings]
      );
      const inningsDeliveries = inningsResult.rows as Array<{
        runs_bat: number;
        extras: number;
        extra_type: "wide" | "no_ball" | "bye" | "leg_bye" | null;
        wicket: boolean;
      }>;
      const overCount = legalBalls.rows[0].count as number;
      const inningsEnded =
        inningsCompleted(inningsDeliveries,
          prediction.innings === 2
            ? ((await client.query(
                "SELECT target FROM matches WHERE id = $1",
                [this.matchId]
              )).rows[0]?.target as number | null)
            : null);

      if (overCount < 6 && !inningsEnded) continue;

      await client.query(
        `UPDATE predictions
         SET points = $1, scored_at = now()
         WHERE id = $2
           AND scored_at IS NULL`,
        [points, prediction.id]
      );
    }
  }
}

export class SimulatorLockedError extends Error {
  constructor() {
    super("The simulator is owned by another process");
  }
}

export class MatchNotFoundError extends Error {
  constructor() {
    super("Match not found");
  }
}
