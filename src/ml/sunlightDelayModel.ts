/**
 * Online learner that predicts how long after astronomical sunrise direct
 * sunlight actually hits the room sensor. The astronomy part is deterministic
 * (`composables/sun.ts`); this model learns the *delay correction* — the
 * room-specific offset caused by window obstructions, walls, and seasonal sun
 * angle that the geometry alone can't see.
 *
 * Drop-in replacement for the GaussianNB-with-binning notebook model: same
 * features (cyclical day, lag delays, rolling means), but trains a true
 * continuous online regressor (`SGDRegressor.partialFit`) per observation so
 * the app keeps improving night over night without retraining offline.
 *
 *   • `predict(input)` — astronomical-sunrise-relative delay in seconds, plus
 *     the absolute time the sensor is expected to see light;
 *   • `observe(input, actualHitSeconds)` — folds the real reading back into
 *     the model and the per-location lag history;
 *   • state (weights, running stats, lag history) persists to localStorage
 *     under a versioned key so learning carries across page loads.
 */

import { SGDRegressor, type SgdJSON } from "./sgdRegressor";

const STORAGE_KEY = "sunlight-delay-model.v1";
/** Keep at most this many past observations per (lat, lng, elevation) location. */
const MAX_HISTORY = 60;
/** Round coordinates to this many decimals when forming the location key. */
const LOCATION_DECIMALS = 4;

export interface SunlightInput {
  /** Local civil date the prediction is for. Time component is ignored. */
  date: Date;
  latitude: number;
  longitude: number;
  /** Sensor elevation in metres above sea level. */
  elevationM: number;
  /**
   * Astronomical sunrise time for `date`, expressed as seconds since local
   * midnight. Compute with `composables/sun.ts:sunTimes()` and convert.
   */
  sunriseSeconds: number;
}

export interface SunlightPrediction {
  /** Predicted seconds between astronomical sunrise and sensor light hit. */
  delaySeconds: number;
  /** Predicted absolute hit time as seconds since local midnight. */
  hitSeconds: number;
  /** Predicted hit time as a Date in the same local timezone as `input.date`. */
  hitTime: Date;
  /**
   * Number of past observations at this location used to build lag features.
   * Zero means we fell back to defaults — the prediction is a cold-start guess.
   */
  historyDepth: number;
}

interface Observation {
  /** Local date as YYYY-MM-DD; one observation per location per civil day. */
  day: string;
  sunriseSec: number;
  hitSec: number;
  delaySec: number;
}

interface PersistedState {
  model: SgdJSON;
  history: Record<string, Observation[]>;
}

const FEATURE_COUNT = 22;

function locationKey(lat: number, lng: number, elevationM: number): string {
  const k = (v: number, d: number) => v.toFixed(d);
  return `${k(lat, LOCATION_DECIMALS)}_${k(lng, LOCATION_DECIMALS)}_${k(elevationM, 1)}`;
}

function dayKey(d: Date): string {
  // Local-date ISO (YYYY-MM-DD), not UTC — same civil-day basis as the notebook.
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function dayOfYear(d: Date): number {
  const start = new Date(d.getFullYear(), 0, 0);
  const diff = d.getTime() - start.getTime();
  return Math.floor(diff / 86_400_000);
}

function mean(xs: number[]): number {
  if (xs.length === 0) return 0;
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}

function stddev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const mu = mean(xs);
  let s = 0;
  for (const x of xs) s += (x - mu) * (x - mu);
  return Math.sqrt(s / (xs.length - 1));
}

/**
 * Build the 22-dim feature row used by both training and inference.
 *
 * `history` must be sorted oldest → newest and contain only entries at the
 * same location. Missing lag/rolling values fall back to either the most
 * recent observation we do have, or zero — this is what lets the model give a
 * usable answer from day one instead of waiting weeks for the buffer to fill.
 */
function buildFeatures(input: SunlightInput, history: Observation[]): Float64Array {
  const f = new Float64Array(FEATURE_COUNT);
  const doy = dayOfYear(input.date);
  const month = input.date.getMonth() + 1;
  const day = input.date.getDate();

  // Fallbacks: most recent values, or a sensible neutral if we have nothing.
  const last = history.at(-1);
  const prev = history.at(-2);
  const prev2 = history.at(-3);

  const defaultDelay = last ? last.delaySec : 0;
  const defaultHit = last ? last.hitSec : input.sunriseSeconds;
  const defaultSunrise = last ? last.sunriseSec : input.sunriseSeconds;

  const delayLag1 = last ? last.delaySec : defaultDelay;
  const delayLag2 = prev ? prev.delaySec : delayLag1;
  const delayLag3 = prev2 ? prev2.delaySec : delayLag2;
  const hitLag1 = last ? last.hitSec : defaultHit;
  const sunriseLag1 = last ? last.sunriseSec : defaultSunrise;

  const tail = (n: number) => history.slice(-n).map((o) => o.delaySec);
  const roll3 = history.length ? mean(tail(3)) : defaultDelay;
  const roll7 = history.length ? mean(tail(7)) : defaultDelay;
  const roll14 = history.length ? mean(tail(14)) : defaultDelay;
  const rollStd7 = history.length >= 2 ? stddev(tail(7)) : 0;

  const delayDiff1 = delayLag1 - delayLag2;
  const sunriseDiff1 = input.sunriseSeconds - sunriseLag1;

  // Order MUST stay stable — the regressor's learned weights are indexed by it.
  f[0] = input.latitude;
  f[1] = input.longitude;
  f[2] = input.elevationM;
  f[3] = input.sunriseSeconds;
  f[4] = doy;
  f[5] = month;
  f[6] = day;
  f[7] = Math.sin((2 * Math.PI * doy) / 365.25);
  f[8] = Math.cos((2 * Math.PI * doy) / 365.25);
  f[9] = Math.sin((2 * Math.PI * month) / 12);
  f[10] = Math.cos((2 * Math.PI * month) / 12);
  f[11] = delayLag1;
  f[12] = delayLag2;
  f[13] = delayLag3;
  f[14] = hitLag1;
  f[15] = sunriseLag1;
  f[16] = roll3;
  f[17] = roll7;
  f[18] = roll14;
  f[19] = rollStd7;
  f[20] = delayDiff1;
  f[21] = sunriseDiff1;

  return f;
}

