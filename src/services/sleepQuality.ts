// Thin client for the sleep-quality endpoint at /yum1/ (proxied via "/yum").
// Each call returns a single sample for the trailing `windowHours` window.

import type { SleepQualityResponse } from "@/types/response";

const BASE = import.meta.env.VITE_SLEEP_QUALITY_BASE;

/** Fetch the latest sleep-quality score for the trailing `windowHours`. */
export async function fetchSleepQuality(
  windowHours = 10,
  signal?: AbortSignal,
): Promise<SleepQualityResponse> {
  const url = new URL(`${BASE}/yum1/`, location.origin);
  url.searchParams.set("window_hours", String(windowHours));

  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`เซิร์ฟเวอร์ตอบกลับ HTTP ${res.status}`);
  return (await res.json()) as SleepQualityResponse;
}
