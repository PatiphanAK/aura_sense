<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from "vue";
import { storeToRefs } from "pinia";
import AppIcon from "@/components/AppIcon.vue";
import { useMicStream } from "@/composables/useMicStream";
import { useSleepStore } from "@/stores/sleep";
import { useLocationStore } from "@/stores/location";
import { sunTimes, roomSunlight } from "@/composables/sun";
import { queryRange } from "@/services/metrics";
import { SunlightDelayModel, type SunlightPrediction } from "@/ml/sunlightDelayModel";
import { computeSleepScore, type SleepScore } from "@/composables/sleepScore";
import type { SleepStage } from "@/stores/sleep";
import {
  publishSleepRating,
  publishSleepSummary,
  startSleepCycleStream,
  startSleepHrStream,
  type SleepCycleStreamer,
  type SleepHrStreamer,
} from "@/services/sleepMqtt";

type Rating = 1 | 2 | 3 | 4 | 5;

const mic = useMicStream();
const sleepStore = useSleepStore();
const location = useLocationStore();

const { cycles, movement, currentSession, windowAzimuth } = storeToRefs(sleepStore);

const tracking = ref(false);
const paused = ref(false);
const startedAt = ref<number | null>(null);
const elapsed = ref(0); // seconds
const showRatingModal = ref(false);
const userRating = ref<Rating | null>(null);
const hoverRating = ref<Rating | null>(null);
let timer: number | undefined;
let cycleStreamer: SleepCycleStreamer | null = null;
let hrStreamer: SleepHrStreamer | null = null;

const display = computed(() => {
  const s = elapsed.value;
  const h = String(Math.floor(s / 3600)).padStart(2, "0");
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const sec = String(s % 60).padStart(2, "0");
  return `${h}:${m}:${sec}`;
});

// Progress around the ring against an 8-hour goal.
const GOAL_SECONDS = 8 * 3600;
const RING_CIRCUMFERENCE = 2 * Math.PI * 120;
const progress = computed(() => Math.min(elapsed.value / GOAL_SECONDS, 1));
const ringDash = computed(
  () => `${progress.value * RING_CIRCUMFERENCE} ${RING_CIRCUMFERENCE}`,
);

// Precomputed `0.5 + 0.5 * sin(i)` for the 5 mic-wave bars so the template
// doesn't recompute sin() every audio-level tick (~60 Hz × 5 bars).
const BAR_PHASE = Object.freeze([
  0.5 + 0.5 * Math.sin(1),
  0.5 + 0.5 * Math.sin(2),
  0.5 + 0.5 * Math.sin(3),
  0.5 + 0.5 * Math.sin(4),
  0.5 + 0.5 * Math.sin(5),
]);

// Guards against the first-click race: mic.start() shows a browser permission
// popup on the very first session, and a second tap while that popup is open
// would otherwise re-enter the start path and undo it. We block re-entry by
// pinning `starting` until mic.start() resolves. Pause→resume reuses the same
// guard because resume also goes through mic.start().
let starting = false;

/** Open mic + start the 1 Hz cycle/hr streamers anchored at `startedAt.value`. */
async function openStreams(): Promise<boolean> {
  if (!mic.recording.value) {
    await mic.start();
    // Only abort if the mic itself failed — start()'s catch calls stop() and
    // flips recording=false on real failures (permission denied, device busy).
    // Don't gate on mic.error.value: the MQTT client also writes to it from a
    // separate channel while getUserMedia is awaiting the permission prompt,
    // so a broker hiccup would otherwise block tracking even though the mic
    // started fine.
    if (!mic.recording.value) return false;
  }
  if (startedAt.value === null) return false;
  timer = window.setInterval(() => {
    if (startedAt.value) elapsed.value = Math.floor((Date.now() - startedAt.value) / 1000);
  }, 1000);
  cycleStreamer?.stop();
  cycleStreamer = startSleepCycleStream(startedAt.value);
  hrStreamer?.stop();
  hrStreamer = startSleepHrStream();
  return true;
}

/** Stop mic + the 1 Hz streamers, but leave `elapsed`/`startedAt` intact. */
function closeStreams(): void {
  clearInterval(timer);
  timer = undefined;
  if (mic.recording.value) mic.stop();
  cycleStreamer?.stop();
  cycleStreamer = null;
  hrStreamer?.stop();
  hrStreamer = null;
}

