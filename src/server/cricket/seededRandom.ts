import { createHash } from "node:crypto";

export const DEMO_FIXED_SEED =
  "krikbuzz-live-demo-v1";

export interface GeneratedDelivery {
  runs_bat: number;
  extras: number;
  extra_type: "wide" | "no_ball" | "bye" | "leg_bye" | null;
  wicket: boolean;
}

export function generateDelivery(
  matchId: string,
  cycle: number,
  deliveryIndex: number,
  wicketsInInnings: number
): GeneratedDelivery {
  // A replay cycle always starts at deliveryIndex 0 and uses the same fixed
  // replay stream. The database cycle is stored separately and only identifies
  // the history row; it is deliberately not part of delivery outcome bytes.
  void cycle;
  const input =
    `match=${matchId}` +
    `|seed=${DEMO_FIXED_SEED}` +
    `|cycle=replay` +
    `|deliveryIndex=${deliveryIndex}`;
  const digest = createHash("sha256").update(input).digest();

  const category = digest.readUInt8(0);
  const runsByte = digest.readUInt8(1);
  const extraByte = digest.readUInt8(2);
  const wicketByte = digest.readUInt8(3);

  if (category < 7) {
    return {
      runs_bat: 0,
      extras: 1 + (extraByte % 4),
      extra_type: "wide",
      wicket: false
    };
  }

  if (category < 12) {
    return {
      runs_bat: runsByte % 5,
      extras: 1 + (extraByte % 2),
      extra_type: "no_ball",
      wicket: false
    };
  }

  if (category < 17) {
    return {
      runs_bat: 0,
      extras: 1 + (extraByte % 4),
      extra_type: "bye",
      wicket: wicketsInInnings < 10 && wicketByte % 100 < 8
    };
  }

  if (category < 22) {
    return {
      runs_bat: 0,
      extras: 1 + (extraByte % 4),
      extra_type: "leg_bye",
      wicket: wicketsInInnings < 10 && wicketByte % 100 < 8
    };
  }

  return {
    runs_bat: runsByte % 7,
    extras: 0,
    extra_type: null,
    wicket: wicketsInInnings < 10 && wicketByte % 100 < 8
  };
}
