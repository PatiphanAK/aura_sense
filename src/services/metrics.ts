// Thin client for the VictoriaMetrics / Prometheus-compatible HTTP API.
// Mirrors the `query_range` calls in .claude/sensor.txt.

export interface MetricPoint {
  /** Sample timestamp in epoch milliseconds. */
  t: number;
  /** Sample value (NaN-safe: gaps are dropped). */
  v: number;
}

/** App-relative base for the metrics API; the dev server proxies "/vm". */
const BASE = import.meta.env.VITE_METRICS_BASE ?? "/vm";

interface QueryRangeResponse {
  status: string;
  data?: {
    result?: Array<{
      metric: Record<string, string>;
      values: Array<[number, string]>;
    }>;
  };
}

/**
 * Fetch a metric's samples over [start, end] at the given step.
 * @param query  PromQL/MetricsQL expression, e.g. "sensor_temp_value".
 * @param start  Range start in epoch seconds.
 * @param end    Range end in epoch seconds.
 * @param step   Resolution, e.g. "5s".
 */
export async function queryRange(
  query: string,
  start: number,
  end: number,
  step: string,
  signal?: AbortSignal,
): Promise<MetricPoint[]> {
  const url = new URL(`${BASE}/api/v1/query_range`, location.origin);
  url.searchParams.set("query", query);
  url.searchParams.set("start", String(Math.floor(start)));
  url.searchParams.set("end", String(Math.floor(end)));
  url.searchParams.set("step", step);

  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`เซิร์ฟเวอร์ตอบกลับ HTTP ${res.status}`);

  const json = (await res.json()) as QueryRangeResponse;
  // Take the first series; these sensors emit a single time series each.
  const series = json.data?.result?.[0];
  if (!series) return [];

  return series.values
    .map(([ts, val]): MetricPoint => ({ t: ts * 1000, v: Number(val) }))
    .filter((p) => Number.isFinite(p.v));
}
