// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App, validateSignupInput } from "./App.js";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    if (path.includes("/leaderboard")) {
      return new Response(JSON.stringify({ leaderboard: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
    if (path.includes("/api/matches/demo")) {
      return new Response(JSON.stringify({
        match: {
          id: "demo",
          name: "Krikbuzz Live Demo",
          teamA: "Northern Falcons",
          teamB: "Southern Tigers",
          format: "T20",
          status: "live",
          cycle: 1,
          currentInnings: 1
        },
        score: { runs: 0, wickets: 0, overs: "0.0", runRate: 0 }
      }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
    return new Response(JSON.stringify({}), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  }));

  vi.stubGlobal("WebSocket", class {
    close() {}
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("signup form validation", () => {
  it("renders and accepts interaction in all signup inputs", async () => {
    const user = userEvent.setup();
    render(<App />);

    const email = screen.getByLabelText("Email");
    const password = screen.getByLabelText("Password");
    const name = screen.getByLabelText("Name");
    const signup = screen.getByRole("button", { name: "Sign up" });

    expect(email).not.toBeNull();
    expect(password).not.toBeNull();
    expect(name).not.toBeNull();
    expect((signup as HTMLButtonElement).disabled).toBe(false);

    await user.type(email, "fan@example.com");
    await user.type(password, "Password123");
    await user.type(name, "Fan One");

    expect((email as HTMLInputElement).value).toBe("fan@example.com");
    expect((password as HTMLInputElement).value).toBe("Password123");
    expect((name as HTMLInputElement).value).toBe("Fan One");
  });

  it("uses visible dark-theme classes for signup, chat and prediction controls", () => {
    render(<App />);

    const email = screen.getByLabelText("Email") as HTMLInputElement;
    const password = screen.getByLabelText("Password") as HTMLInputElement;
    const name = screen.getByLabelText("Name") as HTMLInputElement;
    const prediction = screen.getByLabelText("Runs bucket") as HTMLSelectElement;
    const chat = screen.getByLabelText("Message") as HTMLInputElement;
    const question = screen.getByLabelText("Question") as HTMLInputElement;

    for (const control of [email, password, name, prediction, chat, question]) {
      expect(control.className).toContain("bg-slate-800");
      expect(control.className).toContain("text-slate-50");
      expect(control.className).toContain("border-slate-500");
      expect(control.className).toContain("focus:border-blue-400");
      expect(control.className).toContain("focus:ring-2");
    }

    expect(email.placeholder).toBe("you@example.com");
    expect(password.placeholder).toBe("At least 8 characters");
    expect(name.placeholder).toBe("Your name");
  });
  it("accepts valid signup fields", () => {
    expect(validateSignupInput({
      email: " fan@example.com ",
      password: "Password123",
      name: " Fan One "
    })).toEqual({});
  });

  it("reports missing signup fields", () => {
    expect(validateSignupInput({
      email: "",
      password: "",
      name: ""
    })).toEqual({
      email: "Email is required",
      password: "Password is required",
      name: "Name is required"
    });
  });

  it("rejects an invalid email", () => {
    expect(validateSignupInput({
      email: "not-an-email",
      password: "Password123",
      name: "Fan"
    }).email).toBe("Enter a valid email address");
  });

  it("rejects a short password", () => {
    expect(validateSignupInput({
      email: "fan@example.com",
      password: "short",
      name: "Fan"
    }).password).toBe(
      "Password must be between 8 and 128 characters"
    );
  });
});
