import { cp } from "node:fs/promises";

await cp(
  "src/server/db/migrations",
  "dist/server/db/migrations",
  { recursive: true }
);
