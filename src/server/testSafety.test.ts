import { describe, expect, it } from "vitest";
import { validateDestructiveTestDatabase } from "./db/testSafety.js";

describe("destructive test database safety", () => {
  it("refuses destructive tests without explicit opt-in", () => {
    expect(() =>
      validateDestructiveTestDatabase(
        "postgresql://test:test@localhost:5432/example_test",
        {}
      )
    ).toThrow("ALLOW_DESTRUCTIVE_TEST_DB=true");
  });

  it("refuses a database name that does not end in _test", () => {
    expect(() =>
      validateDestructiveTestDatabase(
        "postgresql://test:test@localhost:5432/example",
        { ALLOW_DESTRUCTIVE_TEST_DB: "true" }
      )
    ).toThrow("database name must end in _test");
  });

  it("allows an explicitly opted-in _test database", () => {
    expect(() =>
      validateDestructiveTestDatabase(
        "postgresql://test:test@localhost:5432/example_test",
        { ALLOW_DESTRUCTIVE_TEST_DB: "true" }
      )
    ).not.toThrow();
  });
});