async function startSession() {
  if (starting || tracking.value) return;
  starting = true;
  try {
    // Anchor `startedAt` so the next tick puts elapsed back at 0.
    const now = Date.now();
    startedAt.value = now - elapsed.value * 1000;
    if (!(await openStreams())) {
      startedAt.value = null;
      return;
    }
    tracking.value = true;
    paused.value = false;
  } finally {
    starting = false;
  }
}

/** Pause the running session, or resume from a pause. Re-uses the start guard. */
async function pauseToggle() {
  if (!tracking.value || starting) return;
  if (paused.value) {
    starting = true;
    try {
      // Re-anchor startedAt so elapsed continues from where we paused — mic
      // stop/start is essentially instantaneous after the first permission grant.
      startedAt.value = Date.now() - elapsed.value * 1000;
      if (!(await openStreams())) return;
      paused.value = false;
    } finally {
      starting = false;
    }
  } else {
    closeStreams();
    paused.value = true;
  }
}

/**
 * End the session: emit the summary, prompt for a rating, then reset the timer
 * so the next session starts at 0:00:00. Pre-fix bug: elapsed/startedAt were
 * left in place, so a subsequent start resumed the previous run instead of
 * beginning a fresh one.
 */
function stopAndSave() {
  if (!tracking.value) return;
  const startedAtMs = startedAt.value;
  const totalElapsed = elapsed.value;

  closeStreams();
  tracking.value = false;
  paused.value = false;

  if (startedAtMs !== null && totalElapsed > 0) {
    const endedAt = Date.now();
    const hours = totalElapsed / 3600;
    sleepStore.recordSession(hours, startedAtMs, endedAt);
    void computeQualityScore();
    void publishSleepSummary({
      hours: Number(hours.toFixed(2)),
      movement: movement.value.events,
      timestampSec: Math.floor(endedAt / 1000),
    });
    userRating.value = null;
    hoverRating.value = null;
    showRatingModal.value = true;
  }

  // Reset the ring/timer so the next "เริ่มนอน" starts fresh at 0:00:00.
  elapsed.value = 0;
  startedAt.value = null;
}

function submitRating(r: Rating) {
  userRating.value = r;
  void publishSleepRating(r);
  showRatingModal.value = false;
}

function dismissRating() {
  showRatingModal.value = false;
}

function reset() {
  closeStreams();
  tracking.value = false;
  paused.value = false;
  elapsed.value = 0;
  startedAt.value = null;
  sleepStore.clearSession();
  sleepScore.value = null;
  scoreLoading.value = false;
}

onUnmounted(closeStreams);

// ── Sleep stage palette ────────────────────────────────────────────────────
const STAGE_COLOR: Record<SleepStage, string> = {
  awake: "#f87171",
  rem: "#a78bfa",
  light: "#7c8cf0",
  deep: "#4f5680",
};
const STAGE_LABEL: Record<SleepStage, string> = {
  awake: "ตื่น",
  rem: "REM",
  light: "หลับตื้น",
  deep: "หลับลึก",
};

function fmtTime(d: Date | null): string {
  return d ? d.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" }) : "—";
}

// ── HR + movement sparkline geometry ───────────────────────────────────────
// Single-pass min/max + preallocated parts array. Avoids `Math.min(...series)`
// which both walks the array twice and can blow the call stack on long series.
function sparkPath(series: number[], width = 200, height = 48): string {
  const n = series.length;
  if (n === 0) return "";
  let min = series[0]!;
  let max = min;
  for (let i = 1; i < n; i++) {
    const v = series[i]!;
    if (v < min) min = v;
    else if (v > max) max = v;
  }
  const span = max - min || 1;
  const dx = n > 1 ? width / (n - 1) : 0;
  const parts = new Array<string>(n);
  for (let i = 0; i < n; i++) {
    const x = (i * dx).toFixed(1);
    const y = (height - ((series[i]! - min) / span) * height).toFixed(1);
    parts[i] = `${i === 0 ? "M" : "L"}${x},${y}`;
  }
  return parts.join(" ");
}

