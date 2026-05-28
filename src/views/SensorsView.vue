<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from "vue";
import { queryRange, type MetricPoint } from "@/services/metrics";
import SensorChart from "@/components/SensorChart.vue";
import { useDecibelMeter } from "@/composables/useDecibelMeter";
import { useWeatherStore } from "@/stores/weather";
import { useLocationStore } from "@/stores/location";

interface MetricMeta {
  key: string;
  label: string;
  emoji: string;
  unit: string;
  digits: number;
  /** Stored 0–1; display as a percentage. */
  percent?: boolean;
}

// The series queried in .claude/sensor.txt.
// Humidity is intentionally omitted here — the indoor sensor doesn't expose
// it, so the humidity card below pulls outdoor humidity from Open-Meteo via
// the GPS-driven weather store instead.
const METRICS: MetricMeta[] = [
  { key: "sensor_temp_value", label: "อุณหภูมิ", emoji: "🌡️", unit: "°C", digits: 1 },
  { key: "sensor_pressure_value", label: "ความกดอากาศ", emoji: "🔽", unit: "hPa", digits: 1 },
  {
    key: "sensor_altitude_value",
    label: "ความสูงจากระดับน้ำทะเล",
    emoji: "⛰️",
    unit: "ม.",
    digits: 1,
  },
  { key: "sensor_light_value", label: "แสงสว่าง", emoji: "💡", unit: "lx", digits: 0 },
  {
    key: "sensor_snoring_prob_value",
    label: "ความมั่นใจว่าเสียงนี้เป็นเสียงกรน",
    emoji: "😴",
    unit: "%",
    digits: 0,
    percent: true,
  },
];

interface RangeOpt {
  id: string;
  label: string;
  step: string;
  /** Live ranges end at "now" and auto-refresh; the sample range is fixed. */
  live: boolean;
  durationSec?: number;
}

// Default to the exact window captured in sensor.txt so data is shown on load.
const SAMPLE_START = Date.parse("2026-05-27T12:05:53Z") / 1000;
const SAMPLE_END = Date.parse("2026-05-27T12:08:35Z") / 1000;

const RANGES: RangeOpt[] = [
  { id: "sample", label: "ตัวอย่าง", step: "5s", live: false },
  { id: "15m", label: "15 นาที", step: "15s", live: true, durationSec: 15 * 60 },
  { id: "1h", label: "1 ชั่วโมง", step: "60s", live: true, durationSec: 60 * 60 },
  { id: "6h", label: "6 ชั่วโมง", step: "300s", live: true, durationSec: 6 * 3600 },
];

const active = ref<RangeOpt>(RANGES[0]!);
const data = ref<Record<string, MetricPoint[]>>({});
const loading = ref(false);
const error = ref("");
const updatedAt = ref<number | null>(null);

function windowFor(r: RangeOpt) {
  if (r.live) {
    const end = Date.now() / 1000;
    return { start: end - (r.durationSec ?? 900), end, step: r.step };
  }
  return { start: SAMPLE_START, end: SAMPLE_END, step: r.step };
}

let ctrl: AbortController | null = null;

async function load() {
  ctrl?.abort();
  ctrl = new AbortController();
  const { signal } = ctrl;
  const { start, end, step } = windowFor(active.value);

  loading.value = true;
  error.value = "";
  try {
    const results = await Promise.all(
      METRICS.map((m) => queryRange(m.key, start, end, step, signal)),
    );
    const next: Record<string, MetricPoint[]> = {};
    METRICS.forEach((m, i) => (next[m.key] = results[i] ?? []));
    data.value = next;
    updatedAt.value = Date.now();
  } catch (e) {
    if ((e as Error).name !== "AbortError") {
      error.value = e instanceof Error ? e.message : "โหลดข้อมูลไม่สำเร็จ";
    }
  } finally {
    loading.value = false;
  }
}

// Auto-refresh while a live range is selected.
let timer: number | undefined;
function setupRefresh() {
  clearInterval(timer);
  timer = active.value.live ? window.setInterval(load, 15_000) : undefined;
}

watch(active, () => {
  load();
  setupRefresh();
});
onMounted(() => {
  load();
  setupRefresh();
});
onUnmounted(() => {
  clearInterval(timer);
  ctrl?.abort();
});

interface Summary {
  latest: number;
  min: number;
  max: number;
  avg: number;
  first: MetricPoint;
  last: MetricPoint;
}

const summaries = computed<Record<string, Summary | null>>(() => {
  const out: Record<string, Summary | null> = {};
  for (const m of METRICS) {
    const pts = data.value[m.key] ?? [];
    if (!pts.length) {
      out[m.key] = null;
      continue;
    }
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    for (const p of pts) {
      if (p.v < min) min = p.v;
      if (p.v > max) max = p.v;
      sum += p.v;
    }
    out[m.key] = {
      latest: pts[pts.length - 1]!.v,
      min,
      max,
      avg: sum / pts.length,
      first: pts[0]!,
      last: pts[pts.length - 1]!,
    };
  }
  return out;
});

