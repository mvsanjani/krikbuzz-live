import express from "express";
import path from "node:path";
import type { Pool } from "pg";
import { createAuthRouter } from "./routes/auth.js";
import { createSimulateRouter } from "./routes/simulate.js";
import { createMatchesRouter } from "./routes/matches.js";
import type { DemoSimulator } from "./cricket/simulator.js";

export interface AppOptions {
  pool?: Pool;
  clientDirectory?: string;
  jwtSecret?: string;
  adminEmail?: string;
  adminPassword?: string;
  simulator?: DemoSimulator;
}

export function createApp(options: AppOptions = {}) {
  const app = express();

  app.disable("x-powered-by");
  app.use(express.json());

  app.get("/api/health", async (_request, response) => {
    if (!options.pool) {
      response.status(200).json({ status: "ok" });
      return;
    }

    try {
      await options.pool.query("SELECT 1");
      response.status(200).json({ status: "ok" });
    } catch {
      response.status(503).json({ status: "unhealthy" });
    }
  });

  if (options.pool && options.jwtSecret) {
    app.use("/api/auth", createAuthRouter(options.pool, options.jwtSecret));
    app.use(
      "/api/matches",
      createSimulateRouter(options.pool, options.jwtSecret, options.simulator)
    );
    app.use("/api/matches", createMatchesRouter(options.pool));
  }

  app.use("/api", (_request, response) => {
    response.status(404).json({ error: "API route not found" });
  });

  const clientDirectory =
    options.clientDirectory ?? path.resolve(process.cwd(), "dist/client");

  app.use(express.static(clientDirectory));

  app.use((request, response, next) => {
    if (request.method !== "GET" || request.path.startsWith("/api/")) {
      next();
      return;
    }

    response.sendFile(path.join(clientDirectory, "index.html"), (error) => {
      if (error) {
        next(error);
      }
    });
  });

  return app;
}