const movementPath = computed(() => sparkPath(movement.value.series));
const dbPath = computed(() => sparkPath(mic.dbSeries.value, 200, 32));

// ── Post-session quality score ─────────────────────────────────────────────
// Implements the 6-factor weighted score from sleep_quality_scoring_guide.md.
// Env factors (temperature/humidity/light) are averaged over the session
// window via queryRange; if those sensors are offline, scoreInputs.* are null
// and computeSleepScore() falls back to a neutral default for them.
const sleepScore = ref<SleepScore | null>(null);
const scoreLoading = ref(false);

/** Mean of a metric series over [start, end] seconds, or null if no samples. */
async function metricMean(query: string, start: number, end: number): Promise<number | null> {
  try {
    // 5-min step keeps a full-night window under ~96 samples while still
    // resolving short-lived disturbances like a light flick.
    const pts = await queryRange(query, start, end, "300s");
    if (pts.length === 0) return null;
    let sum = 0;
    for (const p of pts) sum += p.v;
    return sum / pts.length;
  } catch {
    return null;
  }
}

async function computeQualityScore(): Promise<void> {
  const s = currentSession.value;
  if (!s) {
    sleepScore.value = null;
    return;
  }

  scoreLoading.value = true;
  const startSec = Math.floor(s.startedAt / 1000);
  const endSec = Math.floor(s.endedAt / 1000);

  const [temp, humidity, lux] = await Promise.all([
    metricMean("sensor_temp_value", startSec, endSec),
    metricMean("sensor_humidity_value", startSec, endSec),
    metricMean("sensor_light_value", startSec, endSec),
  ]);

  sleepScore.value = computeSleepScore({
    hours: s.hours,
    movementPerHour: movement.value.perHour,
    temperatureC: temp,
    humidityPct: humidity,
    lightLux: lux,
  });
  scoreLoading.value = false;
}

// ── Tomorrow's sunrise + sunlight-into-room prediction ────────────────────
const tomorrowSunrise = computed(() => {
  const c = location.coords;
  if (!c) return null;
  const t = new Date();
  t.setDate(t.getDate() + 1);
  return sunTimes(t, c.lat, c.lng)?.sunrise ?? null;
});

const sunlightForecast = computed(() => {
  const c = location.coords;
  if (!c) return null;
  // Start the forecast from tonight so the next sunrise is included.
  const from = new Date();
  from.setHours(20, 0, 0, 0);
  return roomSunlight(from, c.lat, c.lng, windowAzimuth.value, 90);
});

const COMPASS_OPTS: Array<{ value: number; label: string }> = [
  { value: 0, label: "เหนือ (N)" },
  { value: 45, label: "ตะวันออกเฉียงเหนือ (NE)" },
  { value: 90, label: "ตะวันออก (E)" },
  { value: 135, label: "ตะวันออกเฉียงใต้ (SE)" },
  { value: 180, label: "ใต้ (S)" },
  { value: 225, label: "ตะวันตกเฉียงใต้ (SW)" },
  { value: 270, label: "ตะวันตก (W)" },
  { value: 315, label: "ตะวันตกเฉียงเหนือ (NW)" },
];

const sunlightDuration = computed(() => {
  const f = sunlightForecast.value;
  if (!f || !f.durationMin) return "—";
  const h = Math.floor(f.durationMin / 60);
  const m = Math.round(f.durationMin % 60);
  return h > 0 ? `${h} ชม. ${m} นาที` : `${m} นาที`;
});

function requestLocation() {
  location.request();
}

// ── Online ML: learn the *delay* between astronomical sunrise and when the
// room light sensor actually sees direct light. The astronomy is a geometric
// upper bound; the model learns the room-specific correction (obstructions,
// drapes, season-dependent sun angle) from past nights and gets sharper over
// time. Model + Welford stats persist to localStorage across sessions.
const sunlightModel = new SunlightDelayModel();

/** Sustained-light threshold (lux) and run length used to detect "first light". */
const LIGHT_THRESHOLD_LUX = 200;
const LIGHT_RUN_SAMPLES = 3; // 3 × 60s = 3 min sustained

function secondsSinceLocalMidnight(date: Date): number {
  return date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds();
}