function fmt(m: MetricMeta, v: number) {
  return (m.percent ? v * 100 : v).toFixed(m.digits);
}

// ── Outdoor humidity (GPS → Open-Meteo) ───────────────────────────────────
// The indoor sensor doesn't report humidity, so this card falls back to the
// outdoor reading for the user's GPS location — a single current-conditions
// value, not a series, hence no chart.
const weather = useWeatherStore();
const location = useLocationStore();
const outdoorHumidity = computed(() => weather.current?.humidity ?? null);

// ── Ambient sound (on-device dB meter) ────────────────────────────────────
// Unlike the other cards, this metric is measured on the device's microphone
// rather than queried from the backend — same pipeline the sleep view uses
// for its avg_db plot, just without the MQTT publish and snore classifier.
const dbMeter = useDecibelMeter();

const dbSummary = computed(() => {
  const pts = dbMeter.dbSeries.value;
  if (pts.length === 0) return null;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (const p of pts) {
    if (p.v < min) min = p.v;
    if (p.v > max) max = p.v;
    sum += p.v;
  }
  return {
    latest: pts[pts.length - 1]!.v,
    min,
    max,
    avg: sum / pts.length,
    first: pts[0]!,
    last: pts[pts.length - 1]!,
  };
});

function hms(t: number) {
  return new Date(t).toLocaleTimeString("th-TH", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
</script>

<template>
  <div class="mx-auto w-full max-w-md px-5 pt-12 md:max-w-4xl md:px-8">
    <header class="mb-6">
      <h1 class="text-2xl font-bold">📡 เซ็นเซอร์</h1>
      <p class="text-sm text-muted">ข้อมูลเซ็นเซอร์ห้องนอนแบบเรียลไทม์</p>
    </header>

    <!-- Range presets -->
    <div class="mb-4 flex flex-wrap gap-2">
      <button
        v-for="r in RANGES"
        :key="r.id"
        type="button"
        class="rounded-full px-4 py-1.5 text-sm font-medium transition active:scale-95"
        :class="
          active.id === r.id
            ? 'bg-accent text-white shadow shadow-accent/30'
            : 'border border-border text-muted hover:text-text'
        "
        @click="active = r"
      >
        {{ r.label }}
      </button>
    </div>

    <!-- Status + refresh -->
    <div class="mb-5 flex items-center justify-between text-sm">
      <span v-if="loading" class="text-muted">⏳ กำลังโหลด…</span>
      <span v-else-if="error" class="text-red-600">⚠️ {{ error }}</span>
      <span v-else class="text-muted"> อัปเดตล่าสุด {{ updatedAt ? hms(updatedAt) : "—" }} </span>
      <div class="flex items-center gap-2">
        <span
          v-if="active.live"
          class="rounded-full bg-accent/10 px-2.5 py-0.5 text-xs font-semibold text-accent"
        >
          🔴 LIVE
        </span>
        <button
          type="button"
          class="rounded-full border border-border px-3 py-1 text-xs text-muted transition active:scale-95"
          @click="load"
        >
          ↻ รีเฟรช
        </button>
      </div>
    </div>

    <!-- Sensor cards -->
    <div class="grid gap-6 md:grid-cols-2">
      <section
        v-for="m in METRICS"
        :key="m.key"
        class="rounded-3xl border border-border bg-surface p-5"
      >
        <div class="mb-3 flex items-center justify-between">
          <div class="flex items-center gap-2">
            <span class="text-xl">{{ m.emoji }}</span>
            <h2 class="font-semibold">{{ m.label }}</h2>
          </div>
          <div v-if="summaries[m.key]" class="text-right">
            <span class="text-2xl font-bold tabular-nums">
              {{ fmt(m, summaries[m.key]!.latest) }}
            </span>
            <span class="ml-1 text-sm text-muted">{{ m.unit }}</span>
          </div>
        </div>

        <SensorChart :points="data[m.key] ?? []" />

        <div
          v-if="summaries[m.key]"
          class="mt-2 flex items-center justify-between text-[11px] text-faint"
        >
          <span>{{ hms(summaries[m.key]!.first.t) }}</span>
          <span class="text-muted">
            ต่ำ {{ fmt(m, summaries[m.key]!.min) }} · เฉลี่ย {{ fmt(m, summaries[m.key]!.avg) }} ·
            สูง {{ fmt(m, summaries[m.key]!.max) }} {{ m.unit }}
          </span>
          <span>{{ hms(summaries[m.key]!.last.t) }}</span>
        </div>
      </section>

      <!-- Outdoor humidity: GPS → Open-Meteo, since the indoor sensor lacks it. -->
      <section class="rounded-3xl border border-border bg-surface p-5">
        <div class="mb-3 flex items-center justify-between">
          <div class="flex items-center gap-2">
            <span class="text-xl">💧</span>
            <h2 class="font-semibold">ความชื้น</h2>
            <span
              class="rounded-full bg-accent/10 px-2 py-0.5 text-[10px] font-semibold text-accent"
            >
              กลางแจ้ง
            </span>
          </div>
          <div v-if="outdoorHumidity !== null" class="text-right">
            <span class="text-2xl font-bold tabular-nums">
              {{ outdoorHumidity.toFixed(0) }}
            </span>
            <span class="ml-1 text-sm text-muted">%</span>
          </div>
        </div>

        <div
          v-if="!location.hasFix"
          class="flex h-[140px] flex-col items-center justify-center gap-2 text-sm text-faint"
        >
          <p>ต้องการตำแหน่ง GPS เพื่อดึงข้อมูลความชื้นกลางแจ้ง</p>
          <button
            type="button"
            class="rounded-full bg-accent px-5 py-2 text-sm font-semibold text-white transition active:scale-95"
            @click="location.request()"
          >
            📍 อนุญาตตำแหน่ง
          </button>
          <p v-if="location.error" class="text-xs text-red-400">{{ location.error }}</p>
        </div>
        <div
          v-else-if="weather.loading && outdoorHumidity === null"
          class="flex h-[140px] items-center justify-center text-sm text-muted"
        >
          ⏳ กำลังโหลด…
        </div>
        <div
          v-else-if="weather.error"
          class="flex h-[140px] items-center justify-center text-sm text-red-400"
        >
          ⚠️ {{ weather.error }}
        </div>
        <div
          v-else-if="outdoorHumidity !== null"
          class="flex h-[140px] flex-col items-center justify-center gap-1 text-faint"
        >
          <span class="text-5xl font-bold tabular-nums text-text">
            {{ outdoorHumidity.toFixed(0) }}<span class="ml-1 text-2xl text-muted">%</span>
          </span>
          <span class="text-[11px]">
            อ้างอิงจาก Open-Meteo · ตำแหน่ง GPS ของคุณ
          </span>
        </div>

        <div
          v-if="outdoorHumidity !== null && weather.fetchedAt"
          class="mt-2 flex items-center justify-between text-[11px] text-faint"
        >
          <span>อัปเดต {{ hms(weather.fetchedAt) }}</span>
          <button
            type="button"
            class="text-muted underline-offset-2 hover:underline"
            @click="weather.refresh(true)"
          >
            ↻ รีเฟรช
          </button>
        </div>
      </section>

      <!-- Ambient sound: measured on-device, not from the backend. -->
      <section class="rounded-3xl border border-border bg-surface p-5">
        <div class="mb-3 flex items-center justify-between">
          <div class="flex items-center gap-2">
            <span class="text-xl">🔊</span>
            <h2 class="font-semibold">เสียงรอบตัว</h2>
            <span
              class="rounded-full bg-accent/10 px-2 py-0.5 text-[10px] font-semibold text-accent"
            >
              อุปกรณ์
            </span>
          </div>
          <div v-if="dbSummary" class="text-right">
            <span class="text-2xl font-bold tabular-nums">
              {{ dbSummary.latest.toFixed(1) }}
            </span>
            <span class="ml-1 text-sm text-muted">dB</span>
          </div>
        </div>

        <SensorChart v-if="dbMeter.recording.value" :points="dbMeter.dbSeries.value" />
        <div
          v-else
          class="flex h-[140px] flex-col items-center justify-center gap-2 text-sm text-faint"
        >
          <p>ต้องการสิทธิ์ไมโครโฟนเพื่อวัดเสียง</p>
          <button
            type="button"
            class="rounded-full bg-accent px-5 py-2 text-sm font-semibold text-white transition active:scale-95"
            @click="dbMeter.start()"
          >
            🎤 เริ่มวัดเสียง
          </button>
          <p v-if="dbMeter.error.value" class="text-xs text-red-400">
            {{ dbMeter.error.value }}
          </p>
        </div>

        <div v-if="dbSummary" class="mt-2 flex items-center justify-between text-[11px] text-faint">
          <span>{{ hms(dbSummary.first.t) }}</span>
          <span class="text-muted">
            ต่ำ {{ dbSummary.min.toFixed(1) }} · เฉลี่ย {{ dbSummary.avg.toFixed(1) }} · สูง
            {{ dbSummary.max.toFixed(1) }} dB
          </span>
          <span>{{ hms(dbSummary.last.t) }}</span>
        </div>

        <div v-if="dbMeter.recording.value" class="mt-2 text-right">
          <button
            type="button"
            class="text-[11px] text-muted underline-offset-2 hover:underline"
            @click="dbMeter.stop()"
          >
            หยุดวัด
          </button>
        </div>
      </section>
    </div>

    <p v-if="error" class="mt-5 text-center text-xs text-faint">
      ตรวจสอบว่าอุปกรณ์อยู่ในเครือข่ายเดียวกับเซิร์ฟเวอร์เซ็นเซอร์ (VITE_METRICS_TARGET)
    </p>
  </div>
</template>
