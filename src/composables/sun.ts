// Dependency-free solar math + time-of-day classification.
// Sunrise/sunset use the NOAA sunrise equation:
// https://en.wikipedia.org/wiki/Sunrise_equation

const DEG = Math.PI / 180;
const MIN = 60_000;

export interface SunTimes {
  sunrise: Date;
  sunset: Date;
}

export type Period = "dawn" | "day" | "dusk" | "night";

export interface PeriodInfo {
  period: Period;
  /** Local sunrise/sunset for `now`, or null when computed from the clock. */
  sunrise: Date | null;
  sunset: Date | null;
  /** How the period was determined. */
  source: "sun" | "clock";
}

/**
 * Sunrise and sunset for the given date at `lat`/`lng` (decimal degrees).
 * Returns null at extreme latitudes where the sun never rises or sets that day.
 */
export function sunTimes(date: Date, lat: number, lng: number): SunTimes | null {
  const jdate = date.getTime() / 86_400_000 + 2_440_587.5;
  const n = Math.round(jdate - 2_451_545.0 + 0.0008);
  const Jstar = n - lng / 360; // mean solar noon, longitude-corrected
  const M = (357.5291 + 0.985_600_28 * Jstar) % 360; // solar mean anomaly (deg)
  const Mr = M * DEG;
  const C =
    1.9148 * Math.sin(Mr) + 0.02 * Math.sin(2 * Mr) + 0.0003 * Math.sin(3 * Mr);
  const lambda = ((M + C + 180 + 102.9372) % 360) * DEG; // ecliptic longitude
  const Jtransit =
    2_451_545.0 + Jstar + 0.0053 * Math.sin(Mr) - 0.0069 * Math.sin(2 * lambda);
  const delta = Math.asin(Math.sin(lambda) * Math.sin(23.44 * DEG)); // declination
  const cosH =
    (Math.sin(-0.833 * DEG) - Math.sin(lat * DEG) * Math.sin(delta)) /
    (Math.cos(lat * DEG) * Math.cos(delta));
  if (cosH > 1 || cosH < -1) return null; // polar day / polar night

  const H = Math.acos(cosH) / DEG / 360; // hour angle as a fraction of a day
  const toDate = (j: number) => new Date((j - 2_440_587.5) * 86_400_000);
  return { sunrise: toDate(Jtransit - H), sunset: toDate(Jtransit + H) };
}

/**
 * Classify `now` into a time-of-day period. When `coords` are supplied the
 * boundaries follow real local sunrise/sunset; otherwise a fixed clock schedule
 * is used as a fallback.
 */
export function computePeriod(
  now: Date,
  coords: { lat: number; lng: number } | null,
): PeriodInfo {
  if (coords) {
    const sun = sunTimes(now, coords.lat, coords.lng);
    if (sun) {
      const t = now.getTime();
      const dawnStart = sun.sunrise.getTime() - 40 * MIN;
      const dayStart = sun.sunrise.getTime() + 70 * MIN;
      const duskStart = sun.sunset.getTime() - 60 * MIN;
      const nightStart = sun.sunset.getTime() + 40 * MIN;

      let period: Period;
      if (t < dawnStart) period = "night";
      else if (t < dayStart) period = "dawn";
      else if (t < duskStart) period = "day";
      else if (t < nightStart) period = "dusk";
      else period = "night";

      return { period, sunrise: sun.sunrise, sunset: sun.sunset, source: "sun" };
    }
  }

  const h = now.getHours() + now.getMinutes() / 60;
  let period: Period;
  if (h >= 5 && h < 7.5) period = "dawn";
  else if (h >= 7.5 && h < 17) period = "day";
  else if (h >= 17 && h < 19.5) period = "dusk";
  else period = "night";

  return { period, sunrise: null, sunset: null, source: "clock" };
}

export interface SunPosition {
  /** Degrees above the horizon. Negative means below the horizon. */
  altitude: number;
  /** Compass bearing in degrees, clockwise from north (0=N, 90=E, 180=S, 270=W). */
  azimuth: number;
}

