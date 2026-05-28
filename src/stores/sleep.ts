import { ref, computed, watch } from "vue";
import { defineStore } from "pinia";
import {
  buildCycles,
  buildMovement,
  type SleepStage,
} from "@/composables/sleepSummary";

export type { SleepStage } from "@/composables/sleepSummary";

export interface SleepNight {
  /** ISO date, e.g. 2026-05-20 */
  date: string;
  /** Short Thai weekday label, e.g. "จ." */
  label: string;
  /** Total time asleep, in hours. */
  hours: number;
  /** Sleep quality score, 0-100. */
  score: number;
  /** Minutes spent in deep sleep. */
  deepMin: number;
  /** Minutes spent in REM sleep. */
  remMin: number;
  /** Times woken during the night. */
  awakenings: number;
}

/** Result of a sleep session the user actually tracked in-app. */
export interface SessionResult {
  /** Tracked sleep duration, in hours. */
  hours: number;
  /** Times woken during the session (0 = uninterrupted; reserved for later). */
  awakenings: number;
  /** Epoch ms the session started — used to query env sensors over the window. */
  startedAt: number;
  /** Epoch ms the session ended. */
  endedAt: number;
}

export interface SmartDevice {
  id: string;
  name: string;
  room: string;
  icon: string;
  on: boolean;
  /** Optional secondary reading, e.g. "21°C" or "ระดับ 3". */
  value?: string;
}

const WEEKDAYS = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];

/** Deterministic mock data for the last 7 nights, newest last. */
function generateWeek(): SleepNight[] {
  const seeds = [
    { hours: 6.2, score: 64, deep: 78, rem: 71, wake: 3 },
    { hours: 7.4, score: 81, deep: 96, rem: 88, wake: 1 },
    { hours: 5.8, score: 58, deep: 64, rem: 60, wake: 4 },
    { hours: 7.9, score: 88, deep: 108, rem: 95, wake: 1 },
    { hours: 6.9, score: 74, deep: 84, rem: 79, wake: 2 },
    { hours: 8.1, score: 91, deep: 116, rem: 101, wake: 0 },
    { hours: 7.1, score: 78, deep: 89, rem: 82, wake: 2 },
  ];
  const today = new Date("2026-05-26T00:00:00");
  return seeds.map((s, i) => {
    const d = new Date(today);
    d.setDate(today.getDate() - (seeds.length - 1 - i));
    return {
      date: d.toISOString().slice(0, 10),
      label: WEEKDAYS[d.getDay()] ?? "",
      hours: s.hours,
      score: s.score,
      deepMin: s.deep,
      remMin: s.rem,
      awakenings: s.wake,
    };
  });
}

const WINDOW_STORAGE_KEY = "sleepsmart.window-azimuth";

function loadWindowAzimuth(): number {
  try {
    const raw = localStorage.getItem(WINDOW_STORAGE_KEY);
    if (raw === null) return 90; // default: east-facing
    const n = Number(raw);
    return Number.isFinite(n) ? n : 90;
  } catch {
    return 90;
  }
}

export const useSleepStore = defineStore("sleep", () => {
  const week = ref<SleepNight[]>(generateWeek());

  const devices = ref<SmartDevice[]>([
    { id: "light", name: "ไฟห้องนอน", room: "ห้องนอน", icon: "bulb", on: false },
    { id: "ac", name: "เครื่องปรับอากาศ", room: "ห้องนอน", icon: "ac", on: true, value: "24°C" },
    { id: "curtain", name: "ม่านอัตโนมัติ", room: "ห้องนอน", icon: "curtain", on: false },
    { id: "diffuser", name: "เครื่องกระจายกลิ่น", room: "ห้องนอน", icon: "mist", on: true, value: "ลาเวนเดอร์" },
    { id: "noise", name: "เสียงไวท์นอยส์", room: "ห้องนอน", icon: "sound", on: false, value: "ฝนตก" },
  ]);

  const empty: SleepNight = {
    date: "",
    label: "",
    hours: 0,
    score: 0,
    deepMin: 0,
    remMin: 0,
    awakenings: 0,
  };

  const lastNight = computed(
    () => week.value[week.value.length - 1] ?? empty,
  );

  /**
   * Result of the most recent in-app tracked session, or null until one
   * completes. The view uses it to gate the post-session summary (cycles +
   * sleep_hr + 5-star rating) so we never display estimates without a
   * matching session.
   */
  const currentSession = ref<SessionResult | null>(null);

  /**
   * Cycles + movement source from the tracked session when one exists, else
   * fall back to the historical "last night" mock so the existing dashboard
   * panels keep populating on first load.
   */
  const cycles = computed(() => {
    const s = currentSession.value;
    return s
      ? buildCycles(s.hours, s.awakenings)
      : buildCycles(lastNight.value.hours, lastNight.value.awakenings);
  });
  const movement = computed(() => buildMovement(cycles.value.hypnogram));

  const avgHours = computed(
    () => week.value.reduce((a, n) => a + n.hours, 0) / week.value.length,
  );
  const avgScore = computed(() =>
    Math.round(week.value.reduce((a, n) => a + n.score, 0) / week.value.length),
  );
  const bestNight = computed(() =>
    week.value.reduce((best, n) => (n.score > best.score ? n : best), empty),
  );

  /** Direction the bedroom window faces, in compass degrees (0=N, 90=E, ...). */
  const windowAzimuth = ref<number>(loadWindowAzimuth());

  watch(windowAzimuth, (v) => {
    try {
      localStorage.setItem(WINDOW_STORAGE_KEY, String(v));
    } catch {
      // localStorage unavailable; preference stays in-memory.
    }
  });

  function toggleDevice(id: string): void {
    const d = devices.value.find((x) => x.id === id);
    if (d) d.on = !d.on;
  }

  /** Record a freshly-finished tracking session. Overwrites any prior one. */
  function recordSession(hours: number, startedAt: number, endedAt: number, awakenings = 0): void {
    currentSession.value = { hours, awakenings, startedAt, endedAt };
  }

  /** Drop the current session — the post-session summary disappears. */
  function clearSession(): void {
    currentSession.value = null;
  }

  return {
    week,
    devices,
    lastNight,
    cycles,
    movement,
    currentSession,
    windowAzimuth,
    avgHours,
    avgScore,
    bestNight,
    toggleDevice,
    recordSession,
    clearSession,
  };
});