const mlPrediction = ref<SunlightPrediction | null>(null);

function recomputePrediction(): void {
  const c = location.coords;
  if (!c) {
    mlPrediction.value = null;
    return;
  }
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const sunrise = sunTimes(tomorrow, c.lat, c.lng)?.sunrise;
  if (!sunrise) {
    mlPrediction.value = null;
    return;
  }
  mlPrediction.value = sunlightModel.predict({
    date: tomorrow,
    latitude: c.lat,
    longitude: c.lng,
    elevationM: 0,
    sunriseSeconds: secondsSinceLocalMidnight(sunrise),
  });
}

/**
 * Pull yesterday's light-sensor series and, if the room actually got direct
 * sunlight, fold it back into the model. Idempotent per (location, civil day)
 * — `SunlightDelayModel.observe()` overwrites same-day entries — so calling
 * this on every mount is safe.
 */
async function observeYesterday(): Promise<void> {
  const c = location.coords;
  if (!c) return;

  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  yesterday.setHours(0, 0, 0, 0);
  const ySunrise = sunTimes(yesterday, c.lat, c.lng)?.sunrise;
  if (!ySunrise) return;

  // Query midnight → noon yesterday at 1-min step. Sunrise hits land in that
  // window even at the latitude extremes we plausibly care about.
  const startSec = Math.floor(yesterday.getTime() / 1000);
  const endSec = startSec + 12 * 3600;

  let points;
  try {
    points = await queryRange("sensor_light_value", startSec, endSec, "60s");
  } catch {
    // Sensor backend offline — keep using cold-start defaults.
    return;
  }
  if (points.length === 0) return;

  // First sustained crossing of the threshold — single-sample spikes (e.g. a
  // phone screen flashing past the sensor) shouldn't count as "the sun is up".
  let hit: number | null = null;
  for (let i = 0; i <= points.length - LIGHT_RUN_SAMPLES; i++) {
    let ok = true;
    for (let j = 0; j < LIGHT_RUN_SAMPLES; j++) {
      if (points[i + j]!.v < LIGHT_THRESHOLD_LUX) {
        ok = false;
        break;
      }
    }
    if (ok) {
      hit = points[i]!.t;
      break;
    }
  }
  if (hit === null) return;

  const hitSec = secondsSinceLocalMidnight(new Date(hit));
  const ySunriseSec = secondsSinceLocalMidnight(ySunrise);
  // Discard physically impossible hits (sensor reset glitches, etc).
  if (hitSec < ySunriseSec - 600) return;

  sunlightModel.observe(
    {
      date: yesterday,
      latitude: c.lat,
      longitude: c.lng,
      elevationM: 0,
      sunriseSeconds: ySunriseSec,
    },
    hitSec,
  );
  sunlightModel.persist();
  recomputePrediction();
}

onMounted(() => {
  recomputePrediction();
  void observeYesterday();
});

// Re-predict when the GPS fix lands or changes — the location is part of the
// model's lag-history key, and tomorrow's sunrise depends on it directly.
watch(
  () => location.coords,
  () => {
    recomputePrediction();
    void observeYesterday();
  },
);

onUnmounted(() => {
  sunlightModel.persist();
});

const mlPredictionLabel = computed(() => {
  const p = mlPrediction.value;
  if (!p) return null;
  return p.hitTime.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" });
});

const mlPredictionNote = computed(() => {
  const p = mlPrediction.value;
  if (!p) return "";
  if (p.historyDepth === 0) return "ยังไม่มีข้อมูลในห้องนี้ — ใช้ค่าเริ่มต้น";
  return `เรียนรู้จาก ${p.historyDepth} วันก่อนหน้า`;
});
</script>