export class SunlightDelayModel {
  private model: SGDRegressor;
  private history: Map<string, Observation[]>;
  private dirty = false;

  constructor(state?: PersistedState | null) {
    const loaded = state ?? loadStored();
    if (loaded) {
      this.model = SGDRegressor.fromJSON(loaded.model);
      this.history = new Map(Object.entries(loaded.history));
    } else {
      this.model = new SGDRegressor({ nFeatures: FEATURE_COUNT });
      this.history = new Map();
    }
  }

  /** Predict tomorrow morning's sensor-hit time given today's astronomy input. */
  predict(input: SunlightInput): SunlightPrediction {
    const key = locationKey(input.latitude, input.longitude, input.elevationM);
    const history = this.history.get(key) ?? [];
    const features = buildFeatures(input, history);

    // Clamp to non-negative — the sun can't hit the sensor *before* it rises.
    const delaySeconds = Math.max(0, this.model.predict(features));
    const hitSeconds = input.sunriseSeconds + delaySeconds;

    const hitTime = new Date(input.date);
    hitTime.setHours(0, 0, 0, 0);
    hitTime.setTime(hitTime.getTime() + hitSeconds * 1000);

    return {
      delaySeconds,
      hitSeconds,
      hitTime,
      historyDepth: history.length,
    };
  }

  /**
   * Fold a real sensor reading into the model and the per-location lag
   * history. `actualHitSeconds` is seconds since local midnight at which the
   * sensor first registered direct light.
   *
   * Idempotent per (location, civil day): re-observing the same day overwrites
   * the prior entry instead of duplicating it. This keeps lag features clean
   * if the caller fires `observe()` more than once before the next sunrise.
   */
  observe(input: SunlightInput, actualHitSeconds: number): void {
    const key = locationKey(input.latitude, input.longitude, input.elevationM);
    const history = this.history.get(key) ?? [];

    // Features are computed against the history *before* today, so the lag
    // values match what `predict()` would have produced for this same input.
    const features = buildFeatures(input, history);
    const actualDelay = actualHitSeconds - input.sunriseSeconds;

    this.model.partialFit(features, actualDelay);

    const today = dayKey(input.date);
    const existingIdx = history.findIndex((o) => o.day === today);
    const entry: Observation = {
      day: today,
      sunriseSec: input.sunriseSeconds,
      hitSec: actualHitSeconds,
      delaySec: actualDelay,
    };
    if (existingIdx >= 0) {
      history[existingIdx] = entry;
    } else {
      history.push(entry);
      if (history.length > MAX_HISTORY) history.shift();
    }
    this.history.set(key, history);
    this.dirty = true;
  }

  /** Persist current weights + history to localStorage. No-op if unchanged. */
  persist(): void {
    if (!this.dirty) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.toState()));
      this.dirty = false;
    } catch {
      // Storage full / unavailable (private mode) — keep running in-memory.
    }
  }

  /** Discard learned weights AND history. Useful for "forget this room". */
  reset(): void {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
    this.model = new SGDRegressor({ nFeatures: FEATURE_COUNT });
    this.history = new Map();
    this.dirty = false;
  }

  /** Summary stats for UI / debugging. */
  stats(): { nUpdates: number; nSeen: number; locations: number; totalHistory: number } {
    let total = 0;
    for (const h of this.history.values()) total += h.length;
    return {
      nUpdates: this.model.nUpdates,
      nSeen: this.model.nSeen,
      locations: this.history.size,
      totalHistory: total,
    };
  }

  private toState(): PersistedState {
    const history: Record<string, Observation[]> = {};
    for (const [k, v] of this.history.entries()) history[k] = v;
    return { model: this.model.toJSON(), history };
  }
}

function loadStored(): PersistedState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedState;
    if (parsed?.model?.weights && parsed.model.nFeatures === FEATURE_COUNT) {
      return parsed;
    }
  } catch {
    /* corrupt entry — ignore and start fresh */
  }
  return null;
}
