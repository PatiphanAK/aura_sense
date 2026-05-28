// Rule-based sleep quality scoring — TypeScript implementation of
// `sleep_quality_scoring_guide.md` at the repo root. Six sub-scores weighted
// 30/20/20/10/10/10 into a single 0..100 number, then mapped onto a 5-star
// rating for display.

export interface SleepScoreInputs {
  /** Total sleep duration, in hours. */
  hours: number;
  /** Movement events per hour (estimate from hypnogram is fine). */
  movementPerHour: number;
  /** Room temperature mean over the session, °C. Null = data unavailable. */
  temperatureC: number | null;
  /** Relative humidity mean over the session, %RH. Null = data unavailable. */
  humidityPct: number | null;
  /** Ambient light mean over the session, lux. Null = data unavailable. */
  lightLux: number | null;
}

export interface SubScores {
  duration: number;
  cycle: number;
  movement: number;
  temperature: number;
  humidity: number;
  light: number;
}

export type QualityBand =
  | "ดีมาก"      // 85–100
  | "ดี"         // 70–84
  | "ปานกลาง"   // 50–69
  | "ไม่ค่อยดี" // 30–49
  | "แย่";       // <30

export interface SleepScore {
  /** Per-factor sub-scores in 0..100. */
  sub: SubScores;
  /** Number of completed ~90-min sleep cycles (informational). */
  cycleCount: number;
  /** Weighted total in 0..100. */
  total: number;
  /** 1–5 star rating derived from `total`. */
  stars: 1 | 2 | 3 | 4 | 5;
  /** Thai quality label per the guide. */
  band: QualityBand;
  /**
   * True when one or more env scores fell back to a neutral default because the
   * corresponding sensor returned no data. Callers can surface this so users
   * know the score isn't using live env readings.
   */
  envFallback: boolean;
}

// Weights from the guide. They sum to 1.
const WEIGHTS = {
  duration: 0.3,
  cycle: 0.2,
  movement: 0.2,
  temperature: 0.1,
  humidity: 0.1,
  light: 0.1,
} as const;

/** Neutral default used when a sensor is offline — equivalent to "ดี" tier. */
const ENV_FALLBACK = 75;

export function scoreSleepDuration(hours: number): number {
  if (hours >= 7 && hours <= 9) return 100;
  if (hours >= 6 && hours < 7) return 75;
  if (hours >= 5 && hours < 6) return 50;
  if (hours < 5) return 20;
  // hours > 9: differentiate 9..10 ("ดี" tier in the spirit of the guide) from
  // >10 ("พอใช้" 70). The guide's table jumps straight from 7–9 to >10, so we
  // give 9..10 a step down to 80 rather than collapse it to 100 or 70.
  if (hours <= 10) return 80;
  return 70;
}

export function scoreSleepCycle(hours: number): number {
  // Cycles = hours * 60 / 90, matching the guide.
  const cycles = (hours * 60) / 90;
  if (cycles < 2) return 20;
  if (cycles < 3) return 40;
  if (cycles < 4) return 70;
  if (cycles <= 6) return 100;
  return 80; // > 6 cycles → "พอใช้"
}

export function scoreMovement(perHour: number): number {
  if (perHour <= 5) return 100;
  if (perHour <= 10) return 75;
  if (perHour <= 20) return 45;
  return 20;
}

export function scoreTemperature(c: number): number {
  if (c >= 22 && c <= 26) return 100;
  if ((c >= 20 && c < 22) || (c > 26 && c <= 28)) return 75;
  if ((c >= 18 && c < 20) || (c > 28 && c <= 30)) return 50;
  return 20;
}

export function scoreHumidity(pct: number): number {
  if (pct >= 40 && pct <= 60) return 100;
  if ((pct >= 30 && pct < 40) || (pct > 60 && pct <= 70)) return 70;
  if ((pct >= 20 && pct < 30) || (pct > 70 && pct <= 80)) return 40;
  return 20;
}

export function scoreLight(lux: number): number {
  if (lux <= 5) return 100;
  if (lux <= 20) return 75;
  if (lux <= 50) return 40;
  return 10;
}

export function qualityBand(total: number): QualityBand {
  if (total >= 85) return "ดีมาก";
  if (total >= 70) return "ดี";
  if (total >= 50) return "ปานกลาง";
  if (total >= 30) return "ไม่ค่อยดี";
  return "แย่";
}

/**
 * Map 0..100 → 1..5 stars, keeping every star band non-trivial:
 *   5★ ≥ 85, 4★ ≥ 70, 3★ ≥ 50, 2★ ≥ 30, 1★ otherwise.
 * The thresholds line up with `qualityBand()` so star count and label agree.
 */
export function scoreToStars(total: number): 1 | 2 | 3 | 4 | 5 {
  if (total >= 85) return 5;
  if (total >= 70) return 4;
  if (total >= 50) return 3;
  if (total >= 30) return 2;
  return 1;
}

export function computeSleepScore(inputs: SleepScoreInputs): SleepScore {
  const duration = scoreSleepDuration(inputs.hours);
  const cycle = scoreSleepCycle(inputs.hours);
  const movement = scoreMovement(inputs.movementPerHour);

  const temperature = inputs.temperatureC === null ? ENV_FALLBACK : scoreTemperature(inputs.temperatureC);
  const humidity = inputs.humidityPct === null ? ENV_FALLBACK : scoreHumidity(inputs.humidityPct);
  const light = inputs.lightLux === null ? ENV_FALLBACK : scoreLight(inputs.lightLux);

  const total =
    WEIGHTS.duration * duration +
    WEIGHTS.cycle * cycle +
    WEIGHTS.movement * movement +
    WEIGHTS.temperature * temperature +
    WEIGHTS.humidity * humidity +
    WEIGHTS.light * light;

  const envFallback =
    inputs.temperatureC === null || inputs.humidityPct === null || inputs.lightLux === null;

  return {
    sub: { duration, cycle, movement, temperature, humidity, light },
    cycleCount: Math.round((inputs.hours * 60) / 90),
    total: Math.round(total),
    stars: scoreToStars(total),
    band: qualityBand(total),
    envFallback,
  };
}