<template>
  <div class="mx-auto flex min-h-screen max-w-md flex-col px-5 pt-12 md:max-w-4xl md:px-8">
    <header class="mb-6 text-center md:text-left">
      <h1 class="text-2xl font-bold">🌙 โหมดการนอน</h1>
      <p class="text-sm text-muted">
        {{
          !tracking
            ? "✅ พร้อมเริ่มบันทึก"
            : paused
              ? "⏸ พักไว้ชั่วคราว"
              : "🔴 กำลังติดตามการนอน…"
        }}
      </p>
    </header>

    <div class="flex flex-col items-center">
      <!-- Timer ring -->
      <div class="relative h-72 w-72">
        <svg viewBox="0 0 280 280" class="h-full w-full -rotate-90">
          <circle cx="140" cy="140" r="120" fill="none" class="stroke-border" stroke-width="14" />
          <circle
            cx="140"
            cy="140"
            r="120"
            fill="none"
            stroke="url(#grad)"
            stroke-width="14"
            stroke-linecap="round"
            :stroke-dasharray="ringDash"
            class="transition-all duration-1000 ease-linear"
          />
          <defs>
            <linearGradient id="grad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" style="stop-color: var(--c-accent)" />
              <stop offset="100%" style="stop-color: var(--c-accent2)" />
            </linearGradient>
          </defs>
        </svg>
        <div class="absolute inset-0 flex flex-col items-center justify-center">
          <AppIcon
            name="moon"
            class="mb-3 h-10 w-10 text-accent"
            :class="tracking && !paused ? 'animate-pulse' : ''"
          />
          <p class="font-mono text-4xl font-bold tabular-nums">{{ display }}</p>
          <p class="mt-1 text-xs text-muted">เป้าหมาย 8 ชม.</p>
        </div>
      </div>

      <!-- Sound tracking visualization (active only while recording sleep) -->
      <div class="mt-6 flex flex-col items-center justify-center">
        <div v-if="mic.recording.value" class="flex items-center gap-1">
          <span
            v-for="(phase, i) in BAR_PHASE"
            :key="i"
            class="w-1.5 rounded-full bg-accent transition-all duration-150 ease-out"
            :style="{ height: `${8 + mic.level.value * 32 * phase}px` }"
          />
        </div>
        <p v-if="mic.recording.value" class="mt-2 text-xs text-muted">กำลังติดตามเสียง…</p>
        <p v-if="mic.error.value" class="mt-1 text-xs text-red-400">
          {{ mic.error.value }}
        </p>

        <!-- Mean-decibel live plot: on-device dB SPL (uncalibrated), 1 Hz,
             also streamed to the `avg_db` MQTT topic. -->
        <div
          v-if="mic.recording.value && mic.dbSeries.value.length > 0"
          class="mt-3 flex w-full max-w-xs items-center gap-3 rounded-2xl border border-border bg-surface/60 px-3 py-2"
        >
          <div class="flex shrink-0 items-baseline gap-1">
            <span class="font-mono text-xl font-bold tabular-nums">
              {{ mic.avgDb.value.toFixed(1) }}
            </span>
            <span class="text-[10px] text-muted">dB</span>
          </div>
          <svg
            viewBox="0 0 200 32"
            class="h-8 flex-1"
            preserveAspectRatio="none"
            aria-label="ระดับเสียงเฉลี่ยล่าสุด"
          >
            <path
              :d="dbPath"
              fill="none"
              stroke="var(--c-accent)"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </div>
      </div>

      <div class="mt-6 flex items-center gap-4">
        <!-- Idle: single start CTA. -->
        <button
          v-if="!tracking"
          type="button"
          class="flex items-center gap-2 rounded-full bg-gradient-to-r from-accent to-accent2 px-8 py-3 font-semibold text-white shadow-lg shadow-accent/30 transition active:scale-95"
          @click="startSession"
        >
          <AppIcon name="zap" class="h-5 w-5" />
          เริ่มนอน
        </button>

        <!-- Active session: pause/resume + stop-and-save. -->
        <template v-else>
          <button
            type="button"
            class="flex items-center gap-2 rounded-full border border-border px-6 py-3 text-sm transition active:scale-95"
            @click="pauseToggle"
          >
            <AppIcon :name="paused ? 'play' : 'pause'" class="h-5 w-5" />
            {{ paused ? "ดำเนินต่อ" : "พัก" }}
          </button>
          <button
            type="button"
            class="flex items-center gap-2 rounded-full bg-surface px-8 py-3 font-semibold text-text ring-1 ring-border transition active:scale-95"
            @click="stopAndSave"
          >
            <AppIcon name="check" class="h-5 w-5" />
            หยุดและบันทึก
          </button>
        </template>
      </div>
    </div>

    <!-- Sleep analytics: cycles, movement -->
    <section class="mt-10">
      <h2 class="mb-3 text-lg font-semibold">
        {{ currentSession ? "🧠 รายละเอียดการนอนรอบนี้" : "🧠 รายละเอียดการนอนเมื่อคืน" }}
      </h2>
      <div class="grid gap-4 md:grid-cols-2">
        <!-- Sleep cycles + hypnogram -->
        <article class="rounded-3xl border border-border bg-surface p-5">
          <div class="mb-3 flex items-center gap-2 text-sm text-muted">
            <AppIcon name="cycle" class="h-4 w-4 text-accent" />
            sleep_cycle
          </div>
          <p class="text-3xl font-bold leading-none">{{ cycles.count }}</p>
          <p class="mt-1 text-xs text-muted">รอบ · เฉลี่ย {{ cycles.avgMin }} นาที/รอบ</p>

          <div
            class="mt-4 flex h-7 w-full overflow-hidden rounded-md ring-1 ring-border"
            :aria-label="`hypnogram, ${cycles.hypnogram.length} segments`"
          >
            <span
              v-for="(stage, i) in cycles.hypnogram"
              :key="i"
              class="h-full flex-1"
              :style="{ background: STAGE_COLOR[stage] }"
              :title="STAGE_LABEL[stage]"
            />
          </div>
          <div class="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-muted">
            <div v-for="(label, key) in STAGE_LABEL" :key="key" class="flex items-center gap-1.5">
              <span
                class="inline-block h-2 w-2 rounded-full"
                :style="{ background: STAGE_COLOR[key as SleepStage] }"
              />
              {{ label }}
            </div>
          </div>
        </article>

        <!-- Movement -->
        <article class="rounded-3xl border border-border bg-surface p-5">
          <div class="mb-3 flex items-center gap-2 text-sm text-muted">
            <AppIcon name="wave" class="h-4 w-4 text-accent" />
            sleep_movement
          </div>
          <div class="flex items-baseline gap-2">
            <p class="text-3xl font-bold leading-none tabular-nums">
              {{ movement.events }}
            </p>
            <span class="text-xs text-muted">ครั้ง</span>
          </div>
          <p class="mt-1 text-xs text-muted">เฉลี่ย {{ movement.perHour }} ครั้ง/ชั่วโมง</p>
          <svg
            viewBox="0 0 200 48"
            class="mt-4 h-12 w-full"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path
              :d="movementPath"
              fill="none"
              stroke="var(--c-accent2)"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
          <p class="mt-1 text-[11px] text-faint">
            ตลอด {{ movement.series.length }} ชั่วโมงของการนอน
          </p>
        </article>
      </div>
    </section>

    <!-- 5-star sleep quality rating — only after a tracked session.
         Sub-scores follow sleep_quality_scoring_guide.md exactly. -->
    <section v-if="currentSession" class="mt-8">
      <h2 class="mb-3 text-lg font-semibold">🌟 คะแนนคุณภาพการนอน</h2>
      <article
        class="rounded-3xl border border-border bg-gradient-to-br from-accent/15 to-accent2/15 p-6"
      >
        <div v-if="scoreLoading" class="text-sm text-muted">กำลังคำนวณคะแนน…</div>

        <div v-else-if="sleepScore" class="space-y-5">
          <div class="flex flex-col items-center gap-2">
            <div class="flex items-center gap-1" :aria-label="`${sleepScore.stars} จาก 5 ดาว`">
              <span
                v-for="i in 5"
                :key="i"
                class="text-3xl"
                :class="i <= sleepScore.stars ? 'text-amber-300' : 'text-border'"
                >★</span
              >
            </div>
            <p class="text-center">
              <span class="font-mono text-5xl font-bold tabular-nums">{{ sleepScore.total }}</span>
              <span class="ml-1 text-sm text-muted">/ 100</span>
            </p>
            <p class="text-sm font-semibold text-accent">{{ sleepScore.band }}</p>
          </div>

          <div class="grid grid-cols-2 gap-2 text-xs md:grid-cols-3">
            <div class="rounded-xl bg-bg/60 px-3 py-2 ring-1 ring-border">
              <p class="text-muted">ระยะเวลานอน · 30%</p>
              <p class="mt-0.5 font-mono text-lg font-bold tabular-nums">
                {{ sleepScore.sub.duration }}
              </p>
            </div>
            <div class="rounded-xl bg-bg/60 px-3 py-2 ring-1 ring-border">
              <p class="text-muted">รอบการนอน · 20%</p>
              <p class="mt-0.5 font-mono text-lg font-bold tabular-nums">
                {{ sleepScore.sub.cycle }}
              </p>
            </div>
            <div class="rounded-xl bg-bg/60 px-3 py-2 ring-1 ring-border">
              <p class="text-muted">การขยับ · 20%</p>
              <p class="mt-0.5 font-mono text-lg font-bold tabular-nums">
                {{ sleepScore.sub.movement }}
              </p>
            </div>
            <div class="rounded-xl bg-bg/60 px-3 py-2 ring-1 ring-border">
              <p class="text-muted">อุณหภูมิ · 10%</p>
              <p class="mt-0.5 font-mono text-lg font-bold tabular-nums">
                {{ sleepScore.sub.temperature }}
              </p>
            </div>
            <div class="rounded-xl bg-bg/60 px-3 py-2 ring-1 ring-border">
              <p class="text-muted">ความชื้น · 10%</p>
              <p class="mt-0.5 font-mono text-lg font-bold tabular-nums">
                {{ sleepScore.sub.humidity }}
              </p>
            </div>
            <div class="rounded-xl bg-bg/60 px-3 py-2 ring-1 ring-border">
              <p class="text-muted">แสงห้อง · 10%</p>
              <p class="mt-0.5 font-mono text-lg font-bold tabular-nums">
                {{ sleepScore.sub.light }}
              </p>
            </div>
          </div>

          <p v-if="sleepScore.envFallback" class="text-[11px] text-faint">
            * ใช้ค่ามาตรฐานสำหรับปัจจัยที่ไม่มีข้อมูลเซ็นเซอร์ในช่วงเวลานอน
          </p>
        </div>
      </article>
    </section>

    <!-- Sunrise + room sunlight forecast -->
    <section class="mt-8 mb-12">
      <h2 class="mb-3 text-lg font-semibold">🌅 พระอาทิตย์ขึ้นพรุ่งนี้</h2>

      <div v-if="!location.hasFix" class="rounded-3xl border border-border bg-surface p-5">
        <p class="text-sm text-muted">
          ต้องการตำแหน่ง GPS เพื่อคำนวณเวลาพระอาทิตย์ขึ้นและการพยากรณ์แสง
        </p>
        <button
          type="button"
          class="mt-3 rounded-full bg-accent px-5 py-2 text-sm font-semibold text-white transition active:scale-95"
          @click="requestLocation"
        >
          อนุญาตตำแหน่ง
        </button>
        <p v-if="location.error" class="mt-2 text-xs text-red-400">
          {{ location.error }}
        </p>
      </div>

      <div v-else class="grid gap-4 md:grid-cols-2">
        <!-- Tomorrow's sunrise -->
        <article
          class="rounded-3xl border border-border bg-gradient-to-br from-accent2/20 to-accent/20 p-5"
        >
          <div class="mb-3 flex items-center gap-2 text-sm text-muted">
            <AppIcon name="sunrise" class="h-4 w-4 text-accent" />
            พระอาทิตย์ขึ้น (พรุ่งนี้)
          </div>
          <p class="font-mono text-5xl font-bold leading-none tabular-nums">
            {{ fmtTime(tomorrowSunrise) }}
          </p>
          <p class="mt-2 text-xs text-muted">
            ตำแหน่ง: {{ location.coords?.lat.toFixed(3) }},
            {{ location.coords?.lng.toFixed(3) }}
          </p>
        </article>

        <!-- Room sunlight prediction -->
        <article class="rounded-3xl border border-border bg-surface p-5">
          <div class="mb-3 flex items-center justify-between">
            <div class="flex items-center gap-2 text-sm text-muted">
              <AppIcon name="window" class="h-4 w-4 text-accent" />
              พยากรณ์แสงเข้ามายังห้อง
            </div>
            <label class="flex items-center gap-2 text-xs text-muted">
              <AppIcon name="compass" class="h-3.5 w-3.5" />
              หน้าต่างหัน
              <select
                v-model.number="windowAzimuth"
                class="rounded-md border border-border bg-bg px-2 py-1 text-xs text-text"
              >
                <option v-for="o in COMPASS_OPTS" :key="o.value" :value="o.value">
                  {{ o.label }}
                </option>
              </select>
            </label>
          </div>

          <div v-if="sunlightForecast?.start" class="space-y-3">
            <div class="flex items-end justify-between">
              <div>
                <p class="text-xs text-muted">เริ่มมีแสง</p>
                <p class="font-mono text-3xl font-bold tabular-nums">
                  {{ fmtTime(sunlightForecast.start) }}
                </p>
              </div>
              <div class="text-right">
                <p class="text-xs text-muted">หมดแสง</p>
                <p class="font-mono text-3xl font-bold tabular-nums">
                  {{ fmtTime(sunlightForecast.end) }}
                </p>
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-2 text-xs text-muted">
              <span class="rounded-full bg-accent/10 px-2.5 py-1 text-accent">
                ☀️ แสงพีค {{ fmtTime(sunlightForecast.peak) }}
              </span>
              <span class="rounded-full bg-bg px-2.5 py-1 ring-1 ring-border">
                ⏱ ระยะ {{ sunlightDuration }}
              </span>
              <span class="rounded-full bg-bg px-2.5 py-1 ring-1 ring-border">
                ⛰ มุมเงย {{ sunlightForecast.peakAltitude.toFixed(0) }}°
              </span>
            </div>

            <div
              v-if="mlPredictionLabel"
              class="mt-2 flex items-center justify-between rounded-xl bg-accent2/10 px-3 py-2 ring-1 ring-accent2/30"
            >
              <div>
                <p class="text-[11px] uppercase tracking-wide text-accent2">
                  🤖 AI คาดการณ์แสงเข้าเซ็นเซอร์
                </p>
                <p class="font-mono text-xl font-bold tabular-nums">
                  {{ mlPredictionLabel }}
                </p>
              </div>
              <p class="max-w-[10rem] text-right text-[11px] text-muted">
                {{ mlPredictionNote }}
              </p>
            </div>

            <p class="text-[11px] text-faint">
              คำนวณจากตำแหน่งดวงอาทิตย์ ในมุมมอง ±90° ของหน้าต่าง
            </p>
          </div>
          <p v-else class="text-sm text-muted">
            ไม่มีแสงตรงเข้าหน้าต่างในทิศนี้ภายใน 24 ชั่วโมงข้างหน้า
          </p>
        </article>
      </div>
    </section>

    <!-- Post-stop user rating modal: asks the sleeper to rate the night 1–5
         stars. Mounts only after a tracked session (≥1 min) ended. -->
    <div
      v-if="showRatingModal"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rating-title"
      @click.self="dismissRating"
    >
      <div class="mx-5 w-full max-w-sm rounded-3xl border border-border bg-surface p-6 shadow-2xl">
        <h3 id="rating-title" class="text-center text-lg font-semibold">
          คุณให้คะแนนการนอนคืนนี้เท่าไหร่?
        </h3>
        <p class="mt-1 text-center text-xs text-muted">เลือก 1 ถึง 5 ดาว</p>

        <div
          class="mt-5 flex items-center justify-center gap-2"
          @mouseleave="hoverRating = null"
        >
          <button
            v-for="i in [1, 2, 3, 4, 5] as Rating[]"
            :key="i"
            type="button"
            class="text-4xl transition active:scale-90"
            :class="
              i <= (hoverRating ?? userRating ?? 0) ? 'text-amber-300' : 'text-border'
            "
            :aria-label="`${i} ดาว`"
            @mouseenter="hoverRating = i"
            @focus="hoverRating = i"
            @click="submitRating(i)"
          >
            ★
          </button>
        </div>

        <button
          type="button"
          class="mt-6 w-full rounded-full border border-border px-4 py-2 text-sm text-muted transition active:scale-95"
          @click="dismissRating"
        >
          ข้าม
        </button>
      </div>
    </div>
  </div>
</template>
