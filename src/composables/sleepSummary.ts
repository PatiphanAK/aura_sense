// Pure derivations from a tracked sleep session: hypnogram and movement
// estimate. These are heuristics (no real accelerometer sensor), so callers
// should label outputs as "ประมาณ" (estimate) in the UI.

export type SleepStage = "awake" | "light" | "deep" | "rem";

export interface SleepCycleSummary {
  /** Number of completed sleep cycles. */
  count: number;
  /** Average cycle length, in minutes. */
  avgMin: number;
  /** Per-segment hypnogram, ~15 min resolution, ordered earliest → latest. */
  hypnogram: SleepStage[];
}

export interface MovementSummary {
  /** Total movement events. */
  events: number;
  /** Events per hour, rounded to one decimal. */
  perHour: number;
  /** Hourly sparkline samples. */
  series: number[];
}

const SEGMENT_MIN = 15;
const CYCLE_MIN = 90;

/**
 * Build a plausible hypnogram for `hours` of sleep: ~90-minute NREM→REM cycles
 * with deep sleep weighted earlier and REM later. Sampled at 15-minute
 * resolution so it can be drawn as a compact bar.
 */
export function buildCycles(hours: number, awakenings: number): SleepCycleSummary {
  const totalSegments = Math.max(1, Math.round((hours * 60) / SEGMENT_MIN));
  const cycleSegments = CYCLE_MIN / SEGMENT_MIN;
  const count = Math.max(1, Math.round(totalSegments / cycleSegments));
  const hypnogram: SleepStage[] = [];

  for (let i = 0; i < totalSegments; i++) {
    const cyclePos = (i % cycleSegments) / cycleSegments; // 0..1 within cycle
    const cycleIdx = Math.floor(i / cycleSegments);
    const earlyBias = 1 - cycleIdx / Math.max(1, count); // 1 → 0 over the night

    let stage: SleepStage;
    if (cyclePos < 0.25) stage = "light";
    else if (cyclePos < 0.55) stage = earlyBias > 0.4 ? "deep" : "light";
    else if (cyclePos < 0.85) stage = "rem";
    else stage = "light";
    hypnogram.push(stage);
  }

  // Sprinkle awakenings near transition boundaries.
  for (let i = 0; i < awakenings && hypnogram.length > 0; i++) {
    const at = Math.floor(((i + 1) * hypnogram.length) / (awakenings + 1));
    hypnogram[at] = "awake";
  }

  return { count, avgMin: CYCLE_MIN, hypnogram };
}

/** Movement spikes around REM and awakenings; quietest during deep sleep. */
export function buildMovement(hypnogram: SleepStage[]): MovementSummary {
  const series: number[] = [];
  const hours = Math.max(1, Math.round(hypnogram.length / 4));
  let total = 0;
  for (let h = 0; h < hours; h++) {
    const slice = hypnogram.slice(h * 4, h * 4 + 4);
    const score =
      slice.reduce((s, st) => {
        if (st === "awake") return s + 8;
        if (st === "rem") return s + 4;
        if (st === "light") return s + 2;
        return s + 1; // deep
      }, 0) + Math.round(Math.sin(h * 1.7) * 2);
    const evt = Math.max(0, score);
    series.push(evt);
    total += evt;
  }
  return {
    events: total,
    perHour: Number((total / hours).toFixed(1)),
    series,
  };
}
