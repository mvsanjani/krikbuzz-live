import { scoreDeliveries, type ScoredDelivery } from "./score.js";

export const TEAM_A_PLAYERS = [
  "Arjun",
  "Kabir",
  "Rohan",
  "Dev",
  "Ishan",
  "Yash",
  "Neel",
  "Aman",
  "Vihaan",
  "Reyansh",
  "Aditya"
] as const;

export const TEAM_B_PLAYERS = [
  "Ravi",
  "Samir",
  "Vihan",
  "Aryan",
  "Dhruv",
  "Krish",
  "Om",
  "Jay",
  "Tanish",
  "Laksh",
  "Milan"
] as const;

export interface ReplayDelivery extends ScoredDelivery {
  innings: number;
  over: number;
  ball_in_over: number;
  striker: string;
  non_striker: string;
  bowler: string;
}

export interface InningsReplayState {
  innings: 1 | 2;
  striker: string;
  nonStriker: string;
  nextBatterIndex: number;
  bowler: string;
  over: number;
  ballInOver: number;
  legalBalls: number;
  wickets: number;
  completed: boolean;
  target: number | null;
}

export function completedRuns(delivery: ScoredDelivery): number {
  if (delivery.extra_type === "wide") {
    return Math.max(delivery.extras - 1, 0);
  }
  if (delivery.extra_type === "no_ball") {
    return delivery.runs_bat + Math.max(delivery.extras - 1, 0);
  }
  return delivery.runs_bat + delivery.extras;
}

export function isLegalDelivery(delivery: ScoredDelivery): boolean {
  return delivery.extra_type !== "wide" && delivery.extra_type !== "no_ball";
}

export function replayInnings(
  deliveries: ReplayDelivery[],
  innings: 1 | 2,
  target: number | null
): InningsReplayState {
  const players =
    innings === 1
      ? [...TEAM_A_PLAYERS]
      : [...TEAM_B_PLAYERS];

  const state: InningsReplayState = {
    innings,
    striker: players[0] ?? "",
    nonStriker: players[1] ?? "",
    nextBatterIndex: 2,
    bowler:
      innings === 1
        ? TEAM_B_PLAYERS[0] ?? ""
        : TEAM_A_PLAYERS[0] ?? "",
    over: 1,
    ballInOver: 1,
    legalBalls: 0,
    wickets: 0,
    completed: false,
    target
  };

  for (const delivery of deliveries) {
    if (delivery.innings !== innings) {
      continue;
    }

    const runs = completedRuns(delivery);
    const oddCompletedRuns = runs % 2 === 1;
    if (oddCompletedRuns) {
      [state.striker, state.nonStriker] =
        [state.nonStriker, state.striker];
    }

    if (delivery.wicket) {
      const replacement =
        players[state.nextBatterIndex] ?? "";
      if (replacement) {
        state.nextBatterIndex += 1;
      }

      if (oddCompletedRuns) {
        state.nonStriker = replacement;
      } else {
        state.striker = replacement;
      }

      state.wickets += 1;
    }

    if (isLegalDelivery(delivery)) {
      state.legalBalls += 1;
    }

    if (isLegalDelivery(delivery) && state.legalBalls % 6 === 0) {
      [state.striker, state.nonStriker] =
        [state.nonStriker, state.striker];
      state.over += 1;
      state.ballInOver = 1;
      const bowlingPlayers =
        innings === 1 ? TEAM_B_PLAYERS : TEAM_A_PLAYERS;
      state.bowler =
        bowlingPlayers[(state.over - 1) % bowlingPlayers.length] ?? "";
    } else {
      state.over = delivery.over;
      state.ballInOver = delivery.ball_in_over + 1;
    }

    if (
      state.wickets >= 10 ||
      state.legalBalls >= 120 ||
      (innings === 2 && target !== null &&
        scoreDeliveries(deliveries.filter((item) => item.innings === 2)).runs >= target)
    ) {
      state.completed = true;
      break;
    }
  }

  return state;
}

export function inningsCompleted(
  deliveries: ScoredDelivery[],
  target: number | null = null
): boolean {
  const score = scoreDeliveries(deliveries);
  return (
    score.wickets >= 10 ||
    score.legalBalls >= 120 ||
    (target !== null && score.runs >= target)
  );
}
