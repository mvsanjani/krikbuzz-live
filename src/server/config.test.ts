import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";

function validEnvironment(): NodeJS.ProcessEnv {
  return {
    DATABASE_URL: "postgresql://test:test@localhost:5432/example_test",
    JWT_SECRET: "12345678901234567890123456789012",
    ADMIN_EMAIL: "admin@example.com",
    ADMIN_PASSWORD: "AdminPassword123"
  };
}

describe("loadConfig", () => {
  it("rejects a missing JWT_SECRET", () => {
    const environment = validEnvironment();
    delete environment.JWT_SECRET;

    expect(() => loadConfig(environment)).toThrow(
      "Missing required environment variable: JWT_SECRET"
    );
  });

  it("rejects an empty JWT_SECRET", () => {
    const environment = validEnvironment();
    environment.JWT_SECRET = "   ";

    expect(() => loadConfig(environment)).toThrow(
      "Missing required environment variable: JWT_SECRET"
    );
  });

  it("rejects a JWT_SECRET shorter than 32 bytes", () => {
    const environment = validEnvironment();
    environment.JWT_SECRET = "too-short";

    expect(() => loadConfig(environment)).toThrow(
      "JWT_SECRET must contain at least 32 bytes"
    );
  });

  it("accepts a JWT_SECRET containing at least 32 bytes", () => {
    const environment = validEnvironment();
    environment.JWT_SECRET = "1234567890123456789012345678901234567890";

    expect(loadConfig(environment).jwtSecret).toBe(environment.JWT_SECRET);
  });
});
