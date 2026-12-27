import { describe, expect, it } from "vitest";
import { completedRuns, inningsCompleted, replayInnings } from "./rules.js";
import { scoreDeliveries } from "./score.js";
import { generateDelivery } from "./seededRandom.js";

describe("cricket score function", () => {
  it("counts wides as runs but not legal deliveries", () => {
    const score = scoreDeliveries([
      {
        runs_bat: 0,
        extras: 3,
        extra_type: "wide",
        wicket: false
      }
    ]);

    expect(score).toEqual({
      runs: 3,
      wickets: 0,
      legalBalls: 0,
      overs: "0.0",
      runRate: 0
    });
    expect(completedRuns({
      runs_bat: 0,
      extras: 3,
      extra_type: "wide",
      wicket: false
    })).toBe(2);
  });

  it("counts no-balls and bat runs but not as legal deliveries", () => {
    const score = scoreDeliveries([
      {
        runs_bat: 4,
        extras: 1,
        extra_type: "no_ball",
        wicket: false
      }
    ]);

    expect(score.runs).toBe(5);
    expect(score.legalBalls).toBe(0);
    expect(score.overs).toBe("0.0");
  });

  it("counts byes and leg-byes as legal deliveries", () => {
    const score = scoreDeliveries([
      {
        runs_bat: 0,
        extras: 2,
        extra_type: "bye",
        wicket: false
      },
      {
        runs_bat: 0,
        extras: 1,
        extra_type: "leg_bye",
        wicket: false
      }
    ]);

    expect(score.runs).toBe(3);
    expect(score.legalBalls).toBe(2);
    expect(score.overs).toBe("0.2");
  });

  it("rotates strike for odd completed runs", () => {
    const replay = replayInnings(
      [
        {
          innings: 1,
          over: 1,
          ball_in_over: 1,
          striker: "Arjun",
          non_striker: "Kabir",
          bowler: "Ravi",
          runs_bat: 1,
          extras: 0,
          extra_type: null,
          wicket: false
        }
      ],
      1,
      null
    );

    expect(replay.striker).toBe("Kabir");
    expect(replay.nonStriker).toBe("Arjun");
  });

  it("recognizes all out at ten wickets", () => {
    const deliveries = Array.from({ length: 10 }, () => ({
      runs_bat: 0,
      extras: 0,
      extra_type: null,
      wicket: true
    }));

    expect(inningsCompleted(deliveries)).toBe(true);
  });

  it("recognizes a chased target", () => {
    const deliveries = [
      {
        runs_bat: 20,
        extras: 0,
        extra_type: null,
        wicket: false
      }
    ];

    expect(inningsCompleted(deliveries, 21)).toBe(false);
    expect(inningsCompleted(deliveries, 20)).toBe(true);
  });

  it("recognizes a 20-over innings at 120 legal deliveries", () => {
    const deliveries = Array.from({ length: 120 }, () => ({
      runs_bat: 1,
      extras: 0,
      extra_type: null,
      wicket: false
    }));

    expect(inningsCompleted(deliveries)).toBe(true);
    expect(scoreDeliveries(deliveries).overs).toBe("20.0");
  });

  it("generates no wickets on wide or no-ball deliveries", () => {
    for (let index = 0; index < 200; index += 1) {
      const delivery = generateDelivery("demo", 1, index, 0);
      if (
        delivery.extra_type === "wide" ||
        delivery.extra_type === "no_ball"
      ) {
        expect(delivery.wicket).toBe(false);
      }
    }
  });

  it("returns run rate zero for no legal deliveries", () => {
    expect(scoreDeliveries([]).runRate).toBe(0);
  });

  it("changes strike at the end of six legal deliveries", () => {
    const deliveries = Array.from({ length: 6 }, (_, index) => ({
      innings: 1,
      over: 1,
      ball_in_over: index + 1,
      striker: "Arjun",
      non_striker: "Kabir",
      bowler: "Ravi",
      runs_bat: 0,
      extras: 0,
      extra_type: null as null,
      wicket: false
    }));

    const replay = replayInnings(deliveries, 1, null);
    expect(replay.striker).toBe("Kabir");
    expect(replay.nonStriker).toBe("Arjun");
    expect(replay.over).toBe(2);
  });
});
