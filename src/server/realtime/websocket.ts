import type { Server as HttpServer } from "node:http";
import type { Pool } from "pg";
import { WebSocketServer, type WebSocket } from "ws";
import { RealtimeHub, type BallMessage } from "./hub.js";

interface SocketState {
  mode: "buffering" | "live";
  matchId: string;
  since: bigint;
  lastSeq: bigint;
  isAlive: boolean;
}

export function attachWebSocketServer(
  httpServer: HttpServer,
  pool: Pool,
  hub: RealtimeHub
): WebSocketServer {
  const wss = new WebSocketServer({ server: httpServer, path: "/ws" });
  const states = new WeakMap<WebSocket, SocketState>();

  wss.on("connection", async (socket, request) => {
    const url = new URL(request.url ?? "/ws", "http://localhost");
    const matchId = url.searchParams.get("matchId");
    const sinceText = url.searchParams.get("since");

    if (!matchId) {
      socket.close(1008, "matchId is required");
      return;
    }

    const match = await pool.query(
      "SELECT 1 FROM matches WHERE id = $1",
      [matchId]
    );
    if (match.rowCount !== 1) {
      socket.close(1008, "Unknown match");
      return;
    }

    let since = 0n;
    if (sinceText !== null) {
      try {
        since = BigInt(sinceText);
        if (since < 0n || since > BigInt(Number.MAX_SAFE_INTEGER)) {
          throw new Error();
        }
      } catch {
        socket.close(1008, "Invalid since");
        return;
      }
    }

    const state: SocketState = {
      mode: "buffering",
      matchId,
      since,
      lastSeq: since,
      isAlive: true
    };
    states.set(socket, state);
    hub.beginBuffer(socket);

    socket.on("pong", () => {
      state.isAlive = true;
    });

    socket.on("close", () => {
      hub.unregister(socket);
      states.delete(socket);
    });

    socket.on("message", (message) => {
      if (Buffer.isBuffer(message) && message.toString() === "pong") {
        state.isAlive = true;
      }
    });

    if (sinceText !== null) {
      try {
        const result = await pool.query(
          `SELECT *
           FROM deliveries
           WHERE match_id = $1
             AND seq > $2
           ORDER BY seq ASC`,
          [matchId, since.toString()]
        );
        for (const row of result.rows) {
          if (socket.readyState !== socket.OPEN) break;
          const seq = BigInt(row.seq);
          if (seq <= state.lastSeq) continue;
          const message = deliveryMessage(row);
          socket.send(hub.serialize(message));
          state.lastSeq = seq;
        }
      } catch {
        socket.close(1011, "Replay failed");
        return;
      }
    }

    hub.flush(socket);
    state.mode = "live";
  });

  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      const state = states.get(socket);
      if (!state) continue;
      if (!state.isAlive) {
        socket.terminate();
        continue;
      }
      state.isAlive = false;
      socket.ping();
    }
  }, 30_000);

  wss.on("close", () => {
    clearInterval(heartbeat);
  });

  return wss;
}

function deliveryMessage(row: Record<string, unknown>): BallMessage {
  const seq = typeof row.seq === "string"
    ? BigInt(row.seq)
    : BigInt(row.seq as number);
  if (seq > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Sequence exceeds safe integer range");
  }

  const createdAt = row.created_at as Date;
  return {
    type: "ball",
    matchId: row.match_id as string,
    seq: Number(seq),
    cycle: row.cycle as number,
    innings: row.innings as number,
    over: row.over as number,
    ballInOver: row.ball_in_over as number,
    striker: row.striker as string,
    nonStriker: row.non_striker as string,
    bowler: row.bowler as string,
    runsBat: row.runs_bat as number,
    extras: row.extras as number,
    extraType: row.extra_type as BallMessage["extraType"],
    wicket: row.wicket as boolean,
    commentary: row.commentary as string | null,
    commentarySource: (row.commentary_source as "llm" | "template" | null) ?? null,
    createdAt: createdAt.toISOString()
  };
}