/**
 * Apparent position of the sun for an observer at `lat`/`lng`. Uses the
 * low-precision NOAA almanac (~0.01° error) — enough to drive UI that shows
 * which way the sun is and how high it sits.
 */
export function sunPosition(date: Date, lat: number, lng: number): SunPosition {
  const n = date.getTime() / 86_400_000 + 2_440_587.5 - 2_451_545.0;
  const L = (280.46 + 0.985_647_4 * n) % 360; // mean longitude (deg)
  const g = ((357.528 + 0.985_600_3 * n) % 360) * DEG; // mean anomaly (rad)
  const lambda =
    (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG; // ecliptic longitude (rad)
  const epsilon = (23.439 - 0.000_000_4 * n) * DEG; // obliquity (rad)
  const ra = Math.atan2(Math.cos(epsilon) * Math.sin(lambda), Math.cos(lambda));
  const dec = Math.asin(Math.sin(epsilon) * Math.sin(lambda));

  const gmst = (280.460_618_37 + 360.985_647_366_29 * n) % 360;
  const lst = ((gmst + lng) % 360) * DEG;
  const ha = lst - ra;

  const latR = lat * DEG;
  const sinAlt =
    Math.sin(latR) * Math.sin(dec) +
    Math.cos(latR) * Math.cos(dec) * Math.cos(ha);
  const altitude = Math.asin(sinAlt) / DEG;

  const y = -Math.cos(dec) * Math.sin(ha);
  const x =
    Math.sin(dec) * Math.cos(latR) - Math.cos(dec) * Math.sin(latR) * Math.cos(ha);
  const azimuth = (Math.atan2(y, x) / DEG + 360) % 360;

  return { altitude, azimuth };
}

export interface RoomSunlight {
  /** First moment sunlight enters the window after `from`. */
  start: Date | null;
  /** Last moment sunlight still enters the window. */
  end: Date | null;
  /** When the sun is most directly aligned with the window. */
  peak: Date | null;
  /** Sun altitude (deg) at `peak`. */
  peakAltitude: number;
  /** Total minutes light falls into the room. */
  durationMin: number;
}

/**
 * Predict when direct sunlight will fall into a room over the next 24 h, given
 * the window's compass facing. The sun is considered to "enter" the room when
 * it's above the horizon AND its azimuth is within `fovDeg` of `windowAzimuth`.
 *
 * `windowAzimuth` is the direction the window faces (0=N, 90=E, 180=S, 270=W).
 * `fovDeg` is the half-angle of the window's field of view — 90° models a flat
 * window with no obstructions; smaller values model a recessed or shaded window.
 */
export function roomSunlight(
  from: Date,
  lat: number,
  lng: number,
  windowAzimuth: number,
  fovDeg = 90,
): RoomSunlight {
  const STEP_MIN = 5;
  const STEP_MS = STEP_MIN * MIN;
  const SAMPLES = (24 * 60) / STEP_MIN;

  let firstHit: number | null = null;
  let lastHit: number | null = null;
  let peakTime = 0;
  let bestAngle = Infinity;
  let peakAlt = 0;

  for (let i = 0; i < SAMPLES; i++) {
    const t = from.getTime() + i * STEP_MS;
    const pos = sunPosition(new Date(t), lat, lng);
    if (pos.altitude <= 0) continue;

    const diff = Math.abs(((pos.azimuth - windowAzimuth + 540) % 360) - 180);
    if (diff <= fovDeg) {
      if (firstHit === null) firstHit = t;
      lastHit = t;
      if (diff < bestAngle) {
        bestAngle = diff;
        peakTime = t;
        peakAlt = pos.altitude;
      }
    }
  }

  return {
    start: firstHit ? new Date(firstHit) : null,
    end: lastHit ? new Date(lastHit) : null,
    peak: peakTime ? new Date(peakTime) : null,
    peakAltitude: peakAlt,
    durationMin: firstHit && lastHit ? (lastHit - firstHit) / MIN + STEP_MIN : 0,
  };
}
