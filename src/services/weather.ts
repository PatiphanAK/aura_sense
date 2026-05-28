// Thin client for the Open-Meteo forecast API (https://open-meteo.com/).
// Free, key-less, and CORS-enabled, so it's called straight from the browser —
// no dev proxy needed (unlike the VictoriaMetrics "/vm" base in metrics.ts).

/** Forecast API origin; overridable for self-hosted Open-Meteo instances. */
const BASE = import.meta.env.VITE_WEATHER_BASE ?? "https://api.open-meteo.com/v1";

export interface CurrentWeather {
  /** Observation time in epoch milliseconds. */
  t: number;
  /** Air temperature at 2 m, °C. */
  temperature: number;
  /** "Feels-like" temperature at 2 m, °C. */
  apparentTemperature: number;
  /** Relative humidity at 2 m, %. */
  humidity: number;
  /** Wind speed at 10 m, km/h. */
  windSpeed: number;
  /** True while it's night at the location (drives day/night icons). */
  isDay: boolean;
  /** WMO weather interpretation code; see weatherCodeInfo(). */
  weatherCode: number;
}

interface ForecastResponse {
  current?: {
    time: string;
    temperature_2m: number;
    apparent_temperature: number;
    relative_humidity_2m: number;
    wind_speed_10m: number;
    is_day: number;
    weather_code: number;
  };
}

/**
 * Current conditions for the given GPS fix (decimal degrees).
 * Times come back in the location's own timezone (`timezone=auto`).
 */
export async function currentWeather(
  lat: number,
  lng: number,
  signal?: AbortSignal,
): Promise<CurrentWeather> {
  const url = new URL(`${BASE}/forecast`);
  url.searchParams.set("latitude", lat.toFixed(4));
  url.searchParams.set("longitude", lng.toFixed(4));
  url.searchParams.set("timezone", "auto");
  url.searchParams.set(
    "current",
    [
      "temperature_2m",
      "apparent_temperature",
      "relative_humidity_2m",
      "wind_speed_10m",
      "is_day",
      "weather_code",
    ].join(","),
  );

  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`เซิร์ฟเวอร์พยากรณ์อากาศตอบกลับ HTTP ${res.status}`);

  const json = (await res.json()) as ForecastResponse;
  const c = json.current;
  if (!c) throw new Error("ไม่พบข้อมูลสภาพอากาศปัจจุบัน");

  return {
    t: new Date(c.time).getTime(),
    temperature: c.temperature_2m,
    apparentTemperature: c.apparent_temperature,
    humidity: c.relative_humidity_2m,
    windSpeed: c.wind_speed_10m,
    isDay: c.is_day === 1,
    weatherCode: c.weather_code,
  };
}

/** Thai label + emoji for a WMO weather interpretation code. */
export function weatherCodeInfo(code: number): { label: string; emoji: string } {
  // https://open-meteo.com/en/docs#weathervariables — grouped to the nearest band.
  if (code === 0) return { label: "ท้องฟ้าแจ่มใส", emoji: "☀️" };
  if (code <= 2) return { label: "มีเมฆบางส่วน", emoji: "🌤️" };
  if (code === 3) return { label: "เมฆมาก", emoji: "☁️" };
  if (code <= 48) return { label: "หมอก", emoji: "🌫️" };
  if (code <= 57) return { label: "ฝนละออง", emoji: "🌦️" };
  if (code <= 67) return { label: "ฝนตก", emoji: "🌧️" };
  if (code <= 77) return { label: "หิมะตก", emoji: "🌨️" };
  if (code <= 82) return { label: "ฝนตกหนัก", emoji: "🌧️" };
  if (code <= 86) return { label: "หิมะตกหนัก", emoji: "❄️" };
  if (code <= 99) return { label: "พายุฝนฟ้าคะนอง", emoji: "⛈️" };
  return { label: "ไม่ทราบ", emoji: "🌡️" };
}
