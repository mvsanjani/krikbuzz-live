export interface ScoredDelivery {
  runs_bat: number;
  extras: number;
  extra_type: "wide" | "no_ball" | "bye" | "leg_bye" | null;
  wicket: boolean;
}

export interface Scoreboard {
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
}

export function formatOvers(legalBalls: number): string {
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInOver = legalBalls % 6;
  return `${completedOvers}.${ballsInOver}`;
}

export function scoreDeliveries(deliveries: ScoredDelivery[]): Scoreboard {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;

  for (const delivery of deliveries) {
    runs += delivery.runs_bat + delivery.extras;
    wickets += delivery.wicket ? 1 : 0;

    if (delivery.extra_type !== "wide" && delivery.extra_type !== "no_ball") {
      legalBalls += 1;
    }
  }

  return {
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: legalBalls === 0 ? 0 : (runs * 6) / legalBalls
  };
}
