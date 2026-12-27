import type { WebSocket } from "ws";
interface RedisClientLike {
  connect(): Promise<void>;
  subscribe(channel: string): Promise<number>;
  publish(channel: string, message: string): Promise<number>;
  disconnect(): void;
  on(event: "message", listener: (channel: string, value: string) => void): void;
}

interface RedisConstructor {
  new (url: string, options: {lazyConnect: true; maxRetriesPerRequest: 1}): RedisClientLike;
}

export interface BallMessage {
  type: "ball";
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
  commentarySource: "llm" | "template" | null;
  createdAt: string;
}

export interface CommentaryMessage {
  type: "commentary";
  matchId: string;
  seq: number;
  commentary: string;
  commentarySource: "llm" | "template";
}

export interface ChatMessage {
  type: "chat";
  matchId: string;
  id: string;
  user: { id: string; name: string };
  text: string;
  createdAt: string;
}

export interface LeaderboardMessage {
  type: "leaderboard";
  matchId: string;
  leaderboard: Array<{ rank: number; name: string; points: number }>;
}

export type HubMessage =
  | BallMessage
  | CommentaryMessage
  | ChatMessage
  | LeaderboardMessage
  | { type: "summary"; matchId: string; cycle: number; status: string; score: object };

export class RealtimeHub {
  private readonly clients = new Set<WebSocket>();
  private readonly buffering = new Map<WebSocket, HubMessage[]>();
  private readonly serialized = new Map<string, string>();
  private publisher: RedisClientLike | null = null;
  private subscriber: RedisClientLike | null = null;
  private redisAvailable = false;

  async enableRedis(redisUrl: string): Promise<void> {
    try {
      const redisModule = await import("ioredis");
      const RedisClient = (
        redisModule.default ?? redisModule.Redis
      ) as unknown as RedisConstructor;
      const publisher = new RedisClient(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1 });
      const subscriber = new RedisClient(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1 });
      await publisher.connect();
      await subscriber.connect();
      await subscriber.subscribe("krikbuzz:events");
      subscriber.on("message", (_channel: string, value: string) => {
        try {
          const message = JSON.parse(value) as HubMessage;
          this.broadcastLocal(message);
        } catch {
          // Ignore malformed Redis events.
        }
      });
      this.publisher = publisher;
      this.subscriber = subscriber;
      this.redisAvailable = true;
    } catch {
      await this.closeRedis();
      this.redisAvailable = false;
    }
  }

  async closeRedis(): Promise<void> {
    this.publisher?.disconnect();
    this.subscriber?.disconnect();
    this.publisher = null;
    this.subscriber = null;
  }

  register(socket: WebSocket): void {
    this.clients.add(socket);
  }

  beginBuffer(socket: WebSocket): void {
    this.clients.add(socket);
    this.buffering.set(socket, []);
  }

  flush(socket: WebSocket): void {
    const pending = this.buffering.get(socket) ?? [];
    this.buffering.delete(socket);
    for (const message of pending) {
      if (socket.readyState === socket.OPEN) {
        socket.send(this.serialize(message));
      }
    }
  }

  unregister(socket: WebSocket): void {
    this.clients.delete(socket);
  }

  serialize(message: HubMessage): string {
    const key =
      message.type === "ball"
        ? `ball:${message.matchId}:${message.seq}`
        : `${message.type}:${message.matchId}:${JSON.stringify(message)}`;
    const cached = this.serialized.get(key);
    if (cached) {
      return cached;
    }
    const value = JSON.stringify(message);
    this.serialized.set(key, value);
    if (this.serialized.size > 10_000) {
      const first = this.serialized.keys().next().value as string | undefined;
      if (first) this.serialized.delete(first);
    }
    return value;
  }

  broadcast(message: HubMessage): void {
    if (this.publisher && this.redisAvailable) {
      void this.publisher.publish("krikbuzz:events", JSON.stringify(message)).catch(() => {
        this.redisAvailable = false;
      });
    }
    this.broadcastLocal(message);
  }

  private broadcastLocal(message: HubMessage): void {
    const value = this.serialize(message);
    for (const socket of this.clients) {
      if (socket.readyState === socket.OPEN) {
        const pending = this.buffering.get(socket);
        if (pending) {
          pending.push(message);
          continue;
        }
        if (socket.bufferedAmount > 1_048_576) {
          socket.close(1013, "Slow client");
          continue;
        }
        socket.send(value);
      }
    }
  }

  get size(): number {
    return this.clients.size;
  }
}
