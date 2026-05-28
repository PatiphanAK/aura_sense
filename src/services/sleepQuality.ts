// Thin client for the sleep-quality endpoints at /yum1/, /yum2/, /yum3/ …
// (proxied via "/yum"). Each call returns a single sample for the trailing
// `windowHours` window from the chosen endpoint.

import type { SleepQualityResponse } from "@/types/response";

const BASE = import.meta.env.VITE_SLEEP_QUALITY_BASE;

/** Fetch the latest sleep-quality score from `endpoint` (e.g. "yum1"). */
export async function fetchSleepQuality(
  endpoint: string,
  windowHours = 10,
  signal?: AbortSignal,
): Promise<SleepQualityResponse> {
  const url = new URL(`${BASE}/${endpoint}/`, location.origin);
  url.searchParams.set("window_hours", String(windowHours));

  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`เซิร์ฟเวอร์ตอบกลับ HTTP ${res.status}`);
  return (await res.json()) as SleepQualityResponse;
}
